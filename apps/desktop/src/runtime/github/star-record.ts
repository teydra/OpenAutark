// One internal settings unit between the CEO's PCs. Like units older PCs forward unchanged, it lives in
// sync.settings so editing settings.json cannot grant consent. Task deletions carry only an id in the feed.

import type { RuntimeServices } from '../contracts.ts';
import { KEPT, plain, type Kept } from '../devices/sync/settings.ts';
import { KvRepo } from '../store/kv.ts';

export const STAR_UNIT = 'github.starOffer';
export interface StarRecord {
  answer: 'shown' | 'yes' | 'no';
  taskId?: string;
  finishedAt?: number;
  starredAt?: number;
  openedAt?: number;
}

type Store = Pick<RuntimeServices, 'db' | 'clock'>;
const listeners = new WeakMap<Store['db'], () => void>();
export function onStarChange(s: Store, changed: () => void): () => void {
  listeners.set(s.db, changed);
  return () => { listeners.delete(s.db); };
}

function valid(value: unknown): value is StarRecord {
  return plain(value) && (value.answer === 'shown' || value.answer === 'yes' || value.answer === 'no')
    && (value.taskId === undefined || typeof value.taskId === 'string')
    && [value.finishedAt, value.starredAt, value.openedAt].every(at => at === undefined || Number.isFinite(at));
}

export function storedStar(s: Pick<Store, 'db'>): StarRecord | undefined {
  const value = new KvRepo(s.db).get<Kept>(KEPT, STAR_UNIT)?.v;
  return valid(value) ? value : undefined;
}

/** A finished task beats an open task, then a legacy cache, then a card alone. Match starTodo's order. */
function rank(r: StarRecord): number {
  if (r.answer === 'shown') return r.taskId ? 2 : 0;
  return r.finishedAt !== undefined ? 3 : 1;
}
function firstAnswer(a: StarRecord, b: StarRecord): StarRecord {
  if (rank(a) !== rank(b)) return rank(a) > rank(b) ? a : b;
  if (a.finishedAt !== b.finishedAt) return (a.finishedAt ?? Infinity) < (b.finishedAt ?? Infinity) ? a : b;
  if (a.answer !== b.answer && (a.finishedAt === undefined || a.taskId === b.taskId)) return a.answer === 'no' ? a : b;
  return (a.taskId ?? '') < (b.taskId ?? '') ? a : b;
}

const earliest = (a?: number, b?: number) => a === undefined || b === undefined ? a ?? b : Math.min(a, b);

/** An earlier answer can arrive later. Never lose a completed action. */
export function recordStar(s: Store, incoming: StarRecord, local = true): StarRecord {
  const old = storedStar(s);
  const first = old ? firstAnswer(old, incoming) : incoming;
  const next = { ...first, starredAt: earliest(old?.starredAt, incoming.starredAt), openedAt: earliest(old?.openedAt, incoming.openedAt) };
  if (JSON.stringify(next) !== JSON.stringify(old)) {
    new KvRepo(s.db).set(KEPT, STAR_UNIT, { v: next }, s.clock.now());
    if (local) listeners.get(s.db)?.();
  }
  return next;
}

export function takeStar(s: Store, value: unknown): void {
  if (valid(value)) recordStar(s, value, false);
}
