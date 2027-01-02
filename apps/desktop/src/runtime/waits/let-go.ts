// The calls a turn stays with right now, by run (late.ts), and the one way to end those stays early: each answers now and goes on by itself.
// Whoever brings a running turn something its agent should not wait a minute for asks here, whichever way its engine calls tools:
// a line of the person (agents/dispatch-incoming.ts), a wait of its own that rang (agents/read-wakes.ts), a call (mcp/hub.ts).
// Each costs the turn one more request, so a colleague's plain line and the end of another command wait for the next step. Only a call
// that does nothing but wait (`idle`) ends for them too: it may take ten minutes, and its agent has nothing else in hand (`letGoIdle`,
// which every note into a running turn reaches, agents/dispatch-steer.ts push).
// Owns: that list. Never: ends a call, or decides what is worth it.

const staying = new Map<string, Map<AbortController, boolean>>();

/** A stay of `runId` begins: `signal` says that it should end now, also by the caller's own `outer`. `over` when it ended. */
export function stayOf(runId: string | undefined, outer?: AbortSignal, idle = false): { signal: AbortSignal; over: () => void } {
  const go = new AbortController();
  const signal = outer ? AbortSignal.any([outer, go.signal]) : go.signal;
  if (!runId) return { signal, over: () => {} };
  const own = staying.get(runId) ?? new Map<AbortController, boolean>();
  staying.set(runId, own.set(go, idle));
  return { signal, over: () => { if (own.delete(go) && !own.size && staying.get(runId) === own) staying.delete(runId); } };
}

/** Something came in for this turn: every call it stays with answers now. */
export function letGo(runId: string): void { for (const go of [...staying.get(runId)?.keys() ?? []]) go.abort(); }

/** The turn was told anything at all: a call that only waits answers now, one that works goes on. */
export function letGoIdle(runId: string): void { for (const [go, idle] of [...staying.get(runId) ?? []]) if (idle) go.abort(); }
