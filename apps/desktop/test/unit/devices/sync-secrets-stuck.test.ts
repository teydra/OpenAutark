// A secret that cannot sync (devices/sync/stuck.ts): what can never succeed is not asked for again and again, STATUS.md says
// so, the other secrets go on, and it syncs once its cause changed – its value entered again, or the keychain back. A fault
// that may pass keeps its retries, ever more rarely. No error's text reaches a log, the kv store or the change list.
// Owns: these assertions. Never: a real channel, keychain or secret.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { PACE } from '../../../src/shared/flow/again.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { stuckCounts, syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { leftAgainIn, POSITION_NS } from '../../../src/runtime/devices/sync/pull.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { link, Net, settle } from './sync-net.ts';
import { all, keychain, withVault, type VaultPc } from './sync-vault.ts';

const QUOTED = 'made-up-value-in-an-error-text';

const rounds = async (n = 5) => { for (let i = 0; i < n; i++) await settle(); };
const retry = (pc: VaultPc, from: string) => new KvRepo(pc.h.db).get<{ retry: Array<[string, string]> }>(POSITION_NS, from)?.retry;
const status = (pc: VaultPc) => statusLines({ sync: syncHealth(pc.h.services), syncStuck: stuckCounts(pc.h.db), problems: [] }).find((line) => line.part === 'Sync')!;
const said = (pc: VaultPc, id: string) => pc.logs.filter((line) => JSON.stringify(line).includes('"sync') && JSON.stringify(line).includes(id)).length;

function pair() {
  const net = new Net();
  const keysA = keychain(QUOTED);
  const keysB = keychain(QUOTED);
  const a = withVault(net, 'dev_a', keysA.host);
  const b = withVault(net, 'dev_b', keysB.host);
  const quiet = () => { for (const pc of [a, b]) assert.ok(!all(pc, net).includes(QUOTED), `${pc.id}: no error text gets out`); };
  return { net, a, b, keysA, keysB, quiet };
}

test('a secret its own PC cannot decrypt is not asked for again, the others sync, and it arrives once its value is entered again', async () => {
  const { a, b, keysA, quiet } = pair();
  for (const pc of [a, b]) pc.restart();
  const lost = await a.vault.save({ label: 'Lost key', kind: 'api_key', value: 'lost-value' });
  await settle();
  keysA.replaced();
  const fine = await a.vault.save({ label: 'Fine key', kind: 'api_key', value: 'fine-value' });
  link(a, b);
  await rounds();
  assert.equal(await b.vault.use(fine.id, 'ag_test'), 'fine-value');
  assert.deepEqual(retry(b, 'dev_a'), [], 'B does not ask for it again');
  for (let i = 0; i < 3; i++) { await a.sync.catchUp('dev_b'); await rounds(2); }
  assert.deepEqual(retry(b, 'dev_a'), []);
  assert.equal(said(a, lost.id), 1, 'one log line, not one per link-up');
  assert.equal(status(a).word, 'needs you');
  assert.match(status(a).reason, /1 entry cannot be read on this PC.*enter its value again in Settings › Secrets/);
  assert.equal(status(b).word, 'ok', 'nothing to do on B');

  await a.vault.save({ id: lost.id, label: 'Lost key', kind: 'api_key', value: 'entered-again' });
  await rounds();
  assert.equal(await b.vault.use(lost.id, 'ag_test'), 'entered-again');
  assert.equal(status(a).word, 'ok');
  quiet();
});

test('a secret that reads again (the keychain is back) is sent at the next link-up, with the version it had', async () => {
  const { a, b, keysA, quiet } = pair();
  for (const pc of [a, b]) pc.restart();
  const back = await a.vault.save({ label: 'Back key', kind: 'api_key', value: 'back-value' });
  await settle();
  const version = a.sync.core.feed.get('secrets', back.id)!.l;
  keysA.replaced();
  link(a, b);
  await rounds();
  assert.equal(b.vault.list().length, 0);
  keysA.keys.add(1);
  await a.sync.catchUp('dev_b');
  await rounds();
  assert.equal(await b.vault.use(back.id, 'ag_test'), 'back-value');
  assert.equal(b.sync.core.feed.get('secrets', back.id)!.l, version);
  assert.equal(status(a).word, 'ok');
  quiet();
});

test('using a secret that reads again sends it at once', async () => {
  const { a, b, keysA } = pair();
  for (const pc of [a, b]) pc.restart();
  const back = await a.vault.save({ label: 'Back key', kind: 'api_key', value: 'back-value' });
  await settle();
  keysA.replaced();
  await assert.rejects(a.vault.use(back.id, 'ag_test'), /cannot be read on this PC/);
  link(a, b);
  await rounds();
  keysA.keys.add(1);
  await a.vault.use(back.id, 'ag_test');
  await rounds();
  assert.equal(await b.vault.use(back.id, 'ag_test'), 'back-value');
});

test('an unreadable secret does not keep the others from their first line', async () => {
  const { a, b, keysA, quiet } = pair();
  await a.vault.save({ label: 'A lost key', kind: 'api_key', value: 'lost-value' });
  keysA.replaced();
  const fine = await a.vault.save({ label: 'Fine key', kind: 'api_key', value: 'fine-value' });
  for (const pc of [a, b]) pc.restart(); // the first start with the sync
  link(a, b);
  await rounds();
  assert.equal(await b.vault.use(fine.id, 'ag_test'), 'fine-value');
  quiet();
});

test('a newer value replaces a copy the receiving PC cannot read', async () => {
  const { a, b, keysB, quiet } = pair();
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  const key = await a.vault.save({ label: 'Shared key', kind: 'api_key', value: 'first-value' });
  await rounds();
  assert.equal(await b.vault.use(key.id, 'ag_test'), 'first-value');
  keysB.replaced();
  await a.vault.save({ id: key.id, label: 'Shared key', kind: 'api_key', value: 'second-value' });
  await rounds();
  assert.equal(await b.vault.use(key.id, 'ag_test'), 'second-value');
  assert.deepEqual(retry(b, 'dev_a'), []);
  quiet();
});

test('joining: an own copy that cannot be read, or could not when the sync started, is kept beside the other one', async () => {
  for (const readable of [false, true]) {
    const { a, b, keysB, quiet } = pair();
    await a.vault.save({ id: 'sec_shared', label: 'Shared key', kind: 'api_key', value: 'value-of-a' });
    await b.vault.save({ id: 'sec_shared', label: 'Shared key', kind: 'api_key', value: 'value-of-b' });
    if (readable) keysB.locked = true; else keysB.replaced();
    for (const pc of [a, b]) pc.restart();
    await settle();
    assert.equal(b.sync.core.feed.get('secrets', 'sec_shared'), undefined, 'it could not be read when the sync started');
    link(a, b);
    await rounds();
    keysB.locked = false;
    await b.sync.core.pull('dev_a');
    await rounds();
    assert.equal(await b.vault.use('sec_shared', 'ag_test'), 'value-of-a');
    const kept = b.vault.list().filter((info) => info.id !== 'sec_shared');
    assert.equal(kept.length, 1);
    if (!readable) { assert.equal(kept[0].unreadable, true); keysB.keys.add(1); } // stored as it was: it opens once the old key is back
    assert.equal(await b.vault.use(kept[0].id, 'ag_test'), 'value-of-b');
    quiet();
  }
});

test('a keychain that is locked for a while is a fault that passes: kept, counted as before, and sent once it opens', async () => {
  const { a, b, keysA, quiet } = pair();
  for (const pc of [a, b]) pc.restart();
  const key = await a.vault.save({ label: 'Locked key', kind: 'api_key', value: 'locked-value' });
  await settle();
  keysA.locked = true;
  link(a, b);
  await rounds();
  assert.deepEqual(retry(b, 'dev_a'), [['secrets', key.id]]);
  assert.deepEqual(stuckCounts(a.h.db), { unreadable: 0, refused: 0 });
  keysA.locked = false;
  await b.sync.core.pull('dev_a');
  await rounds();
  assert.equal(await b.vault.use(key.id, 'ag_test'), 'locked-value');
  assert.deepEqual(retry(b, 'dev_a'), []);
  quiet();
});

test('a secret this PC refuses shows in its status until a corrected one arrives', async () => {
  const { a, b, quiet } = pair();
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  await settle();
  const save = b.vault.save.bind(b.vault);
  let refusing = true;
  b.vault.save = async (input) => { if (refusing) throw new WorkforceError('bad_request', QUOTED); return save(input); };
  const odd = await a.vault.save({ label: 'Odd key', kind: 'api_key', value: 'odd-value' });
  await rounds();
  assert.equal(status(b).word, 'needs you');
  assert.match(status(b).reason, /1 entry from another device was refused here/);
  refusing = false;
  await a.vault.save({ id: odd.id, label: 'Odd key', kind: 'api_key', value: 'good-value' });
  await rounds();
  assert.equal(await b.vault.use(odd.id, 'ag_test'), 'good-value');
  assert.equal(status(b).word, 'ok');
  quiet();
});

test('two keychains with a fresh nonce per save come to rest: one save goes over once and is not passed back and forth', async () => {
  const { net, a, b } = pair();
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  await settle();
  const key = await a.vault.save({ label: 'Calm key', kind: 'api_key', value: 'calm-value' });
  await rounds();
  const carried = () => net.calls.filter((call) => call.method === 'rows' && JSON.stringify(call.params).includes(key.id)).length;
  const before = carried();
  await rounds(8);
  assert.equal(carried(), before, 'nothing more after it arrived');
  const [lineA, lineB] = [a, b].map((pc) => pc.sync.core.feed.get('secrets', key.id)!);
  assert.deepEqual([lineA.l, lineA.by], [lineB.l, lineB.by], 'both hold the same version');
});

test('left-over secrets go again quickly a few times, then ever more rarely; other left-overs keep the link pace', () => {
  const middle = () => 0.5;
  const waits = (rarely: boolean) => [1, 5, 6, 7, 20].map((tries) => leftAgainIn(tries, rarely, middle));
  const [first, fifth, sixth, seventh, late] = waits(true);
  assert.ok(first <= 2_000 && fifth <= 30_000, `${first}, ${fifth}`);
  assert.ok(sixth >= 50_000 && seventh > sixth, `${sixth}, ${seventh}`);
  assert.equal(late, leftAgainIn(40, true, middle));
  assert.ok(late >= 25 * 60_000, String(late));
  assert.ok(waits(false).every((wait) => wait <= 36_000));
  assert.ok(PACE.work && PACE.link);
});
