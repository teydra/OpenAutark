// Wake keys in agents' output (feedback 2CA54E0D, 28.11.2026): devices.list answered `caps.wakeKey` in clear text. The
// real tool path – Registry.call → devices.list → finalizeOutput → run journal – carries no wake helper key of any PC,
// only that a PC can be woken. The private half (wake.json) is masked by the vault since 0.3.23
// (test/unit/tools/runtime-token-masking.test.ts); it is also learnt from the runtime's database before that file exists.
// Owns: these assertions only. Never: a real key, network or runtime – synthetic values; a failing assertion names the
// case, never the value.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { devicesList } from '../../../src/runtime/devices/list-tool.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { readWakePrivateKey } from '../../../src/runtime/devices/wake.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

/** The shape of a wake helper's public key (43 base64url characters), unmistakably made up. */
const synthetic = (n: number) => `wk_TEST_${String(n).padStart(35, '0')}`;
const KEYS = [synthetic(1), synthetic(2)];

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};

test('devices.list: tool result, structured answer and run journal carry no wake key – only that a PC can be woken', async () => {
  const h = setup();
  const pc = (id: string, name: string, caps: object, self = false) => ({ id, name, kind: 'pc', role: 'home', fingerprint: id, addresses: [], caps, status: 'online', ...(self ? { self: true } : {}) });
  const devices = [pc('dev_self_w', 'Server', { os: 'win32', wakeKey: KEYS[0] }, true), pc('dev_notebook_w', 'Notebook', { os: 'win32', wakeKey: KEYS[1] }), pc('dev_old_w', 'Old PC', { os: 'win32' })];
  const services = h.services as RuntimeServices;
  services.secrets = new SecretVault({ db: h.db, host, clock: h.clock });
  services.devices = { self: () => devices[0], list: () => devices, online: () => true, call: async () => ({ ok: true, at: 1 }) } as unknown as RuntimeServices['devices'];
  services.dispatcher = { activity: () => [] } as unknown as RuntimeServices['dispatcher'];
  const journal: unknown[] = [];
  services.runs = { item: (_runId: string, item: unknown) => { journal.push(item); return { id: `ri_${journal.length}` }; }, updateItem: () => undefined } as unknown as RuntimeServices['runs'];
  const registry = new Registry({ services: () => services });
  registry.register(devicesList());
  const base: Omit<ToolContext, 'services'> = { agent: h.org.require('ag_tom'), runId: 'run_1', conversationId: h.chat.id, mode: 'general', signal: new AbortController().signal, status: () => {} };

  const out = await registry.call('devices.list', {}, base, 'c1');
  assert.notEqual(out.isError, true);
  assert.ok(journal.length >= 1, 'the call is journaled');
  for (const [where, text] of [['tool result', JSON.stringify(out.content)], ['structured answer', JSON.stringify(out.structured ?? null)], ['run journal', JSON.stringify(journal)]]) {
    for (const [index, key] of KEYS.entries()) assert.ok(!text.includes(key), `${where}: wake key #${index} is in the text`);
  }
  const listed = (JSON.parse(out.content!.map((part) => (part.type === 'text' ? part.text : '')).join('')) as { devices: Array<{ name: string; caps: Record<string, unknown> }> }).devices;
  assert.deepEqual(listed.map((device) => [device.name, device.caps]), [['Server', { os: 'win32', wakeable: true }], ['Notebook', { os: 'win32', wakeable: true }], ['Old PC', { os: 'win32' }]]);
  assert.equal(devices[0]!.caps && (devices[0]!.caps as { wakeKey?: string }).wakeKey, KEYS[0], 'the record itself keeps its key (the app wakes PCs with it)');
});

test('the private wake half is masked when it stands only in the database (no wake.json yet)', () => {
  const h = setup();
  const own = mkdtempSync(path.join(tmpdir(), 'wake-db-'));
  try {
    const privateHalf = 'wk_TEST_database_only_private_key_not_a_real_key';
    new KvRepo(h.db).set('device', 'wake', { pub: KEYS[0], pkcs8: privateHalf }, h.clock.now());
    const vault = new SecretVault({ db: h.db, host, clock: h.clock });
    vault.maskRuntimeValues({ dataDir: own, readWakePrivateKey: () => readWakePrivateKey(h.db) });
    assert.equal(vault.redact(`row: ${privateHalf}`), 'row: ‹secret:wake-key›');
  } finally { rmSync(own, { recursive: true, force: true }); }
});

test('a private wake key created just after vault startup is masked before the refresh interval', () => {
  const h = setup();
  const own = mkdtempSync(path.join(tmpdir(), 'wake-db-first-'));
  try {
    const vault = new SecretVault({ db: h.db, host, clock: h.clock });
    vault.maskRuntimeValues({ dataDir: own, readWakePrivateKey: () => readWakePrivateKey(h.db) });
    const invented = 'wk_TEST_first_start_private_key_not_a_real_key';
    new KvRepo(h.db).set('device', 'wake', { pub: KEYS[0], pkcs8: invented }, h.clock.now());
    assert.equal(vault.redact(invented), '‹secret:wake-key›');
  } finally { rmSync(own, { recursive: true, force: true }); }
});
