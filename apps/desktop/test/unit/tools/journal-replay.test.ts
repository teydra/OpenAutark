// Owns: cached tool replay through the local and guest registry paths, including the journal's compact output.
// Never: uses a real tool, a transport or a persistent journal.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { cachedResult, journalResult } from '../../../src/runtime/tools/journal.ts';
import { outputText } from '../../../src/runtime/tools/outputs.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { text, type Guest, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

const name = 'tile.read';
const callId = 'square';
const saved = text('saved tile');

function fixture(t: TestContext, door: 'local' | Guest['kind'] = 'local', hideResult?: true) {
  const db = memoryDb();
  t.after(() => db.close());
  const runs = new Journal({ db, bus: recordingBus().bus, clock: clock() });
  const services = { db, runs, secrets: { redact: (s: string) => s }, log: { info() {}, warn() {} } } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  const run = t.mock.fn(async () => text('fresh tile'));
  registry.register({ name, hideResult, category: 'read', remote: true, description: 'Read a synthetic tile', inputSchema: { type: 'object' }, run });
  const base = { agent: { id: 'ag_tile' } as ToolContext['agent'], runId: 'run_tile', mode: 'general', signal: new AbortController().signal, status() {} };
  const guest = door === 'local' ? undefined : { kind: door, id: 'guest_tile', name: 'Tiles' };
  const runId = guest ? guestRunId(base, guest) : base.runId;
  const idemKey = `${runId}:${callId}`;
  if (guest) runs.guestRun({ id: runId, agentId: base.agent.id, trigger: 'event' });
  else runs.start({ id: runId, agentId: base.agent.id, trigger: 'manual' });
  const invoke = () => guest
    ? registry.callAsGuest({ name, args: {}, agentId: base.agent.id, runId: base.runId, callId }, guest, base.signal)
    : registry.call(name, {}, base, callId);
  const call = () => runs.item(runId, { kind: 'tool_call', name, idemKey, data: { callId } });
  const result = (output = saved) => journalResult(services, runId, name, callId, idemKey, output, []);
  const withheld = async () => {
    const out = await invoke();
    assert.equal(run.mock.callCount(), 0);
    assert.equal(out.isError, true);
    assert.match(outputText(out), /withheld/);
    assert.doesNotMatch(JSON.stringify(out), /saved tile|fixture failure/);
  };
  return { db, services, runs, runId, idemKey, run, invoke, call, result, withheld };
}

for (const door of ['local', 'pc', 'company'] as const) {
  test(`${door}: an empty journal permits one execution and the recorded pair answers a resend`, async t => {
    const { runs, runId, run, invoke } = fixture(t, door);
    assert.deepEqual(runs.items(runId), []);
    assert.equal(outputText(await invoke()), 'fresh tile');
    assert.deepEqual(await invoke(), text('fresh tile'));
    assert.equal(run.mock.callCount(), 1);
  });

  test(`${door}: a lone result is withheld without executing`, async t => {
    const { result, withheld } = fixture(t, door);
    result();
    await withheld();
  });
}

test('a private reply reaches one caller but not the journal, a concurrent resend or a later replay', async t => {
  const { runs, runId, run, invoke } = fixture(t, 'local', true);
  let deliver!: () => void;
  const waiting = new Promise<void>((ready) => { deliver = ready; });
  run.mock.mockImplementation(async () => { await waiting; return text('private tile'); });
  const first = invoke();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(run.mock.callCount(), 1);
  const resend = invoke();
  deliver();
  assert.equal(outputText(await first), 'private tile');
  for (const out of [await resend, await invoke()]) {
    assert.equal(out.isError, true);
    assert.match(outputText(out), /withheld/);
  }
  assert.equal(run.mock.callCount(), 1);
  const items = runs.items(runId);
  assert.deepEqual(items.map(item => item.kind), ['tool_call', 'tool_result']);
  assert.doesNotMatch(JSON.stringify(items), /private tile/);
  assert.match(JSON.stringify(items), /Private result withheld/);
});

test('a private reply expanded by redaction never creates a file', async t => {
  const { services, runs, runId, invoke } = fixture(t, 'local', true);
  const put = t.mock.fn();
  const expanded = 'masked'.repeat(5000);
  Object.assign(services, { files: { put }, secrets: { redact: (s: string) => s.replace('fresh tile', expanded) } });
  assert.equal(outputText(await invoke()), expanded);
  assert.equal(put.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(runs.items(runId)), /masked|fresh tile/);
});

test('the exact earlier call permits its result across intervening items, preserving a recorded error', async t => {
  const { db, runs, runId, idemKey, run, call, result, invoke } = fixture(t);
  const error: ToolOutput = { ...saved, isError: true, effect: { status: 'unknown' } };
  call();
  runs.item(runId, { kind: 'note', data: {} });
  result(error);
  const [callRow, resultRow] = db.all("SELECT id, seq FROM run_items WHERE kind IN ('tool_call', 'tool_result') ORDER BY seq");
  const tx = t.mock.method(db, 'tx');
  const get = t.mock.method(db, 'get');
  assert.deepEqual(await invoke(), error);
  assert.equal(run.mock.callCount(), 0);
  assert.equal(tx.mock.callCount(), 0);
  const reads = get.mock.calls.filter(({ arguments: [sql] }) => /\brun_items\b/.test(sql));
  assert.equal(reads.length, 1);
  const [sql, params] = reads[0].arguments;
  assert.match(sql, /\bJOIN\s+run_items\b/i);
  assert.deepEqual(params, [callRow.id, callRow.seq, idemKey, resultRow.id, resultRow.seq, `${idemKey}:result`, runId, name]);
});

test('a call without a result keeps its cut-off error and never executes again', async t => {
  const { run, call, invoke } = fixture(t);
  call();
  const out = await invoke();
  assert.equal(out.isError, true);
  assert.match(outputText(out), /no result was recorded/);
  assert.equal(run.mock.callCount(), 0);
});

for (const order of ['later', 'equal']) {
  test(`replay withholds a result when the call sequence is ${order}`, async t => {
    const { db, call, result, withheld } = fixture(t);
    result();
    const item = call();
    if (order === 'equal') db.run('UPDATE run_items SET seq = 1 WHERE id = ?', [item.id]);
    await withheld();
  });
}

test('the result read requires the exact call row selected by the lookup', async t => {
  const { db, call, result, withheld } = fixture(t);
  const item = call();
  result();
  const entries = db.all('SELECT id, run_id, idem_key, kind, name, seq FROM run_items ORDER BY seq');
  assert.equal(entries[0].id, item.id);
  entries[0].id = 'unavailable_call';
  t.mock.method(db, 'all', () => entries);
  await withheld();
});

for (const stage of ['initial', 'after gate']) {
  test(`a failed lookup (${stage}) withholds the error details and prevents execution`, async t => {
    const { db, withheld } = fixture(t);
    let first = true;
    t.mock.method(db, 'all', () => {
      if (first && stage === 'after gate') { first = false; return []; }
      throw new Error('fixture failure');
    });
    await withheld();
  });
}

test('an empty replay lookup does not reserve a writer', t => {
  const { db, services, runId, idemKey } = fixture(t);
  const tx = t.mock.method(db, 'tx');
  assert.equal(cachedResult(services, runId, idemKey, () => true), 'empty');
  assert.equal(tx.mock.callCount(), 0);
});

test('a failed result read withholds the error details and prevents execution', async t => {
  const { db, call, result, withheld } = fixture(t);
  call();
  result();
  t.mock.method(db, 'get', () => { throw new Error('fixture failure'); });
  await withheld();
});

test('an invalid lookup response is not proof of an empty journal', async t => {
  const { db, withheld } = fixture(t);
  t.mock.method(db, 'all', () => ({ length: 0 }));
  await withheld();
});

test('an invalid compact output cannot be returned or retried', async t => {
  const { runs, runId, idemKey, call, withheld } = fixture(t);
  call();
  runs.item(runId, { kind: 'tool_result', name, idemKey: `${idemKey}:result`, data: { callId, output: { content: ['saved tile'] } } });
  await withheld();
});

test('an image-only result is unavailable for replay, never an empty success', async t => {
  const { call, result, withheld } = fixture(t);
  call();
  result({ content: [{ type: 'image', mime: 'image/png', dataBase64: 'iVBORw0KGgo=' }] });
  await withheld();
});

test('101 short text parts replay as one text part holding the last row', async t => {
  const { call, result, invoke } = fixture(t);
  call();
  result({ content: Array.from({ length: 101 }, (_, index) => text(`row ${index + 1}`).content[0]) });
  const many = await invoke();
  assert.equal(many.content.length, 1);
  assert.ok(outputText(many).includes('row 101'));
});

test('a normal short reply and an empty result keep their shape', async t => {
  for (const content of [[...text('one').content, ...text('two').content], []]) {
    const { call, result, invoke } = fixture(t);
    call();
    result({ content });
    assert.deepEqual(await invoke(), { content });
  }
});
