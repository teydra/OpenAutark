// A provider retry as the run's status note: engines/claude/stream.ts and engines/codex/turn.ts.
// Owns: the note's words and when Codex's goes again. Never: retrying itself (the engines' CLIs do).
/** The run's status note while a provider call is being retried: a turn that waits says so. Numbers only where the engine gives them. */
export function retryNote(busy: boolean, attempt?: number, delayMs?: number): string {
  const wait = delayMs === undefined ? '' : ` in ${Math.max(1, Math.round(delayMs / 1000))} s`;
  return `${busy ? 'Model busy' : 'Model not answering'} - ${attempt === undefined ? 'retrying' : `retry ${attempt}`}${wait}`;
}

/** Codex: an `error` with willRetry says so ("Reconnecting... 2/5" carries the attempt, no delay); the model's next sign takes the note back. */
export function codexRetry(status: (note: string) => void): (method: string, params: Record<string, unknown>) => void {
  let waiting = false;
  return (method, params) => {
    if (method === 'error' && params.willRetry === true) {
      const error = (params.error ?? {}) as { message?: unknown; codexErrorInfo?: unknown };
      const attempt = /(\d+)\/\d+/.exec(String(error.message ?? ''))?.[1];
      waiting = true;
      status(retryNote(error.codexErrorInfo === 'serverOverloaded', attempt ? Number(attempt) : undefined));
    } else if (waiting && (method === 'item/started' || method.endsWith('/delta') || method.endsWith('TextDelta'))) {
      waiting = false;
      status('Working');
    }
  };
}
