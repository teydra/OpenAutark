// When this PC last pressed on a phone over ADB (26.12.2026). The phone sees such a press come in, but not from whom; the PC that
// sent it knows. So the phone's app marks its page's calls after one with 'sent' (LastTap.java), and rpc/call-scope.ts asks here
// whether it was this PC (security/person-click.ts has what follows from it).
// Owns: that one moment, for every phone together. Never: which phone or what was pressed, and keeps nothing past this process.

/** As long as the phone counts an agent's step as just now (LastTap.java NEAR_MS). */
export const NEAR_MS = 10_000;

let running = 0;
let ended = -Infinity;

/** Sends a tap, a swipe, text or a key; it counts from the start until NEAR_MS after its end. */
export async function adbTouch<T>(send: () => Promise<T>): Promise<T> {
  running += 1;
  try { return await send(); } finally { running -= 1; ended = performance.now(); }
}

export const adbTouchedJustNow = (now = performance.now()): boolean => running > 0 || now - ended < NEAR_MS;
