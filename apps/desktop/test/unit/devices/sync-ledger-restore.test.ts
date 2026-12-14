// Owns: synthetic peer integrity controls and v1 restore denials.
// Never: contact a real peer or use the transport as restore authorization.

import { unbound } from '../context/restore-fixture.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from '../store/helpers.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputProof, partSeal } from '../../../src/runtime/tools/outputs.ts';
import { LedgerStore } from '../../../src/runtime/context/ledger/store.ts';
import { awayLine, fetchAway, visibleBlobs } from '../../../src/runtime/devices/sync/ledger-fetch.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { restoreFetched, restoreItems } from '../../../src/runtime/context/ledger/restore.ts';
import { link, Net, settle } from './sync-net.ts';
import { homeOf, items, journal, ledgerPc, look, MARA, row, THREAD } from './sync-ledger-rig.ts';

/** Mara's record went from A to B with one hidden tool row; then she moved to B. */
async function moved(tool = 'shell.exec') {
  const net = new Net();
  const a = ledgerPc(net, 'dev_a', 'dev_a');
  const b = ledgerPc(net, 'dev_b', 'dev_a');
  link(a, b);
  journal(a, 'run_1', 'ri_hidden', 30);
  a.h.db.run('UPDATE run_items SET name = ? WHERE run_id = ?', [tool, 'run_1']);
  const hidden = row(a, 'tool', { ref: 'item:ri_hidden', runId: 'run_1', state: 'hidden', title: 'unverified historical title' });
  await look(a);
  for (const pc of [a, b]) homeOf(pc, 'dev_b');
  b.h.services.ledger = new ContextLedgerService({ services: () => b.h.services });
  return { net, a, b, id: hidden.item_id };
}

test('a remote hidden original stays away on restore, independently transferable by the sync fixture', async () => {
  const { net, b, id } = await moved();
  assert.deepEqual(items(b), [], 'a hidden row travels without its original');
  const before = net.calls.length;
  const result = await restoreFetched(unbound(b.h.services, MARA, THREAD), { ids: [id] });
  assert.match(result, /^Nothing restored/);
  assert.doesNotMatch(result, /dev_a|x{30}|on its way/);
  assert.equal(net.calls.length, before);
  assert.deepEqual(items(b), []);
  await fetchAway(b.h.services, MARA, THREAD, [id]);
  assert.deepEqual(items(b), ['ri_hidden', 'ri_hidden_call'], 'the transport still pairs its result');
  assert.match(b.h.services.ledger!.original(MARA, THREAD, id)!.text, /x{30}/);
  assert.equal(b.h.db.get('SELECT state FROM context_items WHERE item_id = ?', [id])?.state, 'hidden');
});

test('missing hidden PC original: identical to unknown offline and online; hints require independent visibility', async () => {
  const { net, b, id } = await moved();
  net.up = false;
  const unknown = restoreItems(unbound(b.h.services, MARA, THREAD), { ids: ['t99'] }).replaceAll('t99', id);
  assert.equal(await restoreFetched(unbound(b.h.services, MARA, THREAD), { ids: [id] }), unknown);
  net.up = true;
  assert.equal(restoreItems(unbound(b.h.services, MARA, THREAD), { ids: [id] }), unknown);
  await settle();
  assert.deepEqual(items(b), []);
  net.up = false;
  b.h.db.run("UPDATE context_items SET state = 'condensed' WHERE item_id = ?", [id]);
  assert.equal(restoreItems(unbound(b.h.services, MARA, THREAD), { ids: [id] }), unknown, 'no independent source');
  b.h.db.run("INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('source', 'Fixture', 'human', 1, 1)");
  b.h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('source', ?, 'agent', 1)", [MARA]);
  b.h.db.run("INSERT OR REPLACE INTO runs (id, agent_id, conversation_id, trigger, status) VALUES ('run_1', ?, 'source', 'message', 'done')", [MARA]);
  const offline = await restoreFetched(unbound(b.h.services, MARA, THREAD), { ids: [id] });
  assert.equal(offline, unknown);
  assert.match(awayLine(b.h.services, MARA, THREAD, id)!, /The original is on dev_a, which is not reachable right now\./);
  net.up = true;
  const before = net.calls.length;
  assert.equal(restoreItems(unbound(b.h.services, MARA, THREAD), { ids: [id] }), unknown);
  await settle();
  assert.deepEqual(items(b), []);
  assert.equal(net.calls.length, before);
  // Exercise the standalone transport only after proving restore did not enter it.
  assert.match(awayLine(b.h.services, MARA, THREAD, id)!, /The original is on dev_a; it is on its way/);
  await settle();
  assert.match(b.h.services.ledger!.original(MARA, THREAD, id)!.text, /x{30}/);
  assert.equal(restoreItems(unbound(b.h.services, MARA, THREAD), { ids: [id] }), unknown);
});

test('paired hidden PC result with an unavailable blob never falls back to either preview', async t => {
  const { net, b, id } = await moved();
  net.up = false;
  journal(b, 'run_1', 'ri_hidden');
  const { db, services } = b.h;
  db.run("UPDATE context_items SET condensed = 'PRIVATE SUMMARY', title = 'PRIVATE TITLE' WHERE item_id = ?", [id]);
  const ledger = services.ledger!;
  const split = 'split:fixture';
  assert.equal(ledger.fork!(MARA, THREAD, split, 'run_1'), 1);
  assert.equal(db.get('SELECT pc FROM context_items WHERE conversation_id = ?', [split])?.pc, 'dev_a');
  const state = () => db.get('SELECT state, applied, marked_at, marked_by, pinned_until FROM context_items WHERE item_id = ?', [id]);
  const before = state();
  const previews: string[] = [];
  db.raw.function('watch_preview', { deterministic: true }, value => { previews.push(String(value)); return value; });
  for (const field of ['title', 'condensed']) {
    db.raw.exec(`ALTER TABLE context_items RENAME COLUMN ${field} TO raw_${field};
      ALTER TABLE context_items ADD COLUMN ${field} TEXT GENERATED ALWAYS AS (watch_preview(raw_${field})) VIRTUAL`);
  }
  previews.length = 0;
  const unknown = restoreItems(unbound(services, MARA, THREAD), { ids: ['t99'], keep: true }).replaceAll('t99', id);
  for (const refs of [{ outputBlob: 'a'.repeat(64) }, { blobIds: ['b'.repeat(64)] }]) {
    db.run("UPDATE run_items SET data = json_patch(data, ?) WHERE id = 'ri_hidden'",
      [JSON.stringify({ output: 'PRIVATE OUTPUT', outputBlob: null, ...refs })]);
    assert.equal(restoreItems(unbound(services, MARA, THREAD), { ids: [id], keep: true }), unknown);
    assert.equal(await restoreFetched(unbound(services, MARA, THREAD), { ids: [id], keep: true }), unknown);
    assert.deepEqual(state(), before);
    assert.equal(restoreItems(unbound(services, MARA, split), { ids: [id], keep: true }), unknown);
    for (const state of ['keep', 'condensed']) {
      db.run('UPDATE context_items SET state = ?', [state]);
      previews.length = 0;
      for (const thread of [THREAD, split]) {
        assert.deepEqual(ledger.view(MARA, thread), []);
        assert.deepEqual(ledger.items(MARA, thread), []);
        assert.equal(restoreItems(unbound(services, MARA, thread), { ids: [id] }), unknown);
      }
      assert.equal(previews.length, 0, 'not even hydrated');
    }
    db.run("UPDATE context_items SET state = 'hidden'");
    previews.length = 0;
  }
  assert.equal(previews.length, 0, 'no ledger preview read for missing hidden blobs');
  db.run("UPDATE context_items SET state = 'condensed' WHERE item_id = ?", [id]);
  assert.equal(restoreItems(unbound(services, MARA, THREAD), { ids: [id] }), unknown);
  db.run("INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('source', 'Fixture', 'human', 1, 1)");
  db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('source', ?, 'agent', 1)", [MARA]);
  db.run("UPDATE runs SET conversation_id = 'source' WHERE id = 'run_1'");
  previews.length = 0;
  assert.equal(restoreItems(unbound(services, MARA, THREAD), { ids: [id] }), unknown);
  const noPreviews: string[] = [];
  assert.deepEqual(previews, noPreviews);
  assert.match(ledger.original(MARA, THREAD, id)!.text, /PRIVATE OUTPUT/);
  assert.ok(previews.includes('PRIVATE TITLE'));
  assert.match(ledger.view(MARA, split)[0].text, /PRIVATE SUMMARY/);
  db.run("UPDATE context_items SET state = 'keep'");
  assert.match(ledger.view(MARA, split)[0].text, /PRIVATE OUTPUT/);
  const dir = tempDir('pc-exact-');
  t.after(() => dir.cleanup());
  writeFileSync(join(dir.dir, 'b'.repeat(64)), 'admitted exact blob');
  Object.assign(services, { files: { path: (id: string) => join(dir.dir, id) } });
  db.run("UPDATE run_items SET data = json_set(data, '$.outputProof', json(?)) WHERE id = 'ri_hidden'",
    [JSON.stringify(outputProof(['admitted exact blob'], ['b'.repeat(64)]))]);
  db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = ?", [id]);
  assert.equal(services.ledger!.original(MARA, THREAD, id)?.text, 'admitted exact blob');
  db.run("UPDATE runs SET conversation_id = NULL WHERE id = 'run_1'");
  assert.equal(ledger.original(MARA, split, id)?.text, 'admitted exact blob');
  db.run("UPDATE context_items SET state = 'keep'");
  assert.equal(ledger.view(MARA, split)[0].text, 'admitted exact blob');
  db.run("UPDATE run_items SET data = json_patch(data, ?) WHERE id = 'ri_hidden'",
    [JSON.stringify({ blobIds: ['b'.repeat(64), 'c'.repeat(64)] })]);
  assert.deepEqual(ledger.view(MARA, split), [], 'one missing part denies the preview');
});

test('a peer-native shell result stays out of restore and is withheld after an independent transfer', async () => {
  const { b, id } = await moved('shell');
  assert.deepEqual(items(b), []);
  const result = await restoreFetched(unbound(b.h.services, MARA, THREAD), { ids: [id] });
  assert.equal(result, restoreItems(unbound(b.h.services, MARA, THREAD), { ids: ['t99'] }).replaceAll('t99', id));
  assert.doesNotMatch(result, /x{30}|unverified historical title/);
  assert.equal(b.h.db.get('SELECT state FROM context_items WHERE agent_id = ? AND conversation_id = ? AND item_id = ?', [MARA, THREAD, id])?.state, 'hidden');
  assert.deepEqual(items(b), []);
  await fetchAway(b.h.services, MARA, THREAD, [id]);
  assert.deepEqual(b.h.services.ledger!.items(MARA, THREAD), [], 'an opaque hidden result has no public metadata');
});

test('PC metadata, arguments and marks require an intact original; fetch bootstrap gets scoped references only', async t => {
  const { net, b, id } = await moved('files.read');
  net.up = false;
  journal(b, 'run_1', 'ri_hidden');
  const { db, services } = b.h;
  const ledger = services.ledger!;
  const dir = tempDir('pc-metadata-');
  t.after(() => dir.cleanup());
  const path = join(dir.dir, 'example');
  const blob = 'd'.repeat(64);
  const whole = { outputBlob: blob, outputChars: 8, outputProof: { ...outputProof(['complete']), via: 'journal', refs: partSeal([blob]) } };
  const scope = { thread: THREAD, item: id, pc: 'dev_a' };
  Object.assign(services, { files: { path: (id: string) => join(dir.dir, id) } });
  const store = new LedgerStore(db, services.files);
  db.run("UPDATE context_items SET state = 'condensed', pinned_until = 100, condensed = 'old words', marked_by = 'stale'");
  db.run("UPDATE run_items SET name = 'files.read', data = json_set(data, '$.args', json(?)) WHERE kind = 'tool_call'", [JSON.stringify({ path })]);
  const set = (data: object) => db.run("UPDATE run_items SET name = 'files.read', data = ? WHERE id = 'ri_hidden'",
    [JSON.stringify({ callId: 'call_ri_hidden', ...data })]);
  const reads: string[] = [];
  const all = db.all.bind(db);
  db.all = ((sql: string, args?: unknown[]) => {
    if (/\$\.args|\$\.fileObservation|\$\.ok|c\.title, c\.condensed|ri\.seq, ri\.data FROM/.test(sql)) reads.push(sql);
    return all(sql, args as never);
  }) as typeof db.all;
  for (const data of [
    {}, { output: 4 }, { summary: 'preview' }, { output: 'preview', outputChars: 8 }, { output: 'preview', outputChars: '7' },
    { output: 'preview', outputBlob: 'invalid' }, { output: 'preview', blobIds: [blob, 'bad'] }, { output: 'preview', blobIds: null },
    { output: 'preview… [1 more chars]' }, { output: { content: [{ type: 'text', text: 'preview' }, {}] } },
    { output: 'preview', truncated: true }, { output: 'preview', outputBlob: blob },
    { output: 'preview… [1 more chars]', outputProof: outputProof(['preview… [1 more chars]']) },
    { output: 'α', outputProof: outputProof(['ab']) }, { output: 'preview', ...whole },
  ]) {
    set(data);
    reads.length = 0;
    assert.deepEqual(ledger.items(MARA, THREAD), []);
    assert.deepEqual(ledger.items(MARA, THREAD, { fields: 'versions' }), []);
    assert.deepEqual(ledger.noticeMarks!(MARA, THREAD), []);
    assert.deepEqual(ledger.pinnedIds!(MARA, THREAD, 0), []);
    assert.deepEqual(ledger.pendingStale!(MARA, THREAD), []);
    assert.equal(ledger.foldPending!(MARA, THREAD), false);
    assert.equal(ledger.needsRebuild(MARA, THREAD), undefined);
    assert.equal(ledger.original(MARA, THREAD, id), undefined);
    assert.deepEqual(ledger.view(MARA, THREAD), []);
    assert.equal(store.callItems(MARA, THREAD, 'files.read', ['%example%']).size, 0);
    assert.equal(store.pinnedTokens(MARA, THREAD, 1), 0);
    db.run("UPDATE context_items SET state = 'keep'");
    assert.deepEqual(ledger.fileCalls!(MARA, THREAD), []);
    db.run("UPDATE context_items SET state = 'condensed'");
    assert.deepEqual(reads, [], JSON.stringify(data));
    assert.deepEqual(visibleBlobs(services, MARA, scope), data.outputBlob === blob && 'outputProof' in data ? [blob] : []);
  }
  assert.deepEqual(visibleBlobs(services, MARA), [blob], 'the part can be fetched before it exists');
  assert.deepEqual(visibleBlobs(services, MARA, { ...scope, pc: 'dev_other' }), []);
  assert.deepEqual(visibleBlobs(services, MARA, { ...scope, item: 't99' }), []);
  set({ callId: 'unrelated', ...whole });
  assert.deepEqual(visibleBlobs(services, MARA), []);
  set(whole);
  writeFileSync(join(dir.dir, blob), 'complete');
  assert.deepEqual(ledger.noticeMarks!(MARA, THREAD), [{ itemId: id, state: 'condensed' }]);
  assert.deepEqual(ledger.pinnedIds!(MARA, THREAD, 0), [id]);
  assert.deepEqual(ledger.pendingStale!(MARA, THREAD), ['old words']);
  assert.ok(store.callItems(MARA, THREAD, 'files.read', ['%example%']).has(id));
  db.run("UPDATE context_items SET state = 'keep'");
  for (const data of [whole, { output: 'complete', outputProof: outputProof(['complete']) }, { outputProof: outputProof(['complete']), output: { content: [{ type: 'text', text: 'complete' }] }, blobIds: [] }]) {
    set(data);
    assert.equal(ledger.original(MARA, THREAD, id)?.text, 'complete');
    assert.deepEqual(ledger.fileCalls!(MARA, THREAD), [{ itemId: id, observation: { path, kind: 'read' } }]);
  }
});

test('no pending restore can override a newer hide or same-state edit, even for an intact local pair', async () => {
  const { b, id } = await moved();
  const { services, db } = b.h;
  journal(b, 'run_1', 'ri_hidden');
  db.run("UPDATE context_items SET state = 'keep'");
  const restore = () => restoreFetched(unbound(services, MARA, THREAD), { ids: [id], keep: true });
  for (const reason of ['hide', 'newer hide']) {
    const pending = restore();
    if (reason === 'hide') assert.equal(services.ledger!.mark(MARA, THREAD, [{ itemId: id, by: 'fold', state: 'hidden', reason }]), 1);
    else db.run("UPDATE context_items SET mark_reason = ? WHERE item_id = ?", [reason, id]); // same state, new revision
    const text = await pending;
    assert.match(text, /^Nothing restored/);
    assert.doesNotMatch(text, /x{30}/);
    assert.equal(db.get('SELECT state FROM context_items WHERE item_id = ?', [id])?.state, 'hidden');
    assert.equal(db.get('SELECT pinned_until FROM context_items WHERE item_id = ?', [id])?.pinned_until, null);
  }
  assert.match(services.ledger!.original(MARA, THREAD, id)!.text, /x+/);
  assert.match(await restore(), /^Nothing restored/);
  assert.equal(db.get('SELECT pinned_until FROM context_items WHERE item_id = ?', [id])?.pinned_until, null);
});
