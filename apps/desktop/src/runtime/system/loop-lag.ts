// How far behind the core runtime's one thread is: the median lateness of a 500 ms timer over its last ten ticks. A busy
// thread answers everything late – the engines' calls to Autark's tools too (10.12.2026: connect timeouts after 30 s) – and
// the turn gate (agents/dispatch-memory.ts) holds further starts on it. The median keeps one long pause (a database
// snapshot, a resume from sleep) from counting.
// Owns: that one number. Never: decides anything.
const TICK_MS = 500;
const SAMPLES = 10;

export interface LoopLag {
  /** Milliseconds late, or undefined until enough ticks ran. */
  ms: () => number | undefined;
  stop: () => void;
}

const interval = (tick: () => void, ms: number): (() => void) => {
  const timer = setInterval(tick, ms);
  timer.unref?.();
  return () => clearInterval(timer);
};

export function watchLoopLag(now: () => number = () => performance.now(), every = interval): LoopLag {
  const late: number[] = [];
  let last = now();
  const stop = every(() => {
    const at = now();
    late.push(Math.max(0, at - last - TICK_MS));
    if (late.length > SAMPLES) late.shift();
    last = at;
  }, TICK_MS);
  return { stop, ms: () => (late.length < SAMPLES / 2 ? undefined : Math.round([...late].sort((a, b) => a - b)[late.length >> 1]!)) };
}
