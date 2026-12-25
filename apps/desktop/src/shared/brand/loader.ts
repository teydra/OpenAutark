// The one sign for "this is loading" (owner 24.12.2026: "remove the load icons from the app, on everything … it calls one
// thing of our system … where the point of the icon makes this movement and then goes in the middle"): the Autark A,
// drawn by its own dot. Its shapes and its markup live here, its movement in ui/styles/loader.css. Preact takes it as
// <Spinner> (ui/lib/ui.tsx); a place without Preact takes loaderHtml. The two legs are the logo's A cut in the middle,
// on its 64 grid; every part is a box as large as the loader, so the movement only shifts and fades finished pictures
// and the browser never paints again while it runs.
// Owns: the loader's shapes and markup. Never: its movement or colours (loader.css), who shows it.

export const LOADER = {
  /** The part of the 64 grid the loader shows: 46 units a side. */
  view: '9 8 46 46',
  /** The logo's A split from the apex's right corner to the inner notch; the right one reaches 0.4 over: no seam. */
  left: 'M12 50 28.5 12H35.5L32 20.5 19.5 50Z',
  right: 'M35.1 12H35.5L52 50H44.5L32 20.5H31.6Z',
  /** Where the dot rests: the middle of the A's opening. */
  rest: { x: 32, y: 41.7 },
  /** The dot's radius. Below 24 px the logo's own dot would be two pixels wide and get lost, so it is drawn heavier. */
  dot: 4.3,
  smallDot: 6.2,
  smallBelow: 24,
} as const;

const svg = (name: string, shape: string): string => `<svg class="${name}" viewBox="${LOADER.view}">${shape}</svg>`;

/** What stands inside the loader's box (`<span class="spinner">`) at this size in px. */
export function loaderMarkup(size: number): string {
  const small = size < LOADER.smallBelow;
  const leg = (side: 'l' | 'r', path: string): string => `<i class="spur-${side}">${svg(`spur-${side}-in`, `<path d="${path}"/>`)}</i>`;
  const dot = `<circle cx="${LOADER.rest.x}" cy="${LOADER.rest.y}" r="${small ? LOADER.smallDot : LOADER.dot}"/>`;
  return `<i class="spur${small ? ' small' : ''}" aria-hidden="true"><i class="spur-a">${leg('l', LOADER.left)}${leg('r', LOADER.right)}</i>`
    + `<i class="spur-x"><i class="spur-y">${svg('spur-dot', dot)}</i></i></i>`;
}

/** The whole loader as one HTML string, for a place without Preact. It is silent: the place says what it waits for. */
export function loaderHtml(size: number): string {
  return `<span class="spinner" style="width:${size}px;height:${size}px" aria-hidden="true">${loaderMarkup(size)}</span>`;
}
