// task_8jj4eycy (Konrad 30.11.2026): the device key, this PC's web-push key, the held web-push keys and the shared browser states
// that Linux sealed with Chromium's fixed key ('v10', no keyring: ≤ 0.3.21 or --password-store=basic) are sealed anew with the
// keyring ('v11') at the next start that has one. Same rule as the vault's (secrets.test.ts, task_e0x770nd): the old bytes are
// replaced only when the new ones are not v10 and read back to the same value; an unreadable blob is kept; nothing is deleted.
// Owns: these assertions only, with a fake safeStorage. Never: a real keyring, network or Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { heldKeys, keepKeys, ownKey } from '../../../src/runtime/devices/sync/held-push.ts';
import { VapidKeys } from '../../../src/runtime/pwa/vapid.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { rewrapFixedKeyBlobs } from '../../../src/runtime/secrets/rewrap.ts';
import { fixedKeyCipher } from '../../../src/runtime/secrets/service.ts';
import { ManualClock, fakeHost, memoryDb } from '../devices/fakes.ts';

/** A fake safeStorage: `tag` is the key it seals with ('v10' fixed key, 'v11' keyring); both tags open, as Chromium's do. */
function safeStorage(tag: 'v10' | 'v11') {
  const calls = { encrypt: 0, decrypt: 0 };
  const host = Object.assign(fakeHost(), {
    calls,
    encrypt: async (plain: string) => { calls.encrypt++; return Uint8Array.from([...Buffer.from(tag), ...Buffer.from(plain, 'utf8').map((byte) => byte ^ 0x5a)]); },
    decrypt: async (cipher: Uint8Array) => {
      calls.decrypt++;
      const prefix = Buffer.from(cipher.subarray(0, 3)).toString();
      if (prefix !== 'v10' && prefix !== 'v11') throw new Error('unknown key');
      return Buffer.from(Uint8Array.from(cipher.subarray(3), (byte) => byte ^ 0x5a)).toString('utf8');
    },
  });
  return host;
}
const prefix = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 3)).toString();
const prefixOf64 = (base64: string) => prefix(Buffer.from(base64, 'base64'));

function recordingLog() {
  const lines: Array<{ level: string; message: string; fields?: Record<string, unknown> }> = [];
  const at = (level: string) => (message: string, fields?: Record<string, unknown>) => { lines.push({ level, message, fields }); };
  return { lines, log: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } };
}

async function withDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rewrap-'));
  try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('device key: sealed anew with the keyring once, the identity stays the same, without a keyring nothing changes', async () => {
  await withDir(async (dir) => {
    const db = memoryDb();
    const clock = new ManualClock();
    const kv = new KvRepo(db);
    const identity = await DeviceIdentity.load({ db, host: safeStorage('v10'), clock }); // ≤ 0.3.21 without a keyring
    const before = kv.get<{ privateCipher: string; deviceId: string; publicKey: string; keyHost: string }>('device', 'identity')!;
    assert.equal(prefixOf64(before.privateCipher), 'v10');

    const stillNone = safeStorage('v10');
    await rewrapFixedKeyBlobs({ db, host: stillNone, clock, dataDir: dir });
    assert.deepEqual(kv.get('device', 'identity'), before, 'no keyring key: the old bytes stay as they are');

    const keyring = safeStorage('v11');
    const { lines, log } = recordingLog();
    await rewrapFixedKeyBlobs({ db, host: keyring, clock, dataDir: dir, log });
    const after = kv.get<typeof before>('device', 'identity')!;
    assert.equal(prefixOf64(after.privateCipher), 'v11');
    assert.deepEqual({ ...after, privateCipher: '' }, { ...before, privateCipher: '' }, 'device id, public key and key host are kept');
    assert.equal(await keyring.decrypt(Buffer.from(after.privateCipher, 'base64')), await keyring.decrypt(Buffer.from(before.privateCipher, 'base64')), 'the same key');
    assert.equal((await DeviceIdentity.load({ db, host: keyring, clock })).fingerprint, identity.fingerprint);
    assert.deepEqual(lines, [{ level: 'info', message: 'device key re-encrypted with the system keyring', fields: { count: 1 } }]);

    const encrypted = keyring.calls.encrypt;
    await rewrapFixedKeyBlobs({ db, host: keyring, clock, dataDir: dir });
    assert.equal(keyring.calls.encrypt, encrypted, 'the next start has nothing left to do');
  });
});

test('web-push key: sealed anew with the keyring, the same key pair, an unreadable one is kept', async () => {
  await withDir(async (dir) => {
    const db = memoryDb();
    const clock = new ManualClock();
    const kv = new KvRepo(db);
    const old = safeStorage('v10');
    const keys = await VapidKeys.load({ db, host: old, clock });
    const before = (await ownKey({ db, host: old }))!;
    assert.equal(prefixOf64(kv.get<{ privateCipher: string }>('pwa', 'vapid')!.privateCipher), 'v10');

    const keyring = safeStorage('v11');
    const { lines, log } = recordingLog();
    await rewrapFixedKeyBlobs({ db, host: keyring, clock, dataDir: dir, log });
    const stored = kv.get<{ publicKey: string; privateCipher: string }>('pwa', 'vapid')!;
    assert.equal(prefixOf64(stored.privateCipher), 'v11');
    assert.equal(stored.publicKey, keys.publicKey);
    assert.deepEqual(await ownKey({ db, host: keyring }), before, 'the same key pair');
    assert.equal((await VapidKeys.load({ db, host: keyring, clock })).publicKey, keys.publicKey);
    assert.deepEqual(lines, [{ level: 'info', message: 'web-push key re-encrypted with the system keyring', fields: { count: 1 } }]);

    const other = memoryDb(); // a key this keychain cannot open
    new KvRepo(other).set('pwa', 'vapid', { publicKey: 'pub', privateCipher: Buffer.from('v10xxxx').toString('base64') }, 1);
    const broken = recordingLog();
    await rewrapFixedKeyBlobs({ db: other, host: Object.assign(safeStorage('v11'), { decrypt: async () => { throw new Error('locked'); } }), clock, dataDir: dir, log: broken.log });
    assert.equal(new KvRepo(other).get<{ privateCipher: string }>('pwa', 'vapid')!.privateCipher, Buffer.from('v10xxxx').toString('base64'), 'kept');
    assert.deepEqual(broken.lines.map((line) => [line.level, line.fields]), [['warn', { count: 0, kept: 1 }]]);
  });
});

test('held web-push keys: each stale entry sealed anew, the unreadable one and the current one stay', async () => {
  await withDir(async (dir) => {
    const db = memoryDb();
    const clock = new ManualClock();
    const kv = new KvRepo(db);
    const old = safeStorage('v10');
    assert.equal(await keepKeys({ db, host: old, clock }, [{ pub: 'pubA', priv: 'privA' }, { pub: 'pubB', priv: 'privB' }], undefined), true);
    await keepKeys({ db, host: safeStorage('v11'), clock }, [{ pub: 'pubC', priv: 'privC' }], undefined); // already current
    const list = kv.get<Array<{ pub: string; cipher: string }>>('sync.roster', 'keys')!;
    list.push({ pub: 'pubD', cipher: Buffer.from('v10zzz').toString('base64') }); // sealed by another keychain
    kv.set('sync.roster', 'keys', list, 1);
    const current = list.find((entry) => entry.pub === 'pubC')!.cipher;

    const keyring = safeStorage('v11');
    const decrypt = keyring.decrypt;
    keyring.decrypt = async (cipher) => { if (Buffer.from(cipher).toString() === 'v10zzz') throw new Error('other keychain'); return decrypt(cipher); };
    const { lines, log } = recordingLog();
    await rewrapFixedKeyBlobs({ db, host: keyring, clock, dataDir: dir, log });
    const after = kv.get<Array<{ pub: string; cipher: string }>>('sync.roster', 'keys')!;
    assert.deepEqual(after.map((entry) => [entry.pub, prefixOf64(entry.cipher)]), [['pubA', 'v11'], ['pubB', 'v11'], ['pubC', 'v11'], ['pubD', 'v10']]);
    assert.equal(after[2].cipher, current, 'a current entry is not touched');
    assert.equal(after[3].cipher, Buffer.from('v10zzz').toString('base64'), 'an unreadable one is kept, never deleted');
    const held = await heldKeys({ db, host: keyring });
    assert.deepEqual([...held], [['pubA', 'privA'], ['pubB', 'privB'], ['pubC', 'privC']]);
    assert.deepEqual(lines.map((line) => [line.level, line.fields]), [['warn', { count: 2, kept: 1 }]]);
  });
});

test('shared browser states: files sealed anew beside their old bytes, replaced only after a read-back; others stay', async () => {
  await withDir(async (dir) => {
    const share = path.join(dir, 'share');
    await mkdir(share, { recursive: true });
    const old = safeStorage('v10');
    const keyring = safeStorage('v11');
    const state = (agent: string) => JSON.stringify({ at: 1, cookies: [{ name: 'sid', value: `value-of-${agent}` }] });
    await writeFile(path.join(share, 'browser-ag_one.bin'), await old.encrypt(state('one')));
    await writeFile(path.join(share, 'browser-ag_two.in.bin'), await old.encrypt(state('two')));
    await writeFile(path.join(share, 'browser-ag_now.bin'), await keyring.encrypt(state('now')));
    await writeFile(path.join(share, 'browser-ag_bad.bin'), Buffer.from('v10-not-sealed-by-this-keychain'));
    await writeFile(path.join(share, 'notes.bin'), await old.encrypt('not a browser state')); // another file in the folder
    const bytes = async (name: string) => readFile(path.join(share, name));
    const untouched = { now: await bytes('browser-ag_now.bin'), bad: await bytes('browser-ag_bad.bin'), notes: await bytes('notes.bin') };

    await rewrapFixedKeyBlobs({ db: memoryDb(), host: safeStorage('v10'), clock: new ManualClock(), dataDir: dir });
    assert.equal(prefix(await bytes('browser-ag_one.bin')), 'v10', 'no keyring key: the old bytes stay as they are');

    const decrypt = keyring.decrypt;
    keyring.decrypt = async (cipher) => { if (Buffer.from(cipher).toString().startsWith('v10-not')) throw new Error('other keychain'); return decrypt(cipher); };
    const { lines, log } = recordingLog();
    await rewrapFixedKeyBlobs({ db: memoryDb(), host: keyring, clock: new ManualClock(), dataDir: dir, log });
    assert.equal(prefix(await bytes('browser-ag_one.bin')), 'v11');
    assert.equal(prefix(await bytes('browser-ag_two.in.bin')), 'v11');
    assert.equal(await keyring.decrypt(await bytes('browser-ag_one.bin')), state('one'));
    assert.equal(await keyring.decrypt(await bytes('browser-ag_two.in.bin')), state('two'));
    assert.deepEqual(await bytes('browser-ag_now.bin'), untouched.now);
    assert.deepEqual(await bytes('browser-ag_bad.bin'), untouched.bad, 'an unreadable state is kept, never deleted');
    assert.deepEqual(await bytes('notes.bin'), untouched.notes, 'only browser-<agent>[.in].bin');
    assert.deepEqual((await readdir(share)).sort(), ['browser-ag_bad.bin', 'browser-ag_now.bin', 'browser-ag_one.bin', 'browser-ag_two.in.bin', 'notes.bin'], 'no side file stays');
    assert.deepEqual(lines.map((line) => [line.level, line.fields]), [['warn', { count: 2, kept: 1 }]]);
  });
});

test('a browser state that changed while it was being sealed keeps its newer bytes', async () => {
  await withDir(async (dir) => {
    const share = path.join(dir, 'share');
    await mkdir(share, { recursive: true });
    const file = path.join(share, 'browser-ag_one.bin');
    await writeFile(file, await safeStorage('v10').encrypt('first'));
    const keyring = safeStorage('v11');
    const newer = await keyring.encrypt('second'); // the profile closed and kept its state meanwhile
    const encrypt = keyring.encrypt;
    keyring.encrypt = async (plain) => { await writeFile(file, newer); return encrypt(plain); };
    await rewrapFixedKeyBlobs({ db: memoryDb(), host: keyring, clock: new ManualClock(), dataDir: dir });
    assert.deepEqual(await readFile(file), Buffer.from(newer));
    assert.deepEqual(await readdir(share), ['browser-ag_one.bin']);
  });
});

test('a sealing that comes back as v10 (the host has no real keyring after all) replaces nothing, and no log line carries a value', async () => {
  await withDir(async (dir) => {
    const db = memoryDb();
    const clock = new ManualClock();
    const old = safeStorage('v10');
    await DeviceIdentity.load({ db, host: old, clock });
    await VapidKeys.load({ db, host: old, clock });
    await keepKeys({ db, host: old, clock }, [{ pub: 'pubA', priv: 'privA-secret' }], undefined);
    await mkdir(path.join(dir, 'share'), { recursive: true });
    await writeFile(path.join(dir, 'share', 'browser-ag_one.bin'), await old.encrypt('cookie-secret'));
    const snapshot = JSON.stringify([new KvRepo(db).list('device'), new KvRepo(db).list('pwa'), new KvRepo(db).list('sync.roster')]);
    const { lines, log } = recordingLog();
    await rewrapFixedKeyBlobs({ db, host: safeStorage('v10'), clock, dataDir: dir, log });
    assert.equal(JSON.stringify([new KvRepo(db).list('device'), new KvRepo(db).list('pwa'), new KvRepo(db).list('sync.roster')]), snapshot);
    assert.ok(fixedKeyCipher(await readFile(path.join(dir, 'share', 'browser-ag_one.bin'))));
    assert.ok(lines.length <= 4 && lines.every((line) => line.level === 'warn'), 'at most one line per kind');
    assert.ok(!JSON.stringify(lines).match(/secret|privA|cookie/));
  });
});
