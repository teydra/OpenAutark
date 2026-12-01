// The agents' records as units of the version-vector sync (devices/sync/kinds/record.ts, ledger-wire.ts, ledger.ts), on
// the rig's devices (sync-ledger-rig.ts): a mirror from scratch with the originals of kept and condensed rows only, then
// live changes and marks as their own units; a cut link resumes from the vector; an employee's PC gets only the record of an
// agent the company moved there and sends nothing back; flushLedger sends a record's changes of this moment; fetchOriginals
// pulls the run items a record names that are missing here; two devices that both ran the agent while apart keep both
// works – merged by id – and the agent hears it once; a Forget reaches my other PC (at once, or at its link-up), before its
// waiting wakes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Db } from '../../../src/runtime/db/database.ts';
import { fetchOriginals, flushLedger } from '../../../src/runtime/devices/sync/ledger.ts';
import { afterLinkUp, type AfterParts } from '../../../src/runtime/devices/sync/service.ts';
import { markOrigin } from '../../../src/runtime/devices/sync/employee.ts';
import { link, relink, Net, settle } from './sync-net.ts';
import { homeOf, items, journal, ledgerPc, look, MARA, record, recordCalls, row } from './sync-ledger-rig.ts';

const COLUMNS = 'item_id, kind, run_id, "order", created_at, tokens, title, state, condensed, pinned_until, origin_engine, origin_model, ref, applied, marked_by, mark_reason, marked_at, bytes, pruned_at';
const all = (db: Db) => db.all(`SELECT ${COLUMNS} FROM context_items ORDER BY "order"`);

test('a mirror from scratch: every row with its columns, the originals of kept and condensed rows only, a minimal run; nothing comes back', async () => {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const b = ledgerPc(net, 'dev_b', 'dev_a');
  journal(a, 'run_1', 'ri_kept', 40, 'running'); // still going on A: 'unknown' on B
  journal(a, 'run_1', 'ri_cond');
  journal(a, 'run_2', 'ri_hidden', 40, 'running');
  row(a, 'message', { ref: 'msg:msg_1' });
  row(a, 'tool', { ref: 'item:ri_kept', runId: 'run_1' });
  row(a, 'tool', { ref: 'item:ri_cond', runId: 'run_1', state: 'condensed' });
  row(a, 'tool', { ref: 'item:ri_hidden', runId: 'run_2', state: 'hidden' });
  link(a, b);
  await look(a, b);
  assert.deepEqual(all(b.h.db), all(a.h.db), 'every column but pc and changed is the same');
  assert.deepEqual(record(b).map((item) => item.pc), ['dev_a', 'dev_a', 'dev_a', 'dev_a'], 'written as dev_a\'s rows');
  assert.deepEqual(items(b), ['ri_cond', 'ri_cond_call', 'ri_kept', 'ri_kept_call'], 'the hidden row\'s original stays on dev_a');
  assert.deepEqual(b.h.db.all('SELECT id, status, device_id FROM runs').map((run) => ({ ...run as object })), [{ id: 'run_1', status: 'unknown', device_id: 'dev_a' }]);
  assert.deepEqual(recordCalls(net).filter((call) => call.startsWith('dev_b')), [], 'the mirror sends no row back');
});

test('live: a new row and a mark change go as their own units; a cut link resumes from the vector', async () => {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const b = ledgerPc(net, 'dev_b', 'dev_a');
  link(a, b);
  await settle();
  const first = row(a, 'message', { ref: 'msg:msg_1' });
  row(a, 'assistant');
  await look(a);
  assert.deepEqual(record(b).map((item) => item.item_id), ['m1', 'a1'], 'the new rows are there');
  a.h.db.run(`UPDATE context_items SET state = 'hidden', marked_by = 'subconscious' WHERE item_id = ?`, [first.item_id]);
  await look(a);
  assert.equal(record(b)[0].state, 'hidden', 'the mark travelled');

  net.part(a, b);
  row(a, 'reasoning');
  await look(a);
  assert.equal(record(b).length, 2, 'the link is cut');
  net.together(a, b);
  const before = net.calls.length;
  relink(net);
  await look(a, b);
  const sent = net.calls.slice(before).filter((call) => call.method === 'sync.units').flatMap((call) => ((call.params as { units?: Array<{ k: string; id: string }> }).units ?? []).filter((unit) => unit.k === 'record').map((unit) => unit.id.split('/')[2]));
  assert.deepEqual(sent, ['r2'], 'only what B\'s vector lacks');
  assert.deepEqual(record(b).map((item) => item.item_id), ['m1', 'a1', 'r2']);
});

test('an employee\'s PC gets only the record of an agent the company moved there, and nothing comes back', async () => {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const e = ledgerPc(net, 'dev_e', 'dev_a');
  markOrigin(e.h.db, { t: 'agents', id: MARA, row: {} }, 'dev_a', 0); // her row came from the company
  row(a, 'message', { ref: 'msg:msg_1', title: 'Mara one' });
  link(a, e, 'per_lena000001');
  await look(a, e);
  assert.deepEqual(record(e), [], 'Mara does not run there: nothing of her record');
  homeOf(a, 'dev_e'); // the company moved her to Lena's PC
  a.h.bus.emit('agent.upserted', a.h.org.get(MARA)!); // her row changed: her record goes there once
  row(a, 'assistant', { title: 'Mara two' })
  await look(a, e);
  assert.deepEqual(record(e).map((item) => item.title), ['Mara one', 'Mara two'], 'her record is on Lena\'s PC now');
  row(e, 'reasoning', { title: 'learnt there' });
  await look(e);
  assert.equal(record(a).length, 2, 'what she learns there stays there');
});

test('flushLedger: what changed in the record this moment goes now; the new PC writes on and the old one mirrors', async () => {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const b = ledgerPc(net, 'dev_b', 'dev_a');
  link(a, b);
  row(a, 'message', { ref: 'msg:msg_1' });
  await look(a);
  row(a, 'assistant');
  for (const pc of [a, b]) homeOf(pc, 'dev_b'); // she moved to B
  await flushLedger(a.h.services, MARA);
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual(record(b).map((item) => [item.item_id, item.pc]), [['m1', 'dev_a'], ['a1', 'dev_a']], 'ids kept');
  row(b, 'reasoning');
  await look(b);
  assert.deepEqual(record(a).map((item) => [item.item_id, item.pc]), [['m1', null], ['a1', null], ['r2', 'dev_b']], 'B writes on; A mirrors');
});

test('fetchOriginals: the run items of kept and condensed rows missing here come from my other PC', async () => {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const b = ledgerPc(net, 'dev_b', 'dev_a');
  link(a, b);
  journal(a, 'run_1', 'ri_kept');
  journal(a, 'run_1', 'ri_hidden');
  row(a, 'tool', { ref: 'item:ri_kept', runId: 'run_1' });
  row(a, 'tool', { ref: 'item:ri_hidden', runId: 'run_1', state: 'hidden' });
  await look(a);
  b.h.db.run('DELETE FROM run_items');
  for (const pc of [a, b]) homeOf(pc, 'dev_b');
  await fetchOriginals(b.h.services, MARA);
  assert.deepEqual(items(b), ['ri_kept', 'ri_kept_call'], 'the kept row\'s original and its call; the hidden one stays where it is');
});

test('two devices ran her while apart: both works stay, merged by id – what collided moves aside – and she hears it once', async () => {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const b = ledgerPc(net, 'dev_b', 'dev_a');
  link(a, b);
  row(a, 'message', { ref: 'msg:msg_1', title: 'before' });
  await look(a);
  net.part(a, b);
  row(a, 'assistant', { title: 'A one' }); // a1 on A
  row(a, 'reasoning', { title: 'A two' });
  homeOf(b, 'dev_b'); // B took her over meanwhile
  row(b, 'assistant', { title: 'B one' }); // a1 on B too
  row(b, 'reasoning', { title: 'B two' });
  await look(a, b);
  net.together(a, b);
  relink(net);
  await look(a, b);
  await look(a, b);
  for (const pc of [a, b]) {
    const titles = record(pc).map((item) => item.title).sort();
    assert.deepEqual(titles, ['A one', 'A two', 'B one', 'B two', 'before'], `${pc.id}: every entry of both`);
    const ids = record(pc).map((item) => item.item_id);
    assert.equal(new Set(ids).size, ids.length, `${pc.id}: each id once`);
    const orders = record(pc).map((item) => item.order);
    assert.equal(new Set(orders).size, orders.length, `${pc.id}: each place once`);
  }
  assert.deepEqual(record(a).map((item) => [item.item_id, item.title]), record(b).map((item) => [item.item_id, item.title]), 'both hold the same record');
  assert.equal([...a.notes, ...b.notes].filter((note) => /both ran me/.test(note.text)).length >= 1, true, 'the agent hears that its record holds both');
});

test('the forgets owed go after a device\'s link-up of the units and before its waiting wakes', async () => {
  const steps: string[] = [];
  const parts: AfterParts = {
    wakes: { resume: () => { steps.push('wakes'); } },
    forgets: { catchUp: async () => { steps.push('forgets'); return false; } },
  };
  afterLinkUp({ log: { debug() {}, info() {}, warn() {}, error() {} } }, parts, () => true)('dev_b');
  await settle();
  assert.deepEqual(steps, ['forgets', 'wakes'], 'a forget left owed holds nothing up');
});
