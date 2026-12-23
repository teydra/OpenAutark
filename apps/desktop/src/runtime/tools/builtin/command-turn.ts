// A command inside a turn: until it goes to the background, the end of its turn ends it (command.ts takeHeld unties it).
// Owns: that tie. Never: ends a command by itself.

/** The turn's abort for one command, until `free` unties it. */
export function tied(turn: AbortSignal): { signal: AbortSignal; free: () => void } {
  const own = new AbortController();
  const abort = () => own.abort();
  if (turn.aborted) abort(); else turn.addEventListener('abort', abort, { once: true });
  return { signal: own.signal, free: () => turn.removeEventListener('abort', abort) };
}
