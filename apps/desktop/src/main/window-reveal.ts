// When a window made hidden gets its first show. Elsewhere that is Electron's 'ready-to-show'. On Linux it may never
// come: on Wayland (Ubuntu 24.04's default) a hidden window often gets no first frame, so the event stays out although
// the page has loaded (electron/electron#48859; 08.12.2026: 9 of 10 starts of the 0.3.37 .deb had no window). There the
// first of 'ready-to-show', the page's load (or its failure) and a time limit shows the window. On Windows and macOS only the
// limit stands beside the event, and it is long: a window shown before its page has painted can stay white (window.ts).
// Owns: that one first show. Never: shows again later, or decides whether a start is meant to be visible (window.ts).

/** A load that neither finishes nor fails still ends in a window the person can see and close. */
export const REVEAL_LIMIT_MS = 10_000;
/** Windows and macOS: a slow start still paints before it shows. */
export const PAINT_LIMIT_MS = 30_000;

export interface Revealable {
  once(event: 'ready-to-show' | 'closed', listener: () => void): unknown;
  isDestroyed(): boolean;
  webContents: { once(event: 'did-finish-load' | 'did-fail-load', listener: () => void): unknown };
}

export function revealWhenReady(window: Revealable, platform: string, show: () => void): void {
  let done = false;
  let limit: ReturnType<typeof setTimeout> | null = null;
  const settle = (): void => {
    done = true;
    if (limit) clearTimeout(limit);
  };
  const reveal = (): void => {
    if (done) return;
    settle();
    if (!window.isDestroyed()) show();
  };
  window.once('ready-to-show', reveal);
  window.once('closed', settle);
  if (platform === 'linux') {
    window.webContents.once('did-finish-load', reveal);
    window.webContents.once('did-fail-load', reveal);
  }
  limit = setTimeout(reveal, platform === 'linux' ? REVEAL_LIMIT_MS : PAINT_LIMIT_MS);
  limit.unref?.();
}
