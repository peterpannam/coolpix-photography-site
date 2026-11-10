/** The full-screen photo viewer: a modal <dialog> with swipe, arrow buttons and arrow keys. */
import { pad2 } from './format';
import { createTrack, photoImg, type Photo } from './photos';

export interface Viewer {
  /** Shows `photos` from `start`; `onClose` gets the photo that was showing */
  open(title: string, photos: Photo[], start: number, onClose?: (i: number) => void): void;
}

const WIDTHS = [1200, 1600, 2400, 3200];

export function createViewer(dialog: HTMLDialogElement): Viewer {
  const q = <T extends Element>(ref: string) => dialog.querySelector<T>(`[data-ref="${ref}"]`)!;
  const title = q<HTMLElement>('viewer-title');
  const count = q<HTMLElement>('viewer-count');
  const caption = q<HTMLElement>('viewer-caption');
  const trackEl = q<HTMLElement>('viewer-track');
  const prev = q<HTMLButtonElement>('viewer-prev');
  const next = q<HTMLButtonElement>('viewer-next');
  let photos: Photo[] = [];
  let onClose: ((i: number) => void) | undefined;

  const track = createTrack(trackEl, (i) => {
    count.textContent = `${pad2(i + 1)} / ${pad2(photos.length)}`;
    caption.textContent = photos[i]?.alt ?? '';
    prev.disabled = i === 0;
    next.disabled = i === photos.length - 1;
  });

  prev.addEventListener('click', () => track.go(track.index - 1));
  next.addEventListener('click', () => track.go(track.index + 1));
  q<HTMLButtonElement>('viewer-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => onClose?.(track.index));
  // Keys stop here, so the map behind doesn't also step places or close its panel
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowLeft') track.go(track.index - 1);
    else if (e.key === 'ArrowRight') track.go(track.index + 1);
    else return;
    e.preventDefault();
  });
  // A click on the dark surround (not the photo or a control) closes it
  dialog.addEventListener('click', (e) => {
    const t = e.target as Element;
    if (t === dialog || t.classList.contains('viewer-slide')) dialog.close();
  });

  return {
    open(name, list, start, close) {
      photos = list;
      onClose = close;
      title.textContent = name;
      dialog.classList.toggle('is-multi', list.length > 1);
      trackEl.replaceChildren(
        ...list.map((photo, i) => {
          const slide = document.createElement('div');
          slide.className = 'viewer-slide';
          slide.append(photoImg(photo, WIDTHS, '100vw', i === start));
          return slide;
        }),
      );
      dialog.showModal();
      track.go(start, false);
    },
  };
}
