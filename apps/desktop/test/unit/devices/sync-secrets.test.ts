// Secrets between the CEO's devices through the sync (devices/sync/kinds/secrets.ts): two vaults with the fake keychain on the rig's fake mesh that passes JSON. A value arrives under the same id and
// works there; it is never in a log, in the kv store, the change list or a call's method; a member's device gets none and
// none is taken from it; when both devices held an id before they ever synced, the older device's entry wins and the
// other keeps its own, when it differs, under a new id. Only that last one is a swapped key to the accounts of the PC it arrives on
// (3.1.44): what another PC changed there comes with the account's own row.
// Owns: these assertions. Never: a real channel or keychain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { link, Net, settle } from './sync-net.ts';
import { all, withVault } from './sync-vault.ts';

const KEY = 'sk-live-9f8e7d6c5b4a';
const PASSWORD = 'Tr0ub4dor&3-horse';
const LENA = 'per_lena000001';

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
  const forged = [{ k: 'secrets', id: 'sec_forged', l: 1_000_000, by: e.id, at: e.h.clock.now(), s: { group: false, label: 'Forged', kind: 'api_key', description: '', tags: [], value: 'x' } }];
  await a.sync.receive(forged, 'dev_e');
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

test('a key the app holds for one agent reaches the other device too; two made before the first sync become one, without a copy', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  const own = (pc: typeof a, agent: string, value = 'not needed') => pc.vault.ownKey('gotcha', agent, () => ({ label: 'GOTCHA key', description: 'Made by the app.', value }));
  await own(a, 'ag_mira', 'ga-made-by-a');
  await own(b, 'ag_mira', 'ga-made-by-b');
  for (const pc of [a, b]) pc.restart();
  link(a, b);
  for (let i = 0; i < 5; i++) await settle();
  await own(a, 'ag_ben', 'ga-made-later');
  for (let i = 0; i < 3; i++) await settle();
  for (const pc of [a, b]) {
    assert.deepEqual(pc.vault.list().map((info) => [info.id, info.kind]).sort(), [['gotcha-ag_ben', 'app-key'], ['gotcha-ag_mira', 'app-key']], pc.id);
    assert.deepEqual([(await own(pc, 'ag_mira')).value, (await own(pc, 'ag_ben')).value], ['ga-made-by-a', 'ga-made-later'], pc.id);
    await assert.rejects(pc.vault.use('gotcha-ag_ben', 'ag_ben'), { code: 'forbidden' }, `${pc.id}: its handle opens nothing there either`);
    assert.ok(!all(pc, net).includes('ga-made'), `${pc.id}: no value in the logs or the change list`);
  }
});

/** The ids whose value `pc`'s accounts hear of as swapped from now on. */
function swaps(pc: ReturnType<typeof withVault>): string[] {
  const heard: string[] = [];
  pc.vault.observe((id, swapped) => { if (swapped) heard.push(id); });
  return heard;
}

test('a value that arrives is no swapped key on this PC, so its accounts keep what the person approved there; taking the place of its own other value is one', async () => {
  const net = new Net();
  const a = withVault(net, 'dev_a');
  const b = withVault(net, 'dev_b');
  for (const pc of [a, b]) await pc.vault.save({ id: 'sec_shared', label: 'Shared key', kind: 'api_key', value: `value-of-${pc.id}` });
  for (const pc of [a, b]) pc.restart();
  const [onA, onB] = [swaps(a), swaps(b)];
  link(a, b);
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(await b.vault.use('sec_shared', 'ag_test'), 'value-of-dev_a');
  assert.ok(onB.includes('sec_shared'), 'B\'s own key gave way to another one');
  assert.equal(onA.includes('sec_shared'), false);
  onA.length = 0;
  onB.length = 0;

  const key = await a.vault.save({ label: 'OpenAI key', kind: 'api_key', value: KEY });
  const login = await a.vault.saveGroup({ label: 'Shop', kind: 'login', fields: [{ field: 'username', kind: 'text', value: 'lena@example.com' }, { field: 'api_key', kind: 'api_key', value: KEY }] });
  const field = login.fields.find((one) => one.field === 'api_key')!;
  for (let i = 0; i < 3; i++) await settle();
  await a.vault.save({ id: key.id, label: 'OpenAI key', kind: 'api_key', value: `${KEY}-2` });
  await a.vault.saveGroup({ id: login.group.id, fields: [{ id: field.id, field: 'api_key', kind: 'api_key', value: `${KEY}-3` }] });
  for (let i = 0; i < 3; i++) await settle();
  assert.deepEqual([await b.vault.use(key.id, 'ag_test'), await b.vault.use(field.id, 'ag_test')], [`${KEY}-2`, `${KEY}-3`], 'both arrived');
  assert.deepEqual(onB, []);
  assert.ok(onA.includes(key.id) && onA.includes(field.id), 'the PC it was changed on hears it');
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
  const notices = b.logs.filter((line) => JSON.stringify(line).includes('not applied'));
  assert.equal(notices.length, 1, 'one notice');
  assert.ok(JSON.stringify(notices).includes(odd.id), 'it names the entry');
  assert.ok(!all(b, net).includes(KEY) && !all(a, net).includes(KEY), 'and no value');

  refused.mode = 'off'; // the entry was corrected on A: a new version
  await a.vault.save({ id: odd.id, label: 'Odd key', kind: 'api_key', value: 'corrected-value' });
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(await b.vault.use(odd.id, 'ag_test'), 'corrected-value', 'the changed entry is tried again and arrives');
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
});
