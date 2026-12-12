// One draft identity and the one order of two states of one task row (12.12.2026, design B). The Android bubble makes its draft's
// task id at the first keystroke (`task_` + 24 characters of a-z0-9, SecureRandom) and sends it with every write, so any PC
// upserts the draft under that id and nothing forks. Two states of one id then meet: a sent line beats a draft; two drafts go by
// the phone's text version (`seq`, ledger.draft.seq); the same rank is the version order's (shared/stamp.ts compareVersions).
// The PC's tasks table (runtime/devices/sync/tables.ts) and the phone page's unit store (ui/pwa/units.ts) both read this order.
// Owns: the draft id's shape and `rank`. Never: files (a draft's files merge in tables.ts), versions or access.

/** The task id a phone makes for its draft: only this shape (an id of any other shape is never taken for a draft). */
export const DRAFT_TASK_ID = /^task_[a-z0-9]{24}$/;
export const isDraftTaskId = (id: unknown): id is string => typeof id === 'string' && DRAFT_TASK_ID.test(id);

/** A task row as the sync carries it (columns: `ledger` is JSON text) or as the service holds it. */
export interface Rankable { status?: unknown; ledger?: unknown }

function seqOf(ledger: unknown): number {
  let value = ledger;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return 0; } }
  const seq = (value as { draft?: { seq?: unknown } } | null | undefined)?.draft?.seq;
  return typeof seq === 'number' && Number.isFinite(seq) ? seq : 0;
}

/** A sent row outranks every draft; a draft ranks by the phone's text version. */
export const rank = (row: Rankable): number => (row.status === 'draft' ? seqOf(row.ledger) : Number.POSITIVE_INFINITY);

/** 1: `a` outranks `b`; -1: `b` outranks `a`; 0: the same rank – the version order decides. */
export function compareRank(a: Rankable, b: Rankable): -1 | 0 | 1 {
  const x = rank(a);
  const y = rank(b);
  return x === y ? 0 : x > y ? 1 : -1;
}
