// The first link-up after the update (identity-sync P6, devices/sync/digest.ts and local.ts): two devices that both held
// the same records before the sync stamp them at 0 with stamps of their own, then compare key ranges by digest – of 10,000
// equal entries and 50 different ones only the 50 states travel, plus the digests; a link-up cut in the middle starts over
// and finds what it did equal, nothing is skipped (missing, extra and differing entries all arrive, a unit that could not
// be written comes again); a member's device gets states, never a digest's verdict. The first stamping goes in slices with
// one block of counters each and keeps the record's mark, so a restart looks at what changed since its last look.
// Owns: these assertions. Never: a real channel (sync-net.ts passes JSON like it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIGEST_METHOD } from '../../../src/runtime/devices/sync/digest.ts';
import { UNITS_METHOD } from '../../../src/runtime/devices/sync/engine.ts';
import { lookAtRecord } from '../../../src/runtime/devices/sync/kinds/record.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const AGENT = 'ag_mara';
const T0 = Date.UTC(2026, 10, 1, 9, 0, 0);
const source = (pc: Pc) => `${pc.device.user}.${pc.device.n}`;

/** Record entries as the sync before P6 left them on a device: `title(i)` per entry, none where it says undefined. */
function fill(pc: Pc, count: number, title: (i: number) => string | undefined = (i) => `entry ${i}`): void {
  pc.h.db.tx(() => {
    for (let i = 1; i <= count; i++) {
      const text = title(i);
      if (text === undefined) continue;
      pc.h.db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, "order", created_at, tokens, title, state, applied)
        VALUES (?, 'main', ?, 'message', ?, ?, 10, ?, 'hidden', 'hidden')`, [AGENT, `m${i}`, i, T0 + i, text]);
    }
  });
}

/** What a device held before the update (written while its sync is stopped), then its first start: stamped at 0, with its own stamps. */
async function beforeTheUpdate(pc: Pc, count: number, title?: (i: number) => string | undefined): Promise<void> {
  pc.detach();
  fill(pc, count, title);
  pc.h.db.exec("DELETE FROM sync_units; DELETE FROM sync_seen; DELETE FROM kv WHERE ns = 'sync.record'");
  await pc.restart().engine.stamped;
}

const titles = (pc: Pc) => new Map(pc.h.db.all<{ item_id: string; title: string }>('SELECT item_id, title FROM context_items WHERE agent_id = ?', [AGENT]).map((row) => [row.item_id, row.title]));
const recordStates = (net: Net, from: string) => net.calls.filter((call) => call.method === UNITS_METHOD && call.from === from)
  .flatMap((call) => ((call.params as { units?: Array<{ k: string; id: string }> }).units ?? []).filter((unit) => unit.k === 'record').map((unit) => unit.id));
const bytes = (net: Net, method: string) => net.calls.filter((call) => call.method === method).reduce((sum, call) => sum + JSON.stringify(call.params).length, 0);
const settled = async () => { for (let i = 0; i < 4; i++) await settle(); };

test('10,000 equal record entries and 50 different ones: the first link-up after the update moves the 50 states and the digests', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  const differs = (i: number) => i % 200 === 7; // 50 entries spread over the record
  await beforeTheUpdate(a, 10_000);
  await beforeTheUpdate(b, 10_000, (i) => (differs(i) ? `entry ${i}, written on B` : `entry ${i}`));
  assert.equal(a.sync.engine.units.get('record', `${AGENT}/main/m1`)?.at, 0, 'what was there before the sync is stamped at 0');
  const full = [...titles(a).keys()].reduce((sum, item) => sum + JSON.stringify(a.sync.engine.kinds.get('record')!.read(`${AGENT}/main/${item}`)).length, 0);

  link(a, b);
  await settled();
  assert.ok(a.sync.engine.steady('dev_b') && b.sync.engine.steady('dev_a'), 'both link-ups complete');
  const sent = recordStates(net, 'dev_a');
  assert.equal(sent.length, 50, `A sends the 50 different states only (${sent.length})`);
  assert.ok(sent.every((key) => differs(Number(key.split('/').pop()!.slice(1)))), 'and exactly those');
  assert.deepEqual(recordStates(net, 'dev_b'), [], 'B sends none: of two versions from before the sync the first device\'s wins (apply.ts), and A says so by key');
  assert.deepEqual(titles(b), titles(a), 'both hold the same record');
  const digests = bytes(net, DIGEST_METHOD);
  assert.ok(digests < full / 5, `the digests (${digests} characters) are a fraction of the states (${full})`);
  assert.equal(a.sync.engine.own()[source(b)], b.numbers.counter(), 'A\'s vector holds all of B\'s stamps');
  assert.equal(b.sync.engine.own()[source(a)], a.numbers.counter(), 'B\'s vector holds all of A\'s stamps');
  const moved = b.sync.engine.units.get('record', `${AGENT}/main/m7`)!;
  assert.equal(moved.v, a.sync.engine.units.get('record', `${AGENT}/main/m7`)!.v, 'a state that travelled keeps the version it came with');

  net.calls.length = 0; // a later change goes as before
  a.h.db.run("UPDATE context_items SET title = 'renamed on A' WHERE agent_id = ? AND item_id = 'm9'", [AGENT]);
  lookAtRecord(a.h.db);
  a.sync.engine.offline('dev_b');
  b.sync.engine.offline('dev_a');
  await a.sync.catchUp('dev_b');
  await b.sync.catchUp('dev_a');
  await settled();
  assert.equal(titles(b).get('m9'), 'renamed on A');
  assert.deepEqual(net.calls.filter((call) => call.method === DIGEST_METHOD), [], 'a link-up with little to send sends states, no digests');
});

test('a link-up cut in the middle starts over, finds what it did equal, and skips nothing: missing, extra and different entries all arrive', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  await beforeTheUpdate(a, 3000, (i) => (i > 2980 ? undefined : `entry ${i}`)); // the last 20 only on B
  await beforeTheUpdate(b, 3000, (i) => (i % 10 === 3 ? `entry ${i} on B` : i % 25 === 4 ? undefined : `entry ${i}`)); // 300 different, 120 missing on B
  const receive = b.handlers.get(UNITS_METHOD)!;
  let calls = 0;
  b.handlers.set(UNITS_METHOD, async (params, from) => {
    const answer = await receive(params, from);
    if ((params as { units?: Array<{ k: string }> }).units?.some((unit) => unit.k === 'record') && ++calls === 1) net.up = false; // B goes down after the first record states
    return answer;
  });
  link(a, b);
  await settled();
  assert.ok(recordStates(net, 'dev_a').length > 0 && recordStates(net, 'dev_a').length < 400, 'part of what differs arrived');
  assert.equal(b.sync.engine.own()[source(a)], undefined, 'no claim came: B\'s vector holds nothing of A');

  b.handlers.set(UNITS_METHOD, receive);
  const first = recordStates(net, 'dev_a').length;
  const sync = b.restart(); // the process starts again on the same data
  net.up = true;
  assert.ok(await sync.catchUp('dev_a'));
  assert.ok(await a.sync.catchUp('dev_b'));
  await settled();
  const again = recordStates(net, 'dev_a').length - first;
  assert.ok(again < 420, `the second link-up sends only what was still different (${again})`);
  const onA = titles(a);
  const onB = titles(b);
  for (let i = 1; i <= 3000; i++) assert.equal(onB.get(`m${i}`), onA.get(`m${i}`) ?? onB.get(`m${i}`), `entry ${i} the same on both`);
  assert.equal(onA.size, 3000, 'A has B\'s 20 extra entries');
  assert.equal(onB.size, 3000, 'B has the 120 it lacked');
  assert.deepEqual(onB, onA);
  assert.equal(b.sync.engine.own()[source(a)], a.numbers.counter(), 'and B\'s vector holds all of A');
});

test('an entry B cannot write in a digest link-up is answered as failed, no claim passes it, and the next link-up brings it', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  await beforeTheUpdate(a, 1000);
  await beforeTheUpdate(b, 1000, (i) => (i === 500 ? 'entry 500 on B' : `entry ${i}`));
  const kind = b.sync.engine.kinds.get('record')!;
  const write = kind.write;
  kind.write = () => { throw new Error('disk full'); };
  link(a, b);
  await settled();
  assert.equal(titles(b).get('m500'), 'entry 500 on B', 'not written');
  const counter = Number(a.sync.engine.units.get('record', `${AGENT}/main/m500`)!.v.split('.')[2]);
  assert.ok((b.sync.engine.own()[source(a)] ?? 0) < counter, 'B\'s vector stays below it');
  kind.write = write;
  assert.ok(await a.sync.catchUp('dev_b'));
  await settled();
  assert.equal(titles(b).get('m500'), 'entry 500', 'it came again');
  assert.equal(b.sync.engine.own()[source(a)], a.numbers.counter());
});

test('a member\'s device is no whole link: every range it is offered is answered "send the states"', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const m = makePc(net, 'dev_m');
  link(a, m, 'per_ida');
  await settled();
  const answer = await m.handlers.get(DIGEST_METHOD)!({ k: 'record', r: [['', null, 'x'.repeat(40)]] }, 'dev_a') as { a: string };
  assert.equal(answer.a, 'e');
  const asked = await a.handlers.get(DIGEST_METHOD)!({ k: 'messages', r: [['', null, 'x'.repeat(40)], ['a', 'b', 'y'.repeat(40)]] }, 'dev_m') as { a: string };
  assert.equal(asked.a, 'ee');
});

test('the first stamping goes in slices with a block of counters each; a restart looks at what changed since its last look', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const before = a.numbers.counter();
  await beforeTheUpdate(a, 4500); // three slices
  const units = a.sync.engine.units;
  assert.equal(a.h.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_units WHERE kind = 'record' AND at = 0")?.n, 4500, 'every entry at 0');
  assert.ok(a.numbers.counter() >= before + 4500, 'counters handed out in blocks');
  assert.equal(a.sync.engine.own()[source(a)], a.numbers.counter(), 'this device\'s vector holds them');
  const mark = new KvRepo(a.h.db).get<number>('sync.record', 'mark');
  assert.equal(mark, a.h.db.get<{ n: number }>('SELECT MAX(changed) AS n FROM context_items')?.n, 'the mark is kept');

  a.detach(); // the app stops before its look saw the next change
  a.h.db.run("UPDATE context_items SET title = 'changed while stopping' WHERE agent_id = ? AND item_id = 'm42'", [AGENT]);
  const counter = a.numbers.counter();
  const sync = a.restart();
  await sync.engine.stamped;
  lookAtRecord(a.h.db); // its look (every LOOK_MS)
  const version = units.get('record', `${AGENT}/main/m42`)!;
  assert.ok(version.at > 0 && Number(version.v.split('.')[2]) > counter, 'the change made before the restart is stamped as a change');
  assert.equal(a.h.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM sync_units WHERE kind = 'record' AND at = 0")?.n, 4499, 'nothing else was stamped again');
  sync.engine.stop();
});
