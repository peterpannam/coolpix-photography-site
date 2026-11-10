/** The detail panel: photographs and facts for one place, with previous/next along the whole journey. */
import type { Tone } from './constants';
import { fmtCoords, fmtKm, pad2, plural } from './format';
import { hash, paintPlaceholder } from './placeholder';
import { createTrack, photoImg, sized } from './photos';
import type { PlacedPlace, RegionInfo } from './types';
import { createViewer } from './viewer';

/** How wide the panel's photos are drawn, so the browser can pick a size (matches the CSS) */
const PANEL_SIZES = '(max-width: 720px) 100vw, min(50vw, 860px)';

export interface PanelContext {
  region: RegionInfo;
  index: number;
  total: number;
  prev?: PlacedPlace;
  next?: PlacedPlace;
  tone: Tone;
  startName: string;
}

export interface Panel {
  open(p: PlacedPlace, ctx: PanelContext, focus?: boolean): void;
  close(): boolean;
  isOpen(): boolean;
  el: HTMLElement;
}

export function createPanel(el: HTMLElement, onStep: (dir: -1 | 1) => void, onClose: () => void): Panel {
  const q = <T extends Element>(ref: string) => el.querySelector<T>(`[data-ref="${ref}"]`)!;
  const eyebrow = q<HTMLElement>('panel-eyebrow');
  const title = q<HTMLElement>('panel-title');
  const story = q<HTMLElement>('panel-story');
  const meta = q<HTMLElement>('panel-meta');
  const links = q<HTMLElement>('panel-links');
  const gallery = q<HTMLElement>('gallery');
  const trackEl = q<HTMLElement>('photo-track');
  const thumbs = q<HTMLElement>('photo-thumbs');
  const counter = q<HTMLElement>('photo-count');
  const photoPrev = q<HTMLButtonElement>('photo-prev');
  const photoNext = q<HTMLButtonElement>('photo-next');
  const viewer = createViewer(el.closest('.wk')!.querySelector<HTMLDialogElement>('[data-ref="viewer"]')!);
  const prevBtn = q<HTMLButtonElement>('panel-prev');
  const nextBtn = q<HTMLButtonElement>('panel-next');

  let shown = 0;
  const track = createTrack(trackEl, (i) => {
    counter.textContent = `${pad2(i + 1)} / ${pad2(shown)}`;
    photoPrev.disabled = i === 0;
    photoNext.disabled = i === shown - 1;
    // Only the showing photo is in the tab order, so tabbing in doesn't jump back to the first
    const refocus = trackEl.contains(document.activeElement);
    [...trackEl.children].forEach((s, j) => s instanceof HTMLButtonElement && (s.tabIndex = j === i ? 0 : -1));
    if (refocus) (trackEl.children[i] as HTMLElement | undefined)?.focus({ preventScroll: true });
    const thumb = thumbs.children[i] as HTMLElement | undefined;
    for (const t of thumbs.children) t.removeAttribute('aria-current');
    if (thumb) {
      thumb.setAttribute('aria-current', 'true');
      // keep the current thumbnail in view without scrolling the panel itself
      const left = thumb.offsetLeft - (thumbs.clientWidth - thumb.offsetWidth) / 2;
      thumbs.scrollTo({ left, behavior: 'smooth' });
    }
  });
  photoPrev.addEventListener('click', () => track.go(track.index - 1));
  photoNext.addEventListener('click', () => track.go(track.index + 1));
  // Arrow keys inside the gallery change photo; elsewhere in the panel they step to the next place
  gallery.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.stopPropagation();
    e.preventDefault();
    track.go(track.index + (e.key === 'ArrowLeft' ? -1 : 1));
  });

  /** The photographs (or placeholders) as slides, with a thumbnail for each */
  function renderGallery(p: PlacedPlace, tone: Tone) {
    const photos = p.images ?? [];
    shown = photos.length || p.photos;
    gallery.hidden = shown === 0;
    gallery.classList.toggle('is-multi', shown > 1);
    gallery.classList.toggle('is-real', photos.length > 0);
    const canvases: [HTMLCanvasElement, number][] = [];
    const placeholder = (i: number, label: boolean) => {
      const c = document.createElement('canvas');
      if (label) {
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', `Placeholder for photograph ${i + 1} of ${shown}`);
      }
      canvases.push([c, i]);
      return c;
    };

    const slides: HTMLElement[] = [];
    const thumbButtons: HTMLElement[] = [];
    for (let i = 0; i < shown; i++) {
      const photo = photos[i];
      let slide: HTMLElement;
      if (photo) {
        const b = document.createElement('button');
        b.type = 'button';
        b.title = 'View full screen';
        b.append(photoImg(photo, [800, 1200, 1600, 2000], PANEL_SIZES, i === 0));
        b.addEventListener('click', () => viewer.open(p.name, photos, i, (at) => track.go(at, false)));
        slide = b;
      } else {
        slide = document.createElement('div');
        slide.append(placeholder(i, true));
      }
      slide.classList.add('slide');
      slides.push(slide);

      if (shown > 1) {
        const t = document.createElement('button');
        t.type = 'button';
        t.className = 'thumb';
        t.setAttribute('aria-label', `Photograph ${i + 1} of ${shown}`);
        if (photo) {
          const img = document.createElement('img');
          img.src = sized(photo.src, 240);
          img.alt = '';
          img.loading = 'lazy';
          t.append(img);
        } else t.append(placeholder(i, false));
        t.addEventListener('click', () => track.go(i));
        thumbButtons.push(t);
      }
    }
    trackEl.replaceChildren(...slides);
    thumbs.replaceChildren(...thumbButtons);
    thumbs.hidden = shown < 2;
    trackEl.scrollLeft = 0;
    track.go(0, false);
    requestAnimationFrame(() => canvases.forEach(([c, i]) => paintPlaceholder(c, hash(p.id) + i * 977, tone)));
  }

  q<HTMLButtonElement>('panel-close').addEventListener('click', onClose);
  prevBtn.addEventListener('click', () => onStep(-1));
  nextBtn.addEventListener('click', () => onStep(1));

  function open(p: PlacedPlace, ctx: PanelContext, focus = false) {
    eyebrow.textContent = `${ctx.region.title} · ${ctx.region.state} · ${pad2(ctx.index + 1)} / ${pad2(ctx.total)}`;
    title.textContent = p.name;
    story.textContent = p.story ?? '';
    story.hidden = !p.story;

    meta.replaceChildren();
    const rows: [string, string][] = [
      ['Position', fmtCoords(p)],
      ['Distance', `${fmtKm(p.km)} km from ${ctx.startName}`],
      ['State', p.state],
      ['Frames', plural(p.photos, 'photograph')],
    ];
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      meta.append(dt, dd);
    }

    links.replaceChildren();
    const link = (text: string, href: string) => {
      const a = document.createElement('a');
      a.className = 'tp-link';
      a.href = href;
      a.textContent = text;
      links.append(a);
    };
    if (p.storyHref) link('Full story →', p.storyHref);
    if (p.print && p.printHref) link('View prints →', p.printHref);
    links.hidden = !links.childElementCount;

    renderGallery(p, ctx.tone);

    prevBtn.disabled = !ctx.prev;
    nextBtn.disabled = !ctx.next;
    prevBtn.querySelector('.step-name')!.textContent = ctx.prev ? ctx.prev.name : '—';
    nextBtn.querySelector('.step-name')!.textContent = ctx.next ? ctx.next.name : '—';

    el.inert = false;
    el.classList.add('is-open');
    if (focus) title.focus({ preventScroll: true });
  }

  /** Returns false if it was already closed */
  function close(): boolean {
    if (!el.classList.contains('is-open')) return false;
    el.classList.remove('is-open');
    el.inert = true;
    return true;
  }

  return { open, close, isOpen: () => el.classList.contains('is-open'), el };
}
