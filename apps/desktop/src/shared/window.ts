// A phone's window in the version-vector sync (identity-sync §3.5 "phones keep a window"): which units a phone or a
// browser keeps – recent lines, open and recently finished tasks, no memory rows, everything else whole; older lines come
// by RPC. One rule for both sides: the sender picks by it (runtime/devices/sync/access.ts mayHave), the phone drops what
// fell out of it (ui/pwa/units.ts).
// Owns: the window's length and its rule. Never: I/O.

/** A phone's window: lines and finished tasks younger than this travel to it and stay there. */
export const WINDOW_MS = 14 * 24 * 60 * 60_000;

/** Whether a unit belongs to a phone's window at `now` (a removal always does). */
export function inWindow(kind: string, state: Readonly<Record<string, unknown>> | null, now: number): boolean {
  if (!state) return true;
  if (kind === 'knowledge') return false;
  if (kind === 'messages') return Number(state.created_at ?? 0) >= now - WINDOW_MS;
  if (kind === 'tasks') return !['done', 'dropped', 'cancelled'].includes(String(state.status)) || Number(state.updated_at ?? 0) >= now - WINDOW_MS;
  return true;
}
