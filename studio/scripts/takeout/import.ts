/**
 * Turns Google Photos albums from a Google Takeout export into draft places.
 *
 * Each album becomes one draft place named after the album. Its location is the median of the
 * photos' GPS positions, preferring the camera's own GPS over Google's. Photos are re-encoded as
 * JPEG, which strips all their metadata (including GPS), and capped at `maxSize` px on the long edge.
 * Places that already exist (published or draft, matched by name) are skipped, so it's safe to rerun.
 * Alt text is left empty: the schema requires it, so nothing can be published until someone writes it.
 */
import {randomUUID} from 'node:crypto'
import {readdir, readFile} from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type {SanityClient} from 'sanity'

export interface ImportOptions {
  root: string
  write: boolean
  maxSize: number
  log?: (line: string) => void
}

type Source = 'camera' | 'google'
interface Point {
  lat: number
  lng: number
}
interface Photo {
  file: string
  taken: number
  point?: Point & {source: Source}
}
interface Album {
  title: string
  description: string
  folders: string[]
  photos: Photo[]
  skippedFiles: string[]
}
export interface PlannedPlace {
  name: string
  photos: number
  location?: Point
  source?: Source
  spreadKm: number
  flags: string[]
  status: 'create' | 'exists'
  bytes: number
  failed: string[]
  id?: string
}

const IMAGE = /\.(jpe?g|png|webp|tiff?|heic|heif)$/i
const VIDEO = /\.(mp4|mov|m4v|avi|3gp|mkv|mts|wmv)$/i
// Takeout's own folders, which aren't albums
const NOT_ALBUMS = [/^Photos from \d{4}$/i, /^(Trash|Bin|Archive|Failed Videos)$/i]
const AUSTRALIA = {lat: [-44, -9], lng: [112, 155]}
const SPREAD_WARN_KM = 25

const normalise = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** All folders under root that directly contain photos, grouped by album title. */
async function findAlbums(root: string, skipped: string[]): Promise<Album[]> {
  const albums = new Map<string, Album>()

  async function walk(dir: string) {
    const entries = await readdir(dir, {withFileTypes: true})
    const files = entries.filter((e) => e.isFile()).map((e) => e.name)
    const media = files.filter((f) => IMAGE.test(f) || VIDEO.test(f))
    if (media.length) {
      const folderName = path.basename(dir)
      if (NOT_ALBUMS.some((re) => re.test(folderName))) skipped.push(folderName)
      else await addFolder(dir, files)
    }
    for (const e of entries) if (e.isDirectory()) await walk(path.join(dir, e.name))
  }

  async function addFolder(dir: string, files: string[]) {
    const jsons = new Map<string, Record<string, any>>()
    for (const f of files.filter((f) => f.toLowerCase().endsWith('.json'))) {
      try {
        jsons.set(f, JSON.parse(await readFile(path.join(dir, f), 'utf8')))
      } catch {
        // not one of Takeout's metadata files
      }
    }
    // The album's own metadata file; older exports name it metadata.json, others translate it
    const albumMeta = [...jsons.entries()].find(
      ([f, j]) => /^metadata.*\.json$/i.test(f) || (j.title && !j.photoTakenTime && !j.geoData),
    )?.[1]
    const title = (albumMeta?.title as string | undefined)?.trim() || path.basename(dir)

    // Sidecars are matched by the original filename they record, since Takeout truncates their names
    const sidecars = new Map<string, Record<string, any>>()
    for (const j of jsons.values()) if (j.title && j.photoTakenTime) sidecars.set(j.title, j)

    const album = albums.get(normalise(title)) ?? {
      title,
      description: '',
      folders: [],
      photos: [],
      skippedFiles: [],
    }
    album.folders.push(dir)
    album.description ||= (albumMeta?.description as string | undefined)?.trim() ?? ''
    albums.set(normalise(title), album)

    for (const file of files) {
      if (VIDEO.test(file)) {
        album.skippedFiles.push(`${file} (video)`)
        continue
      }
      if (!IMAGE.test(file)) continue
      // Google keeps the original next to an edited copy; use only the edit
      const {name, ext} = path.parse(file)
      if (files.includes(`${name}-edited${ext}`)) continue

      const original = file.replace(/-edited(?=\.[^.]+$)/, '').replace(/\(\d+\)(?=\.[^.]+$)/, '')
      const meta = sidecars.get(file) ?? sidecars.get(original)
      album.photos.push({
        file: path.join(dir, file),
        taken: Number(meta?.photoTakenTime?.timestamp ?? 0),
        point: pointOf(meta),
      })
    }
  }

  await walk(root)
  return [...albums.values()]
}

function pointOf(meta?: Record<string, any>): Photo['point'] {
  for (const [key, source] of [
    ['geoDataExif', 'camera'],
    ['geoData', 'google'],
  ] as const) {
    const g = meta?.[key]
    if (g && (g.latitude || g.longitude)) return {lat: g.latitude, lng: g.longitude, source}
  }
  return undefined
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function km(a: Point, b: Point) {
  const r = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

/** Where the album was taken: the median of its camera GPS, or of Google's positions if there's none. */
function locate(photos: Photo[]) {
  for (const source of ['camera', 'google'] as const) {
    const pts = photos.flatMap((p) => (p.point?.source === source ? [p.point] : []))
    if (!pts.length) continue
    const location = {lat: median(pts.map((p) => p.lat)), lng: median(pts.map((p) => p.lng))}
    const spreadKm = Math.max(...pts.map((p) => Math.max(...pts.map((q) => km(p, q)))))
    return {location, source, spreadKm, located: pts.length}
  }
  return undefined
}

async function encode(file: string, maxSize: number) {
  return sharp(file)
    .rotate() // apply the camera's orientation before the metadata is dropped
    .resize({width: maxSize, height: maxSize, fit: 'inside', withoutEnlargement: true})
    .jpeg({quality: 90, mozjpeg: true})
    .toBuffer()
}

export async function importTakeout(client: SanityClient, opts: ImportOptions) {
  const log = opts.log ?? console.log
  const skippedFolders: string[] = []
  const albums = (await findAlbums(opts.root, skippedFolders)).sort((a, b) =>
    a.title.localeCompare(b.title),
  )
  const existing = new Set(
    (
      await client
        .withConfig({perspective: 'raw'})
        .fetch<string[]>(`*[_type == "place" && defined(name)].name`)
    ).map(normalise),
  )

  const plan: PlannedPlace[] = []
  for (const album of albums) {
    const photos = [...album.photos].sort(
      (a, b) => a.taken - b.taken || a.file.localeCompare(b.file),
    )
    const where = locate(photos)
    const place: PlannedPlace = {
      name: album.title,
      photos: photos.length,
      location: where?.location,
      source: where?.source,
      spreadKm: where?.spreadKm ?? 0,
      flags: [],
      status: existing.has(normalise(album.title)) ? 'exists' : 'create',
      bytes: 0,
      failed: [],
    }
    plan.push(place)
    if (place.status === 'exists') continue

    if (!where) place.flags.push('no location in any photo: set it in the Studio')
    else {
      const {lat, lng} = where.location
      if (
        lat < AUSTRALIA.lat[0] ||
        lat > AUSTRALIA.lat[1] ||
        lng < AUSTRALIA.lng[0] ||
        lng > AUSTRALIA.lng[1]
      )
        place.flags.push('location is outside Australia')
      if (where.spreadKm > SPREAD_WARN_KM)
        place.flags.push(
          `photos are up to ${Math.round(where.spreadKm)} km apart: check the location`,
        )
      if (where.source === 'google')
        place.flags.push("location is Google's, not the camera's: it may be an estimate")
      if (where.located < photos.length)
        place.flags.push(
          `${photos.length - where.located} of ${photos.length} photos have no ${where.source} location`,
        )
    }
    if (!photos.length) place.flags.push('no photos')
    if (album.skippedFiles.length) place.flags.push(`skipped ${album.skippedFiles.length} video(s)`)

    const images = []
    for (const photo of photos) {
      let jpeg: Buffer
      try {
        jpeg = await encode(photo.file, opts.maxSize)
      } catch (err) {
        place.failed.push(`${path.basename(photo.file)}: ${(err as Error).message.split('\n')[0]}`)
        continue
      }
      place.bytes += jpeg.length
      if (!opts.write) continue
      const asset = await client.assets.upload('image', jpeg, {
        filename: `${path.parse(photo.file).name}.jpg`,
        contentType: 'image/jpeg',
      })
      images.push({
        _type: 'image',
        _key: randomUUID().replace(/-/g, '').slice(0, 12),
        asset: {_type: 'reference', _ref: asset._id},
      })
    }
    if (place.failed.length) place.flags.push(`${place.failed.length} photo(s) could not be read`)

    if (opts.write) {
      const doc = await client.create({
        _id: `drafts.${randomUUID()}`,
        _type: 'place',
        name: album.title,
        ...(where && {location: {_type: 'geopoint', ...where.location}}),
        ...(album.description && {story: album.description}),
        print: false,
        images,
      })
      place.id = doc._id
    }
  }

  report(plan, skippedFolders, opts, log)
  return plan
}

function report(
  plan: PlannedPlace[],
  skippedFolders: string[],
  opts: ImportOptions,
  log: (l: string) => void,
) {
  const toCreate = plan.filter((p) => p.status === 'create')
  for (const p of plan) {
    if (p.status === 'exists') {
      log(`= ${p.name}: already in Sanity, skipped`)
      continue
    }
    const where = p.location
      ? `${p.location.lat.toFixed(4)}, ${p.location.lng.toFixed(4)} (${p.source})`
      : 'no location'
    log(
      `${opts.write ? '+' : '~'} ${p.name}: ${p.photos} photo(s), ${where}, ${(p.bytes / 1e6).toFixed(1)} MB`,
    )
    for (const f of p.flags) log(`    ! ${f}`)
    for (const f of p.failed) log(`      - ${f}`)
  }
  if (skippedFolders.length)
    log(`\nNot albums, skipped: ${[...new Set(skippedFolders)].join(', ')}`)
  const photos = toCreate.reduce((n, p) => n + p.photos - p.failed.length, 0)
  const mb = toCreate.reduce((n, p) => n + p.bytes, 0) / 1e6
  const flagged = toCreate.filter((p) => p.flags.length).length
  log(
    `\n${opts.write ? 'Created' : 'Would create'} ${toCreate.length} draft place(s) with ${photos} photo(s), ${mb.toFixed(1)} MB` +
      `${flagged ? `; ${flagged} need checking (!)` : ''}.` +
      (opts.write
        ? ' Review them in the Studio, add alt text, then publish.'
        : ' Nothing was written: add --write to import.'),
  )
}
