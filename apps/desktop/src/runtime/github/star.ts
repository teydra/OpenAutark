// "Give OpenAutark a star?" – answered once per company, only ever by the person (task 3.1.152; owner 09.12.2026 wants the
// star; Konrad's decision: never without the person's own yes, in every mode – GitHub's Acceptable Use Policies forbid
// automated starring, and one tap from a real person keeps each star real). One way to ask (Vera 09.12.2026): a ```ui
// choice with id STAR_BLOCK_ID, "todo": true and the option values "yes" / "no", which tasks/human.ts turns into the
// person's to-do – in the Manager's greeting at first setup (resources/prompts/onboarding.md), and for a company set up
// before this version in the Manager's chat, posted by the Manager from the task from Autark
// resources/tasks/2026-12-09-github-star.md (texts/tasks.ts gives it once, on the Manager's home PC, and never to a new
// install). One reader for both, on the Manager's home PC only (to-dos sync; the record and the browser are one PC's own):
// the first finished to-do with that block id writes the record (kv 'github' / 'star-consent'); only the option value "yes"
// is a yes (tasks/consent-answer.ts). Yes: starOpenAutark() stars teydra/OpenAutark with the GitHub sign-in
// (github/signin.ts) – or, without a sign-in, the repository page opens in the person's browser, where one click stars it.
// No, a decline or typed words: recorded as no – nothing happens, and a later block with that id changes nothing. A removed
// to-do leaves no record, and no record is no star.
// Owns: the record, reading the answer and the ONE call that stars. Never: stars without a recorded yes, or unstars.

import type { RuntimeServices } from '../contracts.ts';
import { STAR_BLOCK_ID, STAR_NO, STAR_REPO, STAR_REPO_URL, STAR_YES } from '../../shared/model/github.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import { toTask } from '../../shared/model/from-row.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { KvRepo } from '../store/kv.ts';
import type { FetchLike } from '../apps/oauth/http.ts';
import { followTodos, saidYes } from '../tasks/consent-answer.ts';
import { apiHeaders, GITHUB_API, GITHUB_NS } from './signin.ts';

const CONSENT_KEY = 'star-consent';

/** The person's recorded answer: the one source every star reads. */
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

export type StarResult = 'no-consent' | 'already' | 'signed-out' | 'starred' | 'failed';

/**
 * The ONE call in Autark that stars a repository – teydra/OpenAutark, only with a recorded yes, at most once. Without a
 * recorded yes it returns before any network call.
 */
export async function starOpenAutark(s: Pick<Services, 'db' | 'clock' | 'log'>, deps: StarDeps): Promise<StarResult> {
  const consent = starConsent(s);
  if (consent?.answer !== STAR_YES) return 'no-consent';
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
    const manager = managerAgent(s.org.list().filter((agent) => agent.archivedAt === undefined));
    if (!manager || homeElsewhere(s, manager.id)) return; // the Manager's own PC reads it, as it gives the task
    const yes = todo.status === 'done' && saidYes(todo.result?.answer, STAR_YES);
    saveConsent(s, { answer: yes ? STAR_YES : STAR_NO, at: s.clock.now(), taskId: todo.id });
    s.log.info(yes ? 'star: the person said yes' : 'star: the person said no; nothing more happens');
    if (!yes) return;
    if (await starOpenAutark(s, deps) === 'signed-out' && s.host?.openExternal) {
      await s.host.openExternal(STAR_REPO_URL);
      saveConsent(s, { ...starConsent(s)!, openedAt: s.clock.now() });
    }
  } catch (error) {
    s.log.warn('star: answer not read', { error: error instanceof Error ? error.message : String(error) });
  }
}

/** The star to-dos in the database, oldest first (at start: an answer given while this PC was off). */
function starTodos(s: Pick<Services, 'db'>): Task[] {
  return s.db.all<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE assignee_kind = 'human' AND json_extract(widget, '$.id') = ? ORDER BY updated_at LIMIT 20`, [STAR_BLOCK_ID]).map(toTask);
}

/** main.ts: read what was answered while this PC was off, then follow new answers. Returns the stop. */
export function startStar(s: Services, deps: StarDeps): () => void {
  const off = followTodos(s, (_id, view) => {
    if (view && isStarTodo(view) && isFinished(view.status)) void answerStar(s, deps, view);
  });
  try {
    const answered = starTodos(s).find((todo) => isFinished(todo.status));
    if (answered) void answerStar(s, deps, answered);
  } catch (error) { s.log.warn('star: answers not read at start', { error: String(error) }); }
  return off;
}
