// 3.4.56 (10.12.2026): with 40 turns at work the runtime's one thread fell so far behind that engines timed out connecting
// to Autark's tools. The turn gate holds further background turns then (never a person's, none for more than BUSY_MAX_MS),
// and the open-work list is no longer computed at every activity event.
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { BUSY_FLOOR, BUSY_MAX_MS, TurnMemoryGate } from '../../../src/runtime/agents/dispatch-memory.ts';
import { personWaits } from '../../../src/runtime/agents/awaited-line.ts';
import type { WakeGroup } from '../../../src/runtime/agents/dispatch-groups.ts';
import { markAddressed } from '../../../src/runtime/chat/addressed.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

const GIB = 1024 ** 3;
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture() {
  let now = 0;
  let lag = 0;
  let check: (() => void) | undefined;
  const started: string[] = [];
  const notes: Array<{ runId: string; short?: string }> = [];
  const gate = new TurnMemoryGate({
    free: () => 32 * GIB, now: () => now, headroom: GIB, enabled: () => true, waitingForSplit: (splitId) => splitId === 'awaited',
    lag: () => lag,
    schedule: (next) => { check = next; return () => { check = undefined; }; },
  });
  return {
    run: (runId: string, options: { person?: boolean; split?: { splitId: string; parentRunId: string } } = {}) => {
      void gate.acquire({ runId, ...options, signal: new AbortController().signal }, (note) => notes.push({ runId, short: note.short }))
        .then((release) => { if (release) started.push(runId); });
      return settled();
    },
    /** `count` turns at work, started long enough ago to be in the readings. */
    async fill(count: number) {
      for (let i = 0; i < count; i++) await this.run(`bg${i}`);
      now += 60_000;
      started.length = 0;
    },
    behind: (ms: number) => { lag = ms; },
    tick: (ms = 3000) => { now += ms; check?.(); return settled(); },
    started, notes,
  };
}

test('a runtime that is behind holds a further background turn until it catches up', async () => {
  const f = fixture();
  await f.fill(BUSY_FLOOR);
  f.behind(1700);
  await f.run('background');
  assert.deepEqual(f.started, []);
  assert.deepEqual(f.notes, [{ runId: 'background', short: 'busy' }]);
  f.behind(10);
  await f.tick();
  assert.deepEqual(f.started, ['background']);
});

test('with few turns at work a late event loop holds nothing', async () => {
  const f = fixture();
  await f.fill(BUSY_FLOOR - 1);
  f.behind(5000);
  await f.run('background');
  assert.deepEqual(f.started, ['background']);
});

test("a person's turn, and the part it waits for, pass the background turns a busy runtime holds", async () => {
  const f = fixture();
  await f.fill(BUSY_FLOOR);
  f.behind(1700);
  await f.run('background');
  await f.run('person', { person: true });
  await f.run('part', { split: { splitId: 'awaited', parentRunId: 'person' } });
  assert.deepEqual(f.started, ['person', 'part']);
});

test('a turn held because the runtime is busy starts after BUSY_MAX_MS anyway, one per recheck', async () => {
  const f = fixture();
  await f.fill(BUSY_FLOOR);
  f.behind(1700);
  await f.run('first');
  await f.run('second');
  await f.tick(BUSY_MAX_MS - 1000);
  assert.deepEqual(f.started, []);
  await f.tick(1000);
  assert.deepEqual(f.started, ['first']);
  await f.tick();
  assert.deepEqual(f.started, ['first', 'second']);
});

test('a burst of starts counts before the event loop shows it', async () => {
  const f = fixture();
  await f.fill(BUSY_FLOOR);
  for (let i = 0; i < 20; i++) await f.run(`burst${i}`);
  assert.equal(f.started.length, 10); // BUSY_LAG_MS / 30 ms
});

test('a person waits on their answer, their retry and an unseen line meant for the agent – not on a line it only reads', (t) => {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  const line = { conversationId: 'ch_1', seq: 4, authorId: 'human', authorKind: 'human' as const, kind: 'text' as const, silent: false };
  const services = {
    db,
    chats: { members: () => [{ memberId: 'ag_me', readSeq: 3 }, { memberId: 'ag_other', readSeq: 3 }], messages: () => [line] },
  } as unknown as Parameters<typeof personWaits>[0];
  markAddressed({ db }, line, ['ag_me']); // a group line addressed to ag_me: ag_other only reads it
  const waits = (agentId: string, reason: WakeGroup['reason'], origin?: WakeGroup['origin'], chatId: string | undefined = 'ch_1') =>
    personWaits(services, agentId, { reason, origin }, chatId);
  assert.equal(waits('ag_me', 'message'), true);
  assert.equal(waits('ag_other', 'message'), false);
  assert.equal(waits('ag_other', 'answer'), true);
  assert.equal(waits('ag_other', 'manual'), true);
  assert.equal(personWaits(services, 'ag_other', { reason: 'message', origin: { source: 'float', label: 'Float bar' } }, undefined), true);
});
