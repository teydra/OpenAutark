// Piece A: the split world (fixture.ts) with real chats and tasks in place of its fake chat, for parts that stay. Beyond the
// fixture its lanes report how far a turn read its chat, as agents/split-turn.ts does, and a line of the person rings the
// part's doorbell and pumps, as the dispatcher does when it finds a wake for a chat a part holds.
// Owns: fixtures only. Never: imported by src/; no engine, no timers.

import { ChatServiceImpl } from '../../../src/runtime/chat/service.ts';
import { TaskServiceImpl } from '../../../src/runtime/tasks/service.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { ring, stayOf } from '../../../src/runtime/splits/stays.ts';
import type { SplitServiceImpl } from '../../../src/runtime/splits/service.ts';
import type { SplitPartInput } from '../../../src/shared/model/splits.ts';
import { PARENT, world, type FakeLanes, type World, type WorldOptions } from './fixture.ts';

export const AVA = 'ag_ava';
export const DAY = 24 * 60 * 60_000;
export const rest = { goal: 'Look after the backups' };

export function stayWorld(options: WorldOptions = {}) {
  const w = world(options);
  const s = w.services;
  Object.assign(s, { notifications: { notify() {} } });
  Object.assign(w.lanes, { interrupt: async () => {}, urgent: async () => {} });
  s.chats = new ChatServiceImpl(s, { liveGapMs: 0 });
  s.tasks = new TaskServiceImpl(s);
  const home = s.chats.create({ agentIds: [AVA], createdBy: 'human', title: 'Home' }).id;
  /** With its room, which agents.split_tell opens before a part stays there. */
  const newTask = (title: string) => {
    const { id } = s.tasks.create({ title, assigneeKind: 'agent', assigneeId: AVA, createdBy: 'human' });
    threadOf(s, id, AVA);
    return id;
  };
  const task = newTask('Backups');

  /** What each running turn had of its chat as it started: its end says so (SplitRunEnd.read). */
  const had = new Map<string, number>();
  const reads = (splits: SplitServiceImpl) => {
    const inputFor = splits.inputFor.bind(splits);
    const ended = splits.onSplitRunEnd.bind(splits);
    splits.inputFor = (splitId) => { const stay = stayOf(w.db, splitId); if (stay) had.set(splitId, stay.rung); return inputFor(splitId); };
    splits.onSplitRunEnd = (splitId, end) => { const read = had.get(splitId); had.delete(splitId); ended(splitId, { ...end, ...(read === undefined || end.status === 'failed' ? {} : { read }) }); };
    return splits;
  };
  reads(w.splits);

  /** The main part's turn splits these parts in `where` (a chat, or a task's room) and ends. */
  const split = (parts: SplitPartInput[], where: { conversationId?: string; taskId?: string } = { conversationId: home }) => {
    const id = where.taskId ?? where.conversationId ?? home;
    const group = w.splits.create(w.ctx({ conversationId: id, thread: id, ...where }), { ...rest, parts });
    if (w.runs.get(PARENT)?.status === 'running') w.runs.finish(PARENT, { status: 'done', endedAt: w.clock.now() });
    w.splits.afterParentTurn(PARENT, 'done');
    return group.id;
  };
  const row = (groupId: string, idx = 1) => w.deps.repo.listSplits({ groupId }).find((one) => one.idx === idx)!;
  const group = (groupId: string) => w.deps.repo.getGroup(groupId)!;
  const stay = (splitId: string) => stayOf(w.db, splitId);
  /** A line of the person that is for this agent. `splits`: the service that runs now (after a restart). */
  const says = (body: string, where = task, splits = w.splits) => {
    w.clock.advance(1000);
    const line = s.chats.send({ conversationId: where, authorId: 'human', authorKind: 'human', body });
    ring(s, AVA, where);
    splits.pump();
    return line;
  };
  const starts = (splitId: string, lanes: FakeLanes = w.lanes) => lanes.started.filter((id) => id === splitId).length;
  /** The main part's wakes that wait now, by reason. */
  const wakeNotes = (reason?: string) => w.db.all<{ reason: string; note: string | null; conversation_id: string | null; task_id: string | null }>(
    'SELECT reason, note, conversation_id, task_id FROM wakes WHERE agent_id = ? ORDER BY due_at', [AVA]).filter((wake) => !reason || wake.reason === reason);
  /** The main part's turn takes its wakes and reads what came back. */
  const mainReads = (splits = w.splits, where: { conversationId?: string; taskId?: string } = { conversationId: home }) => {
    w.clock.advance(60_000);
    const claimed = w.wakes.claim(AVA, w.clock.now());
    w.wakes.done(claimed.map((wake) => wake.id));
    return { claimed, ...where, splits };
  };
  const restart = () => { const again = w.restart(); reads(again.splits); s.splits = again.splits; (s as { dispatcher: unknown }).dispatcher = again.lanes; Object.assign(again.lanes, { interrupt: async () => {}, urgent: async () => {} }); again.splits.watch(); again.splits.reconcile(); return again; };
  return { ...w, s, home, task, newTask, split, row, group, stay, says, starts, wakeNotes, mainReads, restart };
}

export type StayWorld = ReturnType<typeof stayWorld>;

/** One part that stays in the task's room and rests there after its first turn. */
export function resting(w: StayWorld, parts: SplitPartInput[] = [{ title: 'Backups', brief: 'Look after the backups.' }], where?: { conversationId?: string; taskId?: string }) {
  const groupId = w.split(parts, where);
  const id = w.row(groupId).id;
  w.splits.stayWith(id, { conversationId: w.task, taskId: w.task });
  w.lanes.end(id, 'done', { answer: 'I set them up.' });
  return { groupId, id };
}

export type { World };
