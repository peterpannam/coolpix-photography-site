/**
 * Imports Google Photos albums from a Google Takeout export as draft places (see takeout/import.ts).
 *
 *   npm run import:takeout -- "<folder with the unzipped Takeout export>" [--write] [--max-size=4000]
 *
 * Without --write it only reports what it would do.
 */
import {existsSync} from 'node:fs'
import {getCliClient} from 'sanity/cli'
import {importTakeout} from './takeout/import'

const args = process.argv.slice(2)
const root = args.find((a) => !a.startsWith('--'))
const maxSize = Number(args.find((a) => a.startsWith('--max-size='))?.split('=')[1] ?? 4000)

if (!root || !(maxSize > 0)) {
  console.error('Usage: npm run import:takeout -- "<Takeout folder>" [--write] [--max-size=4000]')
  process.exit(1)
}
if (!existsSync(root)) {
  console.error(`Folder not found: ${root}`)
  process.exit(1)
}

await importTakeout(getCliClient({apiVersion: '2026-11-07'}), {
  root,
  write: args.includes('--write'),
  maxSize,
})
