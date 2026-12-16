// "Give OpenAutark a star?" – once per company (3.1.152, 23.1.158). The synced record survives both the chat and
// the to-do. An open star to-do means asked, and the first finished one decides, even if it arrives later.
// Only the Manager's home PC caches the answer in github/star-consent and acts on it. Only the person's
// explicit yes stars teydra/OpenAutark or opens its page when signed out. A decline, a drop or typed words count as no.
// Owns the offer state and the one call that stars. Never stars without a recorded yes or unstars.

import type { RuntimeServices } from '../contracts.ts';
import { STAR_BLOCK_ID, STAR_NO, STAR_REPO, STAR_REPO_URL, STAR_YES } from '../../shared/model/github.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import { toTask } from '../../shared/model/from-row.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { KvRepo } from '../store/kv.ts';
import type { FetchLike } from '../apps/oauth/http.ts';
import { followTodos, saidYes } from '../tasks/consent-answer.ts';
import { FEED_NS } from '../texts/standard.ts';
import { apiHeaders, GITHUB_API, GITHUB_NS } from './signin.ts';
import { recordStar, storedStar, type StarRecord } from './star-record.ts';

const CONSENT_KEY = 'star-consent';

/** This PC's cached answer and action marks. */
export interface StarConsent { answer: typeof STAR_YES | typeof STAR_NO; at: number; taskId?: string; starredAt?: number; openedAt?: number }

export type Services = Pick<RuntimeServices, 'db' | 'clock' | 'log' | 'org'> & Partial<Pick<RuntimeServices, 'bus' | 'host'>>;

export interface StarDeps {
  /** The sign-in's token for one call (github/signin.ts token()); undefined: not signed in. */
  token: () => Promise<string | undefined>;
  fetch?: FetchLike;
}

const kv = (s: Pick<Services, 'db'>) => new KvRepo(s.db);
export const starConsent = (s: Pick<Services, 'db'>): StarConsent | undefined => {
  const value = kv(s).get<StarConsent>(GITHUB_NS, CONSENT_KEY);
  return value && (value.answer === STAR_YES || value.answer === STAR_NO) ? value : undefined;
};
function saveConsent(s: Services, value: StarConsent): void {
  kv(s).set(GITHUB_NS, CONSENT_KEY, value, s.clock.now());
  if (value.starredAt !== undefined || value.openedAt !== undefined) {
    recordStar(s, { answer: value.answer, taskId: value.taskId, starredAt: value.starredAt, openedAt: value.openedAt });
  }
}

/** The person's to-do that asks the star question (any author: the answer is the person's either way). */
export const isStarTodo = (task: Pick<Task, 'assigneeKind' | 'widget'>): boolean =>
  task.assigneeKind === 'human' && (task.widget as { id?: unknown } | undefined)?.id === STAR_BLOCK_ID;

/** Legacy completions have no finish time. Use creation time as their fixed estimate, then id for ties. */
function starTodo(s: Pick<Services, 'db'>): Task | undefined {
  const row = s.db.get<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE assignee_kind = 'human' AND json_extract(widget, '$.id') = ?
     ORDER BY status IN ('done', 'dropped') DESC, COALESCE(completed_at, created_at), id LIMIT 1`, [STAR_BLOCK_ID]);
  return row && toTask(row);
}

const answerOf = (todo: Pick<Task, 'status' | 'result'>): StarConsent['answer'] =>
  todo.status === 'done' && saidYes(todo.result?.answer, STAR_YES) ? STAR_YES : STAR_NO;

type Store = Pick<Services, 'db' | 'clock'>;
export function starShown(s: Store, taskId?: string): void {
  recordStar(s, { answer: 'shown', taskId });
}

/** Reconcile the synced record with tasks that arrived since startup. Only an older install needs the fallbacks. */
function readStar(s: Store, todo: Task | undefined): StarRecord | undefined {
  const stored = storedStar(s);
  const cached = starConsent(s);
  const marks = { starredAt: cached?.starredAt, openedAt: cached?.openedAt };
  if (todo && isFinished(todo.status)) {
    return recordStar(s, { answer: answerOf(todo), taskId: todo.id, finishedAt: todo.completedAt ?? todo.createdAt, ...marks });
  }
  if (todo) return recordStar(s, { answer: 'shown', taskId: todo.id, ...marks });
  if (stored) return stored;
  if (cached) return recordStar(s, { answer: cached.answer, taskId: cached.taskId, ...marks });
  const given = kv(s).get<Record<string, number>>(FEED_NS, 'given');
  if (given?.['tasks/2026-12-09-github-star.md'] !== undefined ||
      s.db.get(`SELECT 1 FROM messages WHERE author_kind = 'agent' AND body LIKE ? LIMIT 1`, [`%\`\`\`ui%${STAR_BLOCK_ID}%`])) return recordStar(s, { answer: 'shown' });
  return undefined;
}

export function starState(s: Store): StarRecord['answer'] | undefined {
  return readStar(s, starTodo(s))?.answer;
}

export type StarResult = 'no-consent' | 'already' | 'signed-out' | 'starred' | 'failed';

function managerHere(s: Pick<Services, 'db' | 'org'>): boolean {
  const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
  return Boolean(manager && !homeElsewhere(s, manager.id));
}

/** Repair the home PC's cache. A synced record alone suppresses offers but cannot authorize a new star. */
function consentHere(s: Services): StarConsent | undefined {
  const todo = starTodo(s);
  const record = readStar(s, todo);
  if (!record || record.answer === 'shown' || !managerHere(s)) return undefined;
  const cached = starConsent(s);
  if (record.answer === STAR_YES && record.finishedAt === undefined && cached?.answer !== STAR_YES) return undefined;
  const consent: StarConsent = {
    answer: record.answer, taskId: record.taskId, at: record.finishedAt ?? cached?.at ?? s.clock.now(),
    starredAt: record.starredAt ?? cached?.starredAt, openedAt: record.openedAt ?? cached?.openedAt,
  };
  if (cached?.answer !== consent.answer || cached.taskId !== consent.taskId ||
      cached.starredAt !== consent.starredAt || cached.openedAt !== consent.openedAt) saveConsent(s, consent);
  if (record.answer !== STAR_YES) return undefined;
  if (!acted(consent) && record.finishedAt !== undefined && (!todo || todo.id !== record.taskId || answerOf(todo) !== STAR_YES)) return undefined;
  return consent;
}

const acting = new WeakSet<Services['db']>();
const acted = (consent: StarConsent) => consent.starredAt !== undefined || consent.openedAt !== undefined;

/** The only call that stars. Recheck after the token wait in case sync changed the answer, marks or home. */
export async function starOpenAutark(s: Services, deps: StarDeps): Promise<StarResult> {
  const consent = consentHere(s);
  if (!consent) return 'no-consent';
  if (acted(consent) || acting.has(s.db)) return 'already';
  acting.add(s.db);
  try { return await putStar(s, deps); } finally { acting.delete(s.db); }
}

async function putStar(s: Services, deps: StarDeps): Promise<StarResult> {
  const token = await deps.token();
  const consent = consentHere(s);
  if (!consent) return 'no-consent';
  if (acted(consent)) return 'already';
  if (!token) {
    if (s.host?.openExternal) {
      await s.host.openExternal(STAR_REPO_URL);
      saveConsent(s, { ...(starConsent(s) ?? consent), openedAt: s.clock.now() });
    }
    return 'signed-out';
  }
  const fetchFn = deps.fetch ?? ((url, init) => fetch(url, init));
  try {
    const response = await fetchFn(`${GITHUB_API}/user/starred/${STAR_REPO}`, { method: 'PUT', headers: { ...apiHeaders(token), 'content-length': '0' }, signal: AbortSignal.timeout(20_000) });
    void response.body?.cancel().catch(() => undefined);
    if (response.status !== 204) { s.log.warn('star: GitHub refused', { status: response.status }); return 'failed'; }
  } catch (error) {
    s.log.warn('star: GitHub not reached', { error: error instanceof Error ? error.message : String(error) });
    return 'failed';
  }
  saveConsent(s, { ...(starConsent(s) ?? consent), starredAt: s.clock.now() });
  s.log.info('star: teydra/OpenAutark starred after the person\'s yes');
  return 'starred';
}

/** Records the answer of a finished star to-do and acts on a yes – only on the Manager's home PC. Never throws. */
export async function answerStar(s: Services, deps: StarDeps, todo: Task): Promise<void> {
  try {
    if (!isStarTodo(todo) || !isFinished(todo.status)) return;
    readStar(s, todo); // retain the event even when its task was removed before the callback
    await starOpenAutark(s, deps);
  } catch (error) {
    s.log.warn('star: answer not read', { error: error instanceof Error ? error.message : String(error) });
  }
}

/** main.ts: read what was answered while this PC was off, then follow new answers. Returns the stop. */
export function startStar(s: Services, deps: StarDeps): () => void {
  const off = followTodos(s, (_id, view) => {
    if (!view || !isStarTodo(view)) return;
    if (isFinished(view.status)) void answerStar(s, deps, view);
    else starShown(s, view.id);
  });
  try {
    const todo = starTodo(s);
    if (todo && isFinished(todo.status)) void answerStar(s, deps, todo);
    else readStar(s, todo);
  } catch (error) { s.log.warn('star: answers not read at start', { error: String(error) }); }
  return off;
}
