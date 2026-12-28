// Views of split groups (B-057, SplitGroupView / SplitView): a group with its splits in idx order, each split with its
// newest run (SplitRunView) and how many runs it had (a retry is a second run), and the group's summed cost (real money
// and a plan's notional list price) over every run of its splits. Batched: one splits query and one runs query for
// any number of groups. A part that stays with a task or chat (stays.ts) says where and since when, for as long as it is not
// at work: it neither waits to start nor works for days.
// Owns: that join and its reader-specific stay labels. Never: writes, decides chat access, or reads run items (results.ts reads the answers).

import type { RunJournal } from '../contracts.ts';
import '../contracts/splits.ts'; // RunJournal.listBySplit
import type { Run } from '../../shared/model/runs.ts';
import { SPLIT_TERMINAL, type Split, type SplitGroup, type SplitGroupView, type SplitRunView, type SplitView } from '../../shared/model/splits.ts';
import { excerpt, isPrivatePhoneCall, PRIVATE_CALL_TITLE } from '../../shared/text/chat-names.ts';
import type { Spent } from '../../shared/model/tasks.ts';
import type { SplitRepo } from '../store/splits.ts';
import type { Db } from '../db/database.ts';
import { waitOf } from './commands.ts';
import { stays, type Stay } from './stays.ts';

const RUN_FIELDS = ['id', 'model', 'effort', 'engine', 'status', 'costUsd', 'notionalUsd', 'costBasis', 'summary', 'error', 'startedAt', 'endedAt',
  'inputTokens', 'outputTokens'] as const satisfies ReadonlyArray<keyof SplitRunView>;

/** The run fields a split view carries (absent ones left out). */
function runView(run: Run): SplitRunView {
  const view: Record<string, unknown> = {};
  for (const key of RUN_FIELDS) if (run[key] !== undefined) view[key] = run[key];
  return view as unknown as SplitRunView;
}

/** The runs of these splits by split id, oldest first (an empty map without the journal's split listing). */
export function runsBySplit(runs: RunJournal, splitIds: readonly string[]): Map<string, Run[]> {
  const out = new Map<string, Run[]>();
  if (!splitIds.length) return out;
  let list: Run[] = [];
  try { list = runs.listBySplit?.(splitIds) ?? []; } catch { list = []; }
  for (const run of list) {
    if (!run.splitId) continue;
    const own = out.get(run.splitId);
    if (own) own.push(run);
    else out.set(run.splitId, [run]);
  }
  return out;
}

const sum = (values: Array<number | undefined>): number | undefined => {
  const known = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return known.length ? Math.round(known.reduce((total, value) => total + value, 0) * 1e6) / 1e6 : undefined;
};

/** 16.12.2026: what these runs used, as a task's spent (shared/text/run-cost.ts spentText); absent: nothing priced. */
export function spentOf(runs: readonly Run[]): Spent | undefined {
  const charged = sum(runs.map((run) => run.costUsd)) ?? 0;
  const usd = charged + (sum(runs.map((run) => run.notionalUsd)) ?? 0);
  return usd > 0 ? { usd, charged, ...(runs.some((run) => run.costBasis === 'unpriced') ? { unpriced: true } : {}) } : undefined;
}

const atWorkOrOver = (split: Split): boolean => split.status === 'running' || SPLIT_TERMINAL.includes(split.status);

// The bus and unscoped views carry no destination metadata. Retain the already batched stays only on those in-process views.
const places = new WeakMap<SplitView, Stay>();

/** A chat's stored title; a private call's names its caller, so it says what it is. */
function chatName(db: Db, id: string): string | undefined {
  const chat = db.get<{ title: string; settings: string | null }>('SELECT title, settings FROM conversations WHERE id = ?', [id]);
  return chat && isPrivatePhoneCall(chat.settings ? JSON.parse(chat.settings) : undefined) ? PRIVATE_CALL_TITLE : chat?.title;
}

/** A task by its title, a chat by its own; one nobody named says what it is. */
function placeOf(db: Db, stay: Stay): string {
  const title = (stay.taskId && db.get<{ title: string }>(
    'SELECT title FROM tasks WHERE id = ? AND COALESCE(parent_id, id) = ?', [stay.taskId, stay.conversationId],
  )?.title)
    || chatName(db, stay.conversationId);
  if (title?.trim()) return excerpt(title, 80);
  const members = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM members WHERE conversation_id = ? AND left_at IS NULL', [stay.conversationId])?.n;
  return members === 2 ? 'its 1:1 chat' : 'its chat';
}

function splitView(split: Split, runs: Run[] | undefined, db: Db | undefined, stay: Stay | undefined): SplitView {
  const latest = runs?.[runs.length - 1];
  const place = db && !atWorkOrOver(split) ? stay : undefined;
  const waits = place
    ? { line: 'Stays with its chat', since: place.since, stays: split.status === 'queued' && place.rests }
    : waitOf(db, split);
  const view = { ...split, ...(latest ? { run: runView(latest) } : {}), runs: runs?.length ?? 0, ...(waits ? { waits } : {}) };
  if (place) places.set(view, place);
  return view;
}

/** Add titles only after the caller has checked access to the stay's chat, not just the group's chat. */
export function viewForReader(db: Db, group: SplitGroupView, readsChat: (chat: string) => boolean): SplitGroupView {
  let changed = false;
  const splits = group.splits.map((split) => {
    const place = places.get(split);
    if (!place || !split.waits || !readsChat(place.conversationId)) return split;
    const line = `Stays with ${placeOf(db, place)}`;
    if (line === split.waits.line) return split;
    changed = true;
    return { ...split, waits: { ...split.waits, line } };
  });
  return changed ? { ...group, splits } : group;
}

/** Full views of these groups, in the order given. */
export function groupViews(deps: { repo: SplitRepo; runs: RunJournal; db?: Db }, groups: readonly SplitGroup[]): SplitGroupView[] {
  if (!groups.length) return [];
  const splits = deps.repo.listSplits({ groupIds: groups.map((group) => group.id) });
  const runs = runsBySplit(deps.runs, splits.map((split) => split.id));
  const staying = new Map((deps.db && !splits.every(atWorkOrOver) ? stays(deps.db) : []).map((stay) => [stay.splitId, stay]));
  return groups.map((group) => {
    const own = splits.filter((split) => split.groupId === group.id).sort((a, b) => a.idx - b.idx);
    const all = own.flatMap((split) => runs.get(split.id) ?? []);
    const costUsd = sum(all.map((run) => run.costUsd));
    const notionalUsd = sum(all.map((run) => run.notionalUsd));
    return {
      ...group, splits: own.map((split) => splitView(split, runs.get(split.id), deps.db, staying.get(split.id))),
      ...(costUsd !== undefined ? { costUsd } : {}), ...(notionalUsd !== undefined ? { notionalUsd } : {}),
    };
  });
}

export function groupView(deps: { repo: SplitRepo; runs: RunJournal; db?: Db }, group: SplitGroup): SplitGroupView {
  return groupViews(deps, [group])[0];
}
