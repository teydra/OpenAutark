// Whose size a watched page has when its PC shows it in a pane too (30.12.2026, a tablet that saw a page as narrow as
// that pane): whoever used it last. The watcher gets it when nobody touched the PC for AWAY_MS, or with the end of a
// press in the page later than the last input at the PC. The PC gets it back once somebody is there again: in the app's
// window at once, in another program only when the watcher has not used the page for AWAY_MS either – so the size does
// not jump between two people who both work.
// Owns: that rule. Never: moves a page (workspace-lent.ts) or reads the clock.

/** Nobody touched the PC for this long: whoever watches from elsewhere gets the page's size. */
export const AWAY_MS = 120_000;
/** The PC tells its idle time in whole seconds: an input there this close to the watcher's press does not count. */
const STEP_MS = 1000;

/** The PC's side: how long nobody touched it, and whether the app's window is in front. */
export interface Here { idleMs: number; focused: boolean }

/** Who gets the size now: 'watcher', 'here', or undefined – it stays where it is. */
export function sizeGoesTo(here: Here, now: number, watcher: { pressedAt: number; usedAt: number }): 'watcher' | 'here' | undefined {
  const touched = now - here.idleMs;
  if (here.idleMs >= AWAY_MS || watcher.pressedAt >= touched) return 'watcher';
  if (touched <= watcher.pressedAt + STEP_MS) return undefined;
  return here.focused || now - watcher.usedAt >= AWAY_MS ? 'here' : undefined;
}
