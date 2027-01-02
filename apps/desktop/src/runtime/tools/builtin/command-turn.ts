// A call inside a turn: until it goes on by itself, the end of its turn ends it (waits/late.ts unties it).
// Owns: that tie. Never: ends a call by itself.

/** The turn's abort for one call, until `free` unties it; `end` is its own. */
export function tied(turn: AbortSignal): { signal: AbortSignal; free: () => void; end: () => void } {
  const own = new AbortController();
  const abort = () => own.abort();
  if (turn.aborted) abort(); else turn.addEventListener('abort', abort, { once: true });
  return { signal: own.signal, free: () => turn.removeEventListener('abort', abort), end: abort };
}
