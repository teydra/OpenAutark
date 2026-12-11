// Secrets between the CEO's devices as units of the version-vector sync (devices/sync/kinds/secrets.ts; identity-sync
// P6b): two vaults with the fake keychain on the rig's fake mesh that passes JSON. A value arrives under the same id and
// works there; it is never in a log, in the kv store, the unit index or a call's answer; a member's device gets none and
// none is taken from it; when both devices held an id before they ever synced, the older device's entry wins and the
// other keeps its own, when it differs, under a new id. A link-up cut after its first page resends from the vector.
// Owns: these assertions. Never: a real channel or keychain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { fakeHost } from './fakes.ts';
import { refusedBy } from '../../../src/runtime/devices/sync/refusals.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const KEY = 'sk-live-9f8e7d6c5b4a';
const PASSWORD = 'Tr0ub4dor&3-horse';
const LENA = 'per_lena000001';

/** A device with a real vault on the fake keychain, its log kept; its sync takes the vault in at its next start (`pc.restart()`). */
function withVault(net: Net, id: string): Pc & { vault: SecretVault; logs: unknown[] } {
  const pc = makePc(net, id);
  const logs: unknown[] = [];
  const log = { debug: (...args: unknown[]) => logs.push(args), info: (...args: unknown[]) => logs.push(args), warn: (...args: unknown[]) => logs.push(args), error: (...args: unknown[]) => logs.push(args) };
  const vault = new SecretVault({ db: pc.h.db, host: fakeHost(), clock: pc.h.clock, log });
  Object.assign(pc.h.services, { secrets: vault, host: fakeHost(), log });
  return Object.assign(pc, { vault, logs });
}

const all = (pc: Pc & { logs: unknown[] }, net: Net) => JSON.stringify(pc.logs) + JSON.stringify(pc.h.db.all('SELECT * FROM kv')) + JSON.stringify(pc.h.db.all('SELECT * FROM sync_units')) + JSON.stringify(net.calls.map((call) => call.method));

test('a secret reaches the CEO\'s other device under the same id and works there – its value is never logged or stored in the clear', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  const e = withVault(net, 'dev_e');
  for (const pc of [a, b, e]) pc.restart();
  link(a, b);
  link(a, e, LENA);
  await settle();

  const key = await a.vault.save({ label: 'OpenAI key', kind: 'api_key', value: KEY });
  const login = await a.vault.saveGroup({ label: 'Shop', kind: 'login', fields: [{ field: 'username', kind: 'text', value: 'lena@example.com' }, { field: 'password', kind: 'password', value: PASSWORD }] });
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(await b.vault.use(key.id, 'ag_test'), KEY);
  const password = login.fields.find((field) => field.field === 'password')!;
  assert.equal(await b.vault.use(password.id, 'ag_test'), PASSWORD);
  assert.deepEqual(b.vault.groups().map((group) => group.id), [login.group.id]);
  assert.equal(b.vault.redact(`token ${KEY}`), `token secret://${key.id}`, 'its redactor learned the value');
  assert.equal(e.vault.list().length, 0, 'a member\'s device gets no secret');
  const forged = { units: [{ k: 'secrets', id: 'sec_forged', v: `${e.device.user}.${e.device.n}.99`, at: e.h.clock.now(), s: { group: false, label: 'Forged', kind: 'api_key', description: '', tags: [], value: 'x' } }] };
  await a.handlers.get('sync.units')!(forged, 'dev_e');
  assert.equal(a.vault.list().some((info) => info.id === 'sec_forged'), false, 'and none is taken from it');

  a.vault.remove(key.id);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(b.vault.list().some((info) => info.id === key.id), false, 'a removal travels');
  for (const pc of [a, b]) {
    const text = all(pc, net) + JSON.stringify(net.calls.filter((call) => call.from === pc.id).map((call) => call.method));
    assert.ok(!all(pc, net).includes(KEY) && !all(pc, net).includes(PASSWORD), `${pc.id}: no value in logs, kv, the unit index or answers`);
    assert.ok(text.length > 0);
    const stored = JSON.stringify(pc.h.db.all('SELECT id, label, hint, description, tags FROM secrets'));
    assert.ok(!stored.includes(PASSWORD), `${pc.id}: only the cipher holds it`);
  }
});

test('both devices held an id before they ever synced: the older device\'s value wins, the other keeps its own beside it', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  await a.vault.save({ id: 'sec_shared', label: 'Shared key', kind: 'api_key', value: 'value-of-a' });
  await b.vault.save({ id: 'sec_shared', label: 'Shared key', kind: 'api_key', value: 'value-of-b' });
  for (const pc of [a, b]) await pc.vault.save({ id: 'sec_same', label: 'Same key', kind: 'api_key', value: 'one value' });
  for (const pc of [a, b]) pc.restart(); // the first start with the sync: entries from before it are stamped at 0
  link(a, b); // B joined A
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(await a.vault.use('sec_shared', 'ag_test'), 'value-of-a');
  assert.equal(await b.vault.use('sec_shared', 'ag_test'), 'value-of-a');
  for (const pc of [a, b]) {
    assert.deepEqual(pc.vault.list().map((info) => info.id).sort(), ['sec_same', 'sec_shared', 'sec_shared-key'], `${pc.id}: one copy, none for the same value`);
    assert.equal(await pc.vault.use('sec_shared-key', 'ag_test'), 'value-of-b', `${pc.id}: B's own value stays and travels`);
  }
  for (const pc of [a, b]) assert.ok(!JSON.stringify(pc.logs).includes('value-of-b'), `${pc.id}: no value in the logs`);
});

/** B's vault refuses (or fails on) the entry named `label` as long as `mode` is set; `tries` counts how often it was asked to store it. */
function refusing(b: ReturnType<typeof withVault>, label: string) {
  const state = { mode: 'refuse' as 'refuse' | 'fail' | 'off', tries: 0 };
  const save = b.vault.save.bind(b.vault);
  b.vault.save = async (input) => {
    if (input.label === label && state.mode !== 'off') {
      state.tries++;
      throw state.mode === 'refuse' ? new WorkforceError('bad_request', `a value ${KEY} that must not reach a log`) : new Error(`keychain busy ${KEY}`);
    }
    return save(input);
  };
  return state;
}

test('an entry the other device refuses for good is not sent again and again – the others keep syncing, a corrected entry arrives', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  await settle();
  const refused = refusing(b, 'Odd key');
  const odd = await a.vault.save({ label: 'Odd key', kind: 'api_key', value: KEY });
  const fine = await a.vault.save({ label: 'Fine key', kind: 'api_key', value: 'fine-value' });
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(await b.vault.use(fine.id, 'ag_test'), 'fine-value', 'the other entry synced');
  assert.equal(b.vault.list().some((info) => info.id === odd.id), false);
  const first = refused.tries;
  for (let round = 0; round < 3; round++) { assert.ok(await a.sync.catchUp('dev_b')); for (let i = 0; i < 6; i++) await settle(); } // three more link-ups, with their retries
  assert.equal(refused.tries, first, 'the refused version is not tried again');
  assert.equal(first, 1, 'it was tried once');
  const notices = b.logs.filter((line) => JSON.stringify(line).includes('refused here'));
  assert.equal(notices.length, 1, 'one notice');
  assert.ok(JSON.stringify(notices).includes('Odd key') && JSON.stringify(notices).includes(odd.id), 'it names the entry');
  assert.ok(!all(b, net).includes(KEY) && !all(a, net).includes(KEY), 'and no value');
  const where = refusedBy(a.h.services, 'secrets'); // the sender's person is told which entry was not copied, and where (Settings › Secrets)
  assert.deepEqual(where.map((item) => item.id), [odd.id], 'the sender knows the refused entry');
  assert.equal(where[0].devices.length, 1, 'and the one PC that refused it');
  assert.deepEqual(refusedBy(b.h.services, 'secrets'), [], 'the refusing PC has nothing to show: it never held the entry');
  assert.ok(!all(a, net).includes(KEY) && !JSON.stringify(a.h.db.all("SELECT * FROM kv WHERE ns = 'sync.refused'")).includes('Odd key'), 'the notice keeps no value and no name');

  refused.mode = 'off'; // the entry was corrected on A: a new version
  await a.vault.save({ id: odd.id, label: 'Odd key', kind: 'api_key', value: 'corrected-value' });
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(await b.vault.use(odd.id, 'ag_test'), 'corrected-value', 'the changed entry is tried again and arrives');
  assert.deepEqual(refusedBy(a.h.services, 'secrets'), [], 'and its notice is gone with the correction');
});

test('a fault that may pass (the keychain failed) keeps its retries', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  await settle();
  const failing = refusing(b, 'Busy key');
  failing.mode = 'fail';
  const busy = await a.vault.save({ label: 'Busy key', kind: 'api_key', value: 'busy-value' });
  for (let i = 0; i < 8; i++) await settle();
  assert.ok(failing.tries > 1, `tried again (${failing.tries})`);
  failing.mode = 'off';
  assert.ok(await a.sync.catchUp('dev_b'));
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(await b.vault.use(busy.id, 'ag_test'), 'busy-value', 'it arrives once the fault is gone');
  assert.deepEqual(refusedBy(a.h.services, 'secrets'), [], 'a fault that may pass is never shown as a refusal');
});

test('a link-up cut after its first page of secrets sends no further page; the next one resends from the vector', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  for (let i = 0; i < 450; i++) await a.vault.save({ label: `Key ${i}`, kind: 'api_key', value: `value-${i}` }); // two pages
  for (const pc of [a, b]) pc.restart();
  const receive = b.handlers.get('sync.units')!;
  let pages = 0;
  b.handlers.set('sync.units', async (params, from) => {
    const answer = await receive(params, from);
    if ((params as { units?: Array<{ k: string }> }).units?.some((unit) => unit.k === 'secrets') && ++pages === 1) net.up = false; // the link goes after the first page
    return answer;
  });
  link(a, b);
  for (let i = 0; i < 5; i++) await settle();
  const first = b.vault.list().length;
  assert.ok(first > 0 && first < 450, `part arrived (${first})`);
  assert.equal(pages, 1, 'no page after it, so none dialed');
  b.handlers.set('sync.units', receive);
  net.up = true;
  assert.ok(await a.sync.catchUp('dev_b'), 'the next link-up');
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(b.vault.list().length, 450);
});
