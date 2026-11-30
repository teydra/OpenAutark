// How a live view without a change event looks again – a folder list, an open file (Einfach-Runde 2, point 27,
// 30.11.2026: before, flat intervals of 2 s and 3 s for as long as the tab was shown, a quiet folder of a linked PC read
// over the mesh 20 times a minute). There is no event for an arbitrary path, so the view looks on the one waiting rule:
// soon after a change (PACE.page: 0.5 s), doubling while nothing changes, at most every 10 s; a failed look counts as
// no change. A hidden window does not look; it looks once when it is shown again.
// Owns: that schedule. Never: reads anything itself (`look` does and says whether something changed).

import { PACE, againIn } from '../../shared/flow/again.ts';

/** Looks with `look` until the returned stop; `look` resolves true when it saw a change. */
export function lookAgain(look: () => Promise<boolean>, page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = document): () => void {
  let quiet = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const run = async (): Promise<void> => {
    timer = undefined;
    if (stopped || page.hidden) return; // shown again: the visibility event looks
    const changed = await look().catch(() => false);
    if (stopped) return;
    quiet = changed ? 0 : quiet + 1;
    if (timer === undefined && !page.hidden) timer = setTimeout(() => void run(), againIn(quiet + 1, PACE.page));
  };
  const shown = (): void => {
    if (page.hidden || stopped) return;
    if (timer !== undefined) clearTimeout(timer);
    void run();
  };
  page.addEventListener('visibilitychange', shown);
  timer = setTimeout(() => void run(), againIn(1, PACE.page));
  return () => { stopped = true; if (timer !== undefined) clearTimeout(timer); page.removeEventListener('visibilitychange', shown); };
}
