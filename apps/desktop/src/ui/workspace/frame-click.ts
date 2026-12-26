// Whether the person has just clicked inside a sandboxed frame. The window's own navigator.userActivation cannot tell: the click
// on the button that opened the frame counts there too, and for some seconds the view could act as if it had been clicked. The
// browser marks the frame's message instead (includeUserActivation in sandbox/wf.ts); a view cannot write that mark itself.
// Owns: this answer. Never: decides what a click allows (ui/plugins/dashboard-link.ts).

/** Longer than any browser lets a click count. */
const CLICK_COUNTS_MS = 10_000;

export interface FrameClick {
  /** MessageEvent.userActivation: null when the frame sent no mark, undefined in a browser that knows none. */
  mark: { isActive: boolean } | null | undefined;
  /** navigator.userActivation.isActive of this window: a click in it or in any of its frames. */
  windowActive: boolean;
  /** How long ago this window itself was clicked or typed in, or the frame was opened. */
  sinceOwnMs: number;
}

/** Without marks a click counts as the frame's only once a click of the window's own can no longer be meant. */
export function clickedInFrame(click: FrameClick): boolean {
  if (click.mark !== undefined) return click.mark?.isActive === true;
  return click.windowActive && click.sinceOwnMs > CLICK_COUNTS_MS;
}

/** Follows the clicks and keys of this window from now on; `clicked` answers for one message of the frame. */
export function watchFrameClicks(): { clicked(event: MessageEvent): boolean; stop(): void } {
  let own = performance.now();
  const note = () => { own = performance.now(); };
  window.addEventListener('pointerdown', note, true);
  window.addEventListener('keydown', note, true);
  return {
    clicked: (event) => clickedInFrame({
      mark: (event as MessageEvent & { userActivation?: { isActive: boolean } | null }).userActivation,
      windowActive: navigator.userActivation?.isActive === true,
      sinceOwnMs: performance.now() - own,
    }),
    stop() { window.removeEventListener('pointerdown', note, true); window.removeEventListener('keydown', note, true); },
  };
}
