// Piece A: a part that stays while its agent moves to another PC (src/runtime/splits/runner.ts stopOne, stay-life.ts
// freeEnded, handover.ts takeSplits). Its place is kept while the agent lives elsewhere and while its hand-over is on the way;
// where the agent lives and the part does not go on, the place is free, else nobody would answer there. Ten days of turns do
// not keep a part from going on at the new PC, nor its other results from coming along. A person's Stop holds there too, also
// when its agent moves before the stopped turn is over (stay-life.ts restForMove).
// Owns: these assertions only. Never: which lines are read where the numbers differ (stay-two-pcs*.test.ts), an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isArriving, startMoves } from '../../../src/runtime/agents/move.ts';
import { journalAnswer } from '../../../src/runtime/agents/publishing.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { MOVED_TEXT, splitsOf, stopForMove, takeSplits, type SplitsWire } from '../../../src/runtime/splits/handover.ts';
import { MOVED_NOTE, PUT_BACKS } from '../../../src/runtime/splits/reconcile.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { SPLIT_LIMITS } from '../../../src/shared/model/splits.ts';
import { agent } from '../chat/harness.ts';
import { AVA, resting, stayWorld, type StayWorld } from './stay-world.ts';

const pc = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord =>
  ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

/** This PC and another one of the same person. */
function twoPcs(w: StayWorld): void {
  const devices = new DevicesRepo(w.db);
  devices.upsert(pc('dev_here', { self: true }));
  devices.upsert(pc('dev_new'));
}

const beat = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

/** Its synced row says from now on where the agent runs. */
async function livesOn(w: StayWorld, deviceId: string): Promise<void> {
  w.bus.emit('agent.upserted', w.org.add(agent(AVA, 'Ava', { deviceId })));
  await beat();
}

/** The agent goes to the other PC, and this is what the hand-over answer holds of its parts. */
async function leaves(w: StayWorld): Promise<SplitsWire> {
  await livesOn(w, 'dev_new');
  stopForMove(w.s, AVA);
  return JSON.parse(JSON.stringify(splitsOf(w.s, AVA))) as SplitsWire;
}

test('its agent moves away and comes back without it: its place is kept meanwhile, then the main part answers there', async () => {
  const w = stayWorld();
  twoPcs(w);
  const { groupId, id } = resting(w);
  const line = w.says('Did last night work?'); // the move cuts the turn that reads it
  await livesOn(w, 'dev_new');
  stopForMove(w.s, AVA);
  w.restart();
  assert.deepEqual([w.row(groupId).status, w.row(groupId).error], ['stopped', MOVED_TEXT]);
  assert.equal(w.stay(id)?.conversationId, w.task, 'its place waits for it on the new PC');
  assert.deepEqual(w.wakeNotes('message'), []);

  await livesOn(w, 'dev_here');
  assert.equal(w.stay(id), undefined);
  const wakes = w.wakeNotes('message');
  assert.equal(wakes.length, 1, 'the line its turn was cut at is the main part\'s now');
  assert.match(wakes[0]!.note!, new RegExp(`#${line.seq}\\b`));
});

/** Its second turn works, with a note and a line of the person. `before`: what happens in it first; `stop`: the person stops it there, and its lane has not reported the end yet. */
function atWork({ stop, before }: { stop: boolean; before?: (w: StayWorld, id: string) => void }) {
  const w = stayWorld();
  twoPcs(w);
  const { groupId, id } = resting(w);
  w.lanes.usable = false;
  w.splits.noteFor(id, 'The server moved to a new address.');
  w.says('Did last night work?');
  w.lanes.free();
  assert.equal(w.starts(id), 2);
  before?.(w, id);
  if (stop) w.splits.stop({ conversationId: w.task }, HUMAN_ID, undefined, true);
  assert.equal(w.row(groupId).status, 'running');
  return { w, groupId, id };
}

/** The hand-over arrives at another PC, where the task has this world's own id. */
function arrivesWith(wire: SplitsWire): StayWorld {
  const next = stayWorld();
  assert.equal(takeSplits(next.s, AVA, 'dev_old', { ...wire, stays: wire.stays!.map((stay) => ({ ...stay, conversationId: next.task, taskId: next.task })) }), 1);
  return next;
}
const notesOf = (w: StayWorld) => w.lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');

test('the person stops its turn, and its agent moves before that turn is over: it rests at the new PC, and the next line starts it', async () => {
  const { w: old, groupId, id } = atWork({ stop: true });
  const next = arrivesWith(await leaves(old));
  assert.equal(next.starts(id), 0, 'what the person stopped does not run there');
  assert.deepEqual([next.row(groupId).status, next.stay(id)!.rests, next.stay(id)!.notes], ['queued', true, []]);
  next.says('And tonight?');
  assert.equal(next.starts(id), 1);
  assert.doesNotMatch(notesOf(next), /The server moved/);
  assert.ok(!notesOf(next).includes(MOVED_NOTE), 'no word that its work goes on');
});

test('nobody stopped it, and its agent moves in the middle of its turn: it does that work at the new PC', async () => {
  const { w: old, id } = atWork({ stop: false });
  const next = arrivesWith(await leaves(old));
  assert.equal(next.starts(id), 1);
  assert.match(notesOf(next), /The server moved/);
  assert.ok(notesOf(next).includes(MOVED_NOTE));
});

const endings: [string, (w: StayWorld, id: string) => void][] = [
  ['it had ended itself in that turn', (w, id) => { journalAnswer(w.s, w.lanes.lanes.get(id)!.runId, 'The backups run by themselves now.', 'internal', undefined, { id: 'call_1', wake: true }); }],
  ['its origin had called it back', (w, id) => { w.splits.callBack(id, true); }],
];
for (const [name, before] of endings) test(`${name}, then the person's Stop and the move: it does not rest at the new PC, its last turn is still to come`, async () => {
  const { w: old, groupId, id } = atWork({ stop: true, before });
  const next = arrivesWith(await leaves(old));
  assert.equal(next.starts(id), 1);
  assert.deepEqual([next.row(groupId).status, next.stay(id)!.rests], ['running', false]);
});

test('the person stops its turn, and its agent moves away and comes back without it: the main part does not get the stopped line', async () => {
  const { w } = atWork({ stop: true });
  await leaves(w);
  await livesOn(w, 'dev_here');
  assert.deepEqual(w.wakeNotes('message'), []);
});

test('its agent is back and the other PC has not answered yet: its place is kept until then, and free when the part does not come', async () => {
  const w = stayWorld();
  twoPcs(w);
  let answer!: (value: unknown) => void;
  w.s.devices = { online: () => true, call: () => new Promise((resolve) => { answer = resolve; }) } as unknown as RuntimeServices['devices'];
  const off = startMoves(w.s);
  const { groupId, id } = resting(w);
  await livesOn(w, 'dev_new');
  assert.deepEqual([w.row(groupId).status, w.row(groupId).error], ['stopped', MOVED_TEXT]);

  await livesOn(w, 'dev_here');
  assert.equal(isArriving(w.s, AVA), true);
  const line = w.says('Are you back?');
  assert.equal(w.stay(id)?.conversationId, w.task, 'the part may still come with the answer');
  assert.deepEqual(w.wakeNotes('message'), []);

  answer({ ok: true });
  await beat();
  assert.equal(isArriving(w.s, AVA), false);
  assert.equal(w.stay(id), undefined, 'seen at once, not with the next line, note or freed lane');
  assert.match(w.wakeNotes('message')[0]?.note ?? '', new RegExp(`#${line.seq}\\b`));
  off();
});

test('after ten days of turns it goes on at the new PC and rests there; cut again and again since its last rest, it does not', async () => {
  const old = stayWorld();
  twoPcs(old);
  const { groupId, id } = resting(old);
  for (let day = 0; day < 10; day++) {
    old.clock.advance(24 * 60 * 60_000);
    old.says('Did last night work?');
    old.lanes.end(id, 'done', { answer: 'Yes.' });
  }
  const kept = old.stay(id)!;
  const wire = await leaves(old);
  assert.ok(wire.runs.length > SPLIT_LIMITS.attempts + PUT_BACKS, 'more turns than a part may be put back');

  assert.deepEqual(wire.stays?.map((stay) => [stay.splitId, stay.conversationId, stay.rests]), [[id, old.task, true]]);

  /** The hand-over arrives at another PC, where the task has this world's own id. `cuts`: turns that were cut since it last rested. */
  const arrives = (cuts: number): StayWorld => {
    const next = stayWorld();
    const stays = wire.stays!.map((stay) => ({ ...stay, conversationId: next.task, taskId: next.task }));
    const last = wire.runs.at(-1)!;
    const cut = Array.from({ length: cuts }, (_, n) => ({ ...last, id: `${String(last.id)}_cut${n}`, status: 'interrupted', started_at: kept.restedAt! + 1 + n }));
    assert.equal(takeSplits(next.s, AVA, 'dev_old', { ...wire, stays, runs: [...wire.runs, ...cut] }), 1);
    return next;
  };

  const next = arrives(0);
  assert.equal(next.row(groupId).status, 'queued');
  assert.equal(next.starts(id), 0, 'it rests there as it did here');
  next.says('And the other disk?');
  assert.equal(next.starts(id), 1);

  const flapped = arrives(SPLIT_LIMITS.attempts + PUT_BACKS + 1);
  assert.deepEqual([flapped.row(groupId).status, flapped.row(groupId).error], ['stopped', MOVED_TEXT]);
  assert.equal(flapped.stay(id), undefined, 'and it holds no place where nobody would answer');
});

test('hundreds of long results: its place travels with the newest of them, and the results of its other parts beside it', async () => {
  const old = stayWorld();
  twoPcs(old);
  const { groupId, id } = resting(old);
  const text = 'All is well. '.repeat(1_600); // 20 KB
  for (let turn = 1; turn <= 200; turn++) {
    old.clock.advance(60_000);
    old.says('Did last night work?');
    old.lanes.end(id, 'done', { answer: `${turn}: ${text}` });
  }
  const other = old.split([{ title: 'Look', brief: 'Look at the disks.' }]);
  old.lanes.end(old.row(other).id, 'done', { answer: 'Two disks.' });
  const wire = await leaves(old);
  assert.deepEqual([wire.groups.map((group) => group.id), wire.stays?.map((stay) => stay.splitId)], [[groupId, other], [id]]);
  assert.ok(Buffer.byteLength(JSON.stringify(wire)) <= 3 * 1024 * 1024);
  const turns = wire.runs.filter((run) => run.split_id === id).length;
  assert.ok(turns > 50 && turns < 200, String(turns));
  assert.ok(wire.items.some((item) => JSON.stringify(item).includes('200: All is well.')), 'the last one is its result');
  assert.ok(wire.items.some((item) => JSON.stringify(item).includes('Two disks.')));
});

test('another part of its group ended on day one: its result travels too, however long the life of the one that stays', async () => {
  const old = stayWorld();
  twoPcs(old);
  const { groupId, id } = resting(old, [{ title: 'Backups', brief: 'Look after the backups.' }, { title: 'Look', brief: 'Look at the disks.' }]);
  const look = old.row(groupId, 2).id;
  old.lanes.end(look, 'done', { answer: 'Two disks.' });
  for (let turn = 1; turn <= 200; turn++) {
    old.clock.advance(60_000);
    old.says('Did last night work?');
    old.lanes.end(id, 'done', { answer: `${turn}: ${'All is well. '.repeat(1_600)}` });
  }
  const wire = await leaves(old);
  assert.ok(Buffer.byteLength(JSON.stringify(wire)) <= 3 * 1024 * 1024);
  assert.ok(wire.splits.some((split) => split.id === look && split.status === 'done'));
  assert.equal(wire.runs.filter((run) => run.split_id === look).length, 1);
  assert.ok(wire.items.some((item) => JSON.stringify(item).includes('Two disks.')));
  const started = wire.runs.map((run) => Number(run.started_at ?? 0));
  assert.deepEqual(started, [...started].sort((a, b) => a - b), 'in the order they ran');
});

test('the last result of a part no longer fits beside the newer ones of its group: no older one of it goes in its place', async () => {
  const old = stayWorld();
  twoPcs(old);
  const others = Array.from({ length: 60 }, (_, n) => ({ title: `Disk ${n}`, brief: 'Look at this disk.' }));
  const { groupId, id } = resting(old, [{ title: 'Backups', brief: 'Look after the backups.' }, ...others]);
  const long = 'All is well. '.repeat(2_400); // 31 KB, about the longest a result can be; 60 of them are more than the room
  for (let idx = 2; idx <= 61; idx++) old.lanes.end(old.row(groupId, idx).id, 'done', { answer: `${idx}: ${long}` });
  for (const answer of ['An older word.', `In full: ${long}`]) {
    old.clock.advance(60_000);
    old.says('Did last night work?');
    old.lanes.end(id, 'done', { answer });
  }
  old.db.run('UPDATE runs SET started_at = started_at - 1000000000 WHERE split_id = ?', [id]); // its turns were before those of the others
  const wire = await leaves(old);
  assert.deepEqual([wire.groups.map((group) => group.id), wire.stays?.map((stay) => stay.splitId)], [[groupId], [id]]);
  assert.ok(wire.runs.length > 30 && wire.runs.length < 60, String(wire.runs.length));
  assert.deepEqual(wire.runs.filter((run) => run.split_id === id), []);
});

test('it moves in the middle of work that goes on from its own handover: on the new PC that work goes on without a line', async () => {
  const old = stayWorld();
  twoPcs(old);
  const { id } = resting(old);
  old.says('Restore the whole archive.');
  old.lanes.end(id, 'failed', { retryable: true, goesOn: true, error: 'It goes on from its own handover.' });
  assert.equal(old.starts(id), 3);
  const wire = await leaves(old);
  assert.deepEqual(wire.stays?.map((stay) => [stay.rests, stay.goesOn]), [[false, true]]);

  const next = stayWorld();
  const stays = wire.stays!.map((stay) => ({ ...stay, conversationId: next.task, taskId: next.task }));
  assert.equal(takeSplits(next.s, AVA, 'dev_old', { ...wire, stays }), 1);
  next.splits.pump();
  assert.equal(next.starts(id), 1);
});

test('its own row is gone, as after its group was cleared away: it keeps no place, and the line is the main part\'s', () => {
  const w = stayWorld();
  const { groupId, id } = resting(w);
  w.db.run('DELETE FROM splits WHERE id = ?', [id]);
  w.db.run('DELETE FROM split_groups WHERE id = ?', [groupId]);
  const line = w.says('Did last night work?');
  assert.equal(w.stay(id), undefined);
  const note = w.wakeNotes('message')[0]?.note ?? '';
  assert.match(note, new RegExp(`#${line.seq}\\b`));
  assert.match(note, /^A part of mine stayed here and has ended\./, 'without its row nobody knows its name');
  assert.ok(!note.includes(id));
});
