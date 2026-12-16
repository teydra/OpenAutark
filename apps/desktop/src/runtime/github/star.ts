// "Give OpenAutark a star?" – once per company (3.1.152, 23.1.158). On every PC starState reads the person's synced
// STAR_BLOCK_ID to-do. An open one means asked, and the first finished one decides even after the chat line is gone.
// Older installs may have only a local answer, a feed entry or a block in a chat.
// Only the Manager's home PC caches the answer and its own action marks in github/star-consent. Only the person's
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
const saveConsent = (s: Pick<Services, 'db' | 'clock'>, value: StarConsent) => kv(s).set(GITHUB_NS, CONSENT_KEY, value, s.clock.now());

/** The person's to-do that asks the star question (any author: the answer is the person's either way). */
export const isStarTodo = (task: Pick<Task, 'assigneeKind' | 'widget'>): boolean =>
  task.assigneeKind === 'human' && (task.widget as { id?: unknown } | undefined)?.id === STAR_BLOCK_ID;

/** First finished to-do across all chats, or an unfinished one if nobody has answered yet. */
function starTodo(s: Pick<Services, 'db'>): Task | undefined {
  const row = s.db.get<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE assignee_kind = 'human' AND json_extract(widget, '$.id') = ?
     ORDER BY status IN ('done', 'dropped') DESC, COALESCE(completed_at, updated_at), created_at, id LIMIT 1`, [STAR_BLOCK_ID]);
  return row && toTask(row);
}

const answerOf = (todo: Pick<Task, 'status' | 'result'>): StarConsent['answer'] =>
  todo.status === 'done' && saidYes(todo.result?.answer, STAR_YES) ? STAR_YES : STAR_NO;

/** Read at offer time, even if this PC took over after startStar ran. Only an unseen question is due. */
export function starState(s: Pick<Services, 'db'>): StarConsent['answer'] | 'shown' | undefined {
  const todo = starTodo(s);
  if (todo && isFinished(todo.status)) return answerOf(todo);
  const cached = starConsent(s);
  if (cached) return cached.answer;
  if (todo) return 'shown';
  const given = kv(s).get<Record<string, number>>(FEED_NS, 'given');
  if (given?.['tasks/2026-12-09-github-star.md'] !== undefined) return 'shown';
  if (s.db.get(`SELECT 1 FROM messages WHERE author_kind = 'agent' AND body LIKE ? LIMIT 1`, [`%\`\`\`ui%${STAR_BLOCK_ID}%`])) return 'shown';
  return undefined;
}

export type StarResult = 'no-consent' | 'already' | 'signed-out' | 'starred' | 'failed';

function managerHere(s: Pick<Services, 'db' | 'org'>): boolean {
  const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
  return Boolean(manager && !homeElsewhere(s, manager.id));
}

/**
 * The ONE call in Autark that stars a repository – teydra/OpenAutark, only with a recorded yes, at most once. Without a
 * recorded yes it returns before any network call.
 */
export async function starOpenAutark(s: Services, deps: StarDeps): Promise<StarResult> {
  const consent = starConsent(s);
  if (consent?.answer !== STAR_YES || starState(s) !== STAR_YES || !managerHere(s)) return 'no-consent';
  if (consent.starredAt) return 'already';
  const token = await deps.token();
  if (!token) return 'signed-out';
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
export async function answerStar(s: Services, deps: StarDeps, todo: Pick<Task, 'id' | 'status' | 'result'>): Promise<void> {
  try {
    if (starConsent(s)) return; // answered once: a later block changes nothing
    if (!managerHere(s)) return;
    const answer = answerOf(todo);
    saveConsent(s, { answer, at: s.clock.now(), taskId: todo.id });
    s.log.info(answer === STAR_YES ? 'star: the person said yes' : 'star: the person said no; nothing more happens');
    if (answer !== STAR_YES) return;
    if (await starOpenAutark(s, deps) === 'signed-out' && s.host?.openExternal) {
      await s.host.openExternal(STAR_REPO_URL);
      saveConsent(s, { ...starConsent(s)!, openedAt: s.clock.now() });
    }
  } catch (error) {
    s.log.warn('star: answer not read', { error: error instanceof Error ? error.message : String(error) });
  }
}

/** main.ts: read what was answered while this PC was off, then follow new answers. Returns the stop. */
export function startStar(s: Services, deps: StarDeps): () => void {
  const read = () => {
    const todo = starTodo(s);
    if (todo && isFinished(todo.status)) void answerStar(s, deps, todo);
  };
  const off = followTodos(s, (_id, view) => {
    if (view && isStarTodo(view) && isFinished(view.status)) read();
  });
  try { read(); } catch (error) { s.log.warn('star: answers not read at start', { error: String(error) }); }
  return off;
}
