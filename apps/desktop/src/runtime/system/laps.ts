// The stopwatch of a start (main.ts), for the log lines 'reconciled' and 'runtime ready': a slow start names its place itself.
// Owns: the measuring. Never: logs.

/** Notes the milliseconds since the lap before under `name`. */
export type Lap = (name: string) => void;

export function laps(now: () => number = () => performance.now()): { ms: Record<string, number>; lap: Lap } {
  const ms: Record<string, number> = {};
  let last = now();
  return { ms, lap: (name) => { const at = now(); ms[name] = Math.round(at - last); last = at; } };
}
