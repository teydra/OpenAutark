// The calls a turn stays with right now, by run (late.ts), and the one way to end those stays early: each answers now and goes on by itself.
// Whoever brings a running turn something its agent should not wait a minute for asks here, whichever way its engine calls tools:
// a line of the person (agents/dispatch-incoming.ts), a wait of its own that rang (agents/read-wakes.ts), a call (mcp/hub.ts).
// Each costs the turn one more request, so a colleague's plain line and the end of another command wait for the next step.
// Owns: that list. Never: ends a call, or decides what is worth it.

const staying = new Map<string, Set<AbortController>>();

/** A stay of `runId` begins: `signal` says that it should end now, also by the caller's own `outer`. `over` when it ended. */
export function stayOf(runId: string | undefined, outer?: AbortSignal): { signal: AbortSignal; over: () => void } {
  const go = new AbortController();
  const signal = outer ? AbortSignal.any([outer, go.signal]) : go.signal;
  if (!runId) return { signal, over: () => {} };
  const own = staying.get(runId) ?? new Set();
  staying.set(runId, own.add(go));
  return { signal, over: () => { if (own.delete(go) && !own.size && staying.get(runId) === own) staying.delete(runId); } };
}

/** Something came in for this turn: every call it stays with answers now. */
export function letGo(runId: string): void { for (const go of [...staying.get(runId) ?? []]) go.abort(); }
