/** Responsive photographs and the swipeable track shared by the panel and the full-screen viewer. */
import type { PlaceInput } from './types';

export type Photo = NonNullable<PlaceInput['images']>[number];

const SANITY_CDN = /^https:\/\/cdn\.sanity\.io\//;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The photo at `w` px wide, in the best format the browser takes (Sanity's CDN resizes on request). */
export function sized(src: string, w: number): string {
  return SANITY_CDN.test(src) ? `${src}?w=${w}&fit=max&auto=format` : src;
}

/** An <img> that lets the browser pick from `widths` for the space given by `sizes` */
export function photoImg(photo: Photo, widths: number[], sizes: string, eager = false): HTMLImageElement {
  const img = document.createElement('img');
  if (SANITY_CDN.test(photo.src)) {
    img.srcset = widths.map((w) => `${sized(photo.src, w)} ${w}w`).join(', ');
    img.sizes = sizes;
  }
  img.src = sized(photo.src, widths[Math.min(1, widths.length - 1)]);
  if (photo.width && photo.height) {
    img.width = photo.width;
    img.height = photo.height;
  }
  img.alt = photo.alt;
  img.loading = eager ? 'eager' : 'lazy';
  img.decoding = 'async';
  return img;
}

export interface Track {
  go(i: number, smooth?: boolean): void;
  readonly index: number;
}

/** A horizontal scroll-snap track of full-width slides: swipe on touch, `go()` for buttons and keys. */
export function createTrack(el: HTMLElement, onIndex: (i: number) => void): Track {
  let current = 0;
  let frame = 0;
  el.addEventListener(
    'scroll',
    () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const i = Math.round(el.scrollLeft / Math.max(el.clientWidth, 1));
        if (i !== current) {
          current = i;
          onIndex(i);
        }
      });
    },
    { passive: true },
  );
  return {
    go(i, smooth = true) {
      const n = el.childElementCount;
      if (!n) return;
      current = Math.max(0, Math.min(n - 1, i));
      el.scrollTo({ left: current * el.clientWidth, behavior: smooth && !reduced() ? 'smooth' : 'instant' });
      onIndex(current);
    },
    get index() {
      return current;
    },
  };
}
