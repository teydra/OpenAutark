// Piece A: a part that stays while its agent moves to another PC (src/runtime/splits/runner.ts stopOne, stay-life.ts
// freeEnded, handover.ts takeSplits). Its place is kept while the agent lives elsewhere and while its hand-over is on the way;
// where the agent lives and the part does not go on, the place is free, else nobody would answer there. Ten days of turns do
// not keep a part from going on at the new PC.
// Owns: these assertions only. Never: that the place itself travels with the hand-over, an engine, real waiting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isArriving, startMoves } from '../../../src/runtime/agents/move.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { MOVED_TEXT, splitsOf, stopForMove, takeSplits, type SplitsWire } from '../../../src/runtime/splits/handover.ts';
import { PUT_BACKS } from '../../../src/runtime/splits/reconcile.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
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
  w.splits.pump(); // as with the next line, note or freed lane
  assert.equal(w.stay(id), undefined);
  assert.match(w.wakeNotes('message')[0]?.note ?? '', new RegExp(`#${line.seq}\\b`));
  off();
});

test('after ten days of turns it goes on at the new PC and rests there; cut again and again since its last rest, it does not', () => {
  const old = stayWorld();
  const { groupId, id } = resting(old);
  for (let day = 0; day < 10; day++) {
    old.clock.advance(24 * 60 * 60_000);
    old.says('Did last night work?');
    old.lanes.end(id, 'done', { answer: 'Yes.' });
  }
  const kept = old.stay(id)!;
  stopForMove(old.s, AVA);
  const wire = JSON.parse(JSON.stringify(splitsOf(old.s, AVA))) as SplitsWire;
  assert.ok(wire.runs.length > SPLIT_LIMITS.attempts + PUT_BACKS, 'more turns than a part may be put back');

  /** The hand-over arrives at another PC, where the part's place already is. `cuts`: turns that were cut since it last rested. */
  const arrives = (cuts: number): StayWorld => {
    const next = stayWorld();
    new KvRepo(next.db).set('split.stay', `${AVA} ${next.task}`, { ...kept, conversationId: next.task, taskId: next.task, from: 0, seen: 0, rung: 0 }, next.clock.now());
    const last = wire.runs.at(-1)!;
    const cut = Array.from({ length: cuts }, (_, n) => ({ ...last, id: `${String(last.id)}_cut${n}`, status: 'interrupted', started_at: kept.restedAt! + 1 + n }));
    assert.equal(takeSplits(next.s, AVA, 'dev_old', { ...wire, runs: [...wire.runs, ...cut] }), 1);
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
