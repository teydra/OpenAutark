// 2.1.101 (23.12.2026): a company that lives only on a phone (remote/own-company.ts), in a real runtime on a temporary data
// folder – its key is there on the first offline start, the phone that runs it gets its place with no code and no
// Accept, the same place again after a restart, and only this device can dial the listener.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { COMPANY_ROOM_ID } from '../../../src/runtime/chat/company-room.ts';
import { createNodeHost, dropKeyFile } from '../../../src/runtime/host-node.ts';
import { createRuntime } from '../../../src/runtime/main.ts';
import { isSetUp, markSetUp } from '../../../src/runtime/devices/connect.ts';
import { b64url, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { checkOwnFolder, linkOwnPhone, parseOwnPhone, readFounder, startOwn, tellPeerPort } from '../../../src/runtime/remote/own-company.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

// 'self' has to hold by itself, not because a test profile stays on the loopback anyway.
const testData = process.env.WORKFORCE_TEST_DATA;
delete process.env.WORKFORCE_TEST_DATA;
after(() => { if (testData !== undefined) process.env.WORKFORCE_TEST_DATA = testData; });

const ELSEWHERE = /belongs to a company that was not made with --own/;
const newPhone = (name = 'S23') => ({ id: 'dev_s23phoneapp', name, pub: b64url(rawPublic(generateEd25519().publicKey)) });
type Phone = ReturnType<typeof newPhone>;

/** A folder of its own; any free port, so the listener never meets the Autark that may run on this PC. */
function folder(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-own-'));
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } }));
  return dir;
}

async function start(dir: string, key?: Buffer, more: { start?: 'join' } = {}, peer: 'self' | 'off' | 'lan' = 'self') {
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: path.join(dir, 'workspace'), staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true, port: 0, relay: '', peer };
  const runtime = await createRuntime({ ...options, host: createNodeHost({ ...options, ...(key ? { key } : {}), ...more }) });
  const s = runtime.services;
  return { runtime, s, remote: runtime.network.extras.remote, peer: runtime.network.peer, kv: new KvRepo(s.db), stop: () => runtime.shutdown('quit') };
}

async function until<T>(what: string, look: () => T | undefined): Promise<T> {
  for (const end = Date.now() + 10_000; ;) {
    const found = look();
    if (found !== undefined) return found;
    assert.ok(Date.now() < end, `${what} did not come`);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}

const reaches = (host: string, port: number) => new Promise<boolean>((resolve) => {
  const socket = connect({ host, port, timeout: 2000 });
  const done = (open: boolean) => { socket.destroy(); resolve(open); };
  socket.once('connect', () => done(true)).once('error', () => done(false)).once('timeout', () => done(false));
});

/** Every text the runtime wrote beside its database: its log above all. */
function written(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.db(-wal|-shm)?$/.test(entry.name))
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'latin1')).join('\n');
}

test('a phone alone: the company at the first start, its phone linked, the same place and choices after a restart', { timeout: 120_000 }, async (t) => {
  const dir = folder();
  let running: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => { await running?.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const key = randomBytes(32);
  const phone = newPhone();
  const logs: string[] = [];
  const link = async (info: Phone) => {
    // Each link is told to the pages once the addresses are read (pwa/service.ts). This process lives on after a stop, so a
    // read still under way then would end in the closed database.
    const told = new Promise<void>((resolve) => { const off = running!.s.bus.on('pwa.updated', () => { off(); resolve(); }); });
    const said = await linkOwnPhone(running!.remote, info, (text) => { logs.push(text); });
    assert.ok(said.grant, JSON.stringify(said));
    await told;
    return said.grant as { phone: { deviceId: string }; company: { key: { pub: string } }; me: { user: number; device: number } };
  };
  const phones = () => running!.s.devices.list().filter((device) => device.kind === 'phone');

  checkOwnFolder(dir); // an empty folder is free
  running = await start(dir, key);
  const said: { peer: number | null; fp: string }[] = [];
  const quiet = tellPeerPort(running.peer, 'FP', (message) => { said.push(message); });
  assert.deepEqual(said, [{ peer: null, fp: 'FP' }], 'said at once, while it is still closed');
  // What makes this hard: before its first run is through a company has no key, and no phone can be linked.
  assert.equal(running.remote.ids().companyId ?? null, null);
  assert.deepEqual(await linkOwnPhone(running.remote, phone, () => undefined), { grant: null, why: 'This company cannot link the phone.' });

  assert.throws(() => readFounder('{"name":""}'), /did not name/);
  const founder = readFounder('{"name":" Ava ","company":"Example"}');
  const companyId = await startOwn({ ...running, founder });
  assert.equal(running.s.settings.get().profile.name, 'Ava');
  assert.equal(running.s.settings.get().profile.company, 'Example');
  await startOwn({ ...running, founder: { name: 'Someone else', company: 'Different' } });
  assert.equal(running.s.settings.get().profile.name, 'Ava');
  assert.equal(running.s.settings.get().profile.company, 'Example');
  assert.equal(companyId, null, 'offline: the local company exists without a public number');
  assert.equal(running.remote.ids().companyId, undefined);
  assert.equal(running.kv.get<{ shifted?: boolean }>('company', 'key')?.shifted, true);
  assert.ok(isSetUp(running.s));
  assert.deepEqual([running.s.settings.get().onboarding.step, running.s.settings.get().onboarding.completed], ['ai', false]);
  assert.equal(running.s.settings.get().preferences.keepPcAwake, false);
  assert.equal(running.kv.get('company.state', 'own'), 'made');
  // The meeting a company starts with: the end of the first run makes none where the company was there before it.
  const rooms = () => running!.s.chats.list({ includeHidden: true }).filter((chat) => chat.settings.room).map((chat) => [chat.id, chat.title]);
  assert.deepEqual(rooms(), [[COMPANY_ROOM_ID, 'Company room']]);

  const first = await link(phone);
  assert.ok(first.phone.deviceId);
  assert.equal(phones().length, 1);
  assert.equal(phones()[0].id, first.phone.deviceId);

  // The listener: open for this phone, on this device alone, and no address or port of it goes out.
  const port = await until<number>('the port', () => said.at(-1)?.peer ?? undefined);
  assert.equal(await reaches('127.0.0.1', port), true);
  const outside = Object.values(os.networkInterfaces()).flat().find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address;
  if (outside) assert.equal(await reaches(outside, port), false, 'another device cannot dial it');
  else t.diagnostic('this PC has no address but its own loopback: "another device cannot dial it" was not tried');
  assert.deepEqual(running.peer.state().addresses, []);
  assert.deepEqual(running.runtime.core.mesh.selfInfo().addresses, []);
  const known = await (await fetch(`http://127.0.0.1:${port}/.well-known/workforce`)).json() as Record<string, unknown>;
  assert.equal(known.app, 'workforce');
  assert.equal('peerPort' in known, false);
  quiet();

  assert.equal((await link({ ...phone, pub: `${phone.pub}=` })).phone.deviceId, first.phone.deviceId, 'the same key, spelled otherwise');
  assert.equal(phones().length, 1);

  // A crash between the two marks: the next start does the steps again and finds the same company.
  running.kv.set('company.state', 'own', 'making', Date.now());
  assert.equal(await startOwn(running), companyId);
  assert.equal(running.kv.get('company.state', 'own'), 'made');
  running.runtime.network.extras.onboarding.start(); // the first-run cards are through
  assert.equal(rooms().length, 1);

  running.s.settings.update({ preferences: { keepPcAwake: true }, onboarding: { completed: false, step: 'about' } });
  await running.stop();
  running = undefined;

  checkOwnFolder(dir); // its own company is no other one
  running = await start(dir, key);
  assert.equal(await startOwn(running), companyId);
  assert.equal(running.s.settings.get().preferences.keepPcAwake, true, "a person's choice stands");
  assert.equal(running.s.settings.get().onboarding.step, 'about');
  const again = await link(phone);
  assert.deepEqual([again.phone.deviceId, again.me], [first.phone.deviceId, first.me]);
  assert.equal(again.company.key.pub, first.company.key.pub);
  assert.equal(phones().length, 1);

  // "Other devices may not ask" is no lock on the person's own way in: the phone the company lives on still gets its place.
  running.s.settings.update({ devices: { findable: false } });
  await assert.rejects(running.remote.linkPhone({ ...newPhone('Other'), kind: 'phone', addresses: [] }), /cannot link/);
  assert.equal((await link(phone)).phone.deviceId, first.phone.deviceId);
  assert.equal(phones().length, 1);
  await running.stop();
  running = undefined;

  // The app keeps the key: neither it nor the company's private key stands in a file or a line beside the database.
  assert.equal(existsSync(path.join(dir, 'runtime.key')), false);
  const secrets = Object.entries(first.company.key).filter(([name]) => name !== 'pub').map(([, value]) => String(value));
  assert.ok(secrets.some((secret) => secret.length >= 40), 'a grant holds the private key');
  const texts = [written(dir), logs.join('\n')].join('\n');
  for (const secret of [...secrets.filter((value) => value.length >= 40), key.toString('base64')]) assert.ok(!texts.includes(secret));
});

test('a folder that holds a company made another way is refused before the start and in it, and nothing changes there', { timeout: 60_000 }, async (t) => {
  const dir = folder();
  let running: Awaited<ReturnType<typeof start>> | undefined = await start(dir, undefined, { start: 'join' });
  t.after(async () => { await running?.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const { remote, s, kv } = running;
  checkOwnFolder(dir); // a phone that asked to join and was never let in is in no company yet
  markSetUp(s);
  s.settings.update({ profile: { company: 'Berger' } });
  await until('the company', () => (kv.has('company', 'key') ? true : undefined));
  const { companyId } = remote.ids();
  const before = s.settings.get();
  assert.throws(() => checkOwnFolder(dir), ELSEWHERE);
  await assert.rejects(startOwn({ s, remote }), ELSEWHERE);
  assert.deepEqual(s.settings.get(), before);
  assert.equal(kv.has('company.state', 'own'), false);
  assert.equal(remote.ids().companyId, companyId);
  await running.stop();
  running = undefined;
  assert.throws(() => checkOwnFolder(dir), ELSEWHERE);
});

test('it never offers to relay a meeting of the company, though the setting says lan there too; a PC with that setting does', { timeout: 90_000 }, async (t) => {
  // A test profile relays at this address alone, and an offer opens nothing.
  const relay = process.env.WORKFORCE_TEST_RELAY;
  Object.assign(process.env, { WORKFORCE_TEST_DATA: 'own-company', WORKFORCE_TEST_RELAY: '127.0.0.1' });
  t.after(() => {
    delete process.env.WORKFORCE_TEST_DATA;
    if (relay === undefined) delete process.env.WORKFORCE_TEST_RELAY; else process.env.WORKFORCE_TEST_RELAY = relay;
  });
  const offer = async (peer: 'self' | 'off' | 'lan') => {
    const dir = folder();
    const running = await start(dir, undefined, {}, peer);
    try {
      const { devices, settings } = running.s;
      assert.equal(settings.get().devices.peer, 'lan');
      return await devices.call(devices.self().id, 'calls.relay', { op: 'offer' }) as { no?: string };
    } finally { await running.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
  };
  assert.equal((await offer('lan')).no, undefined);
  for (const peer of ['self', 'off'] as const) assert.deepEqual(await offer(peer), { no: 'off' }, peer);
});

test('a key that comes late ends the start with a sentence, a key that does not open says so', async (t) => {
  const dir = folder();
  const running = await start(dir);
  t.after(async () => { await running.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const never = { ids: () => ({}), keyReady: async () => false } as unknown as Parameters<typeof startOwn>[0]['remote'];
  running.kv.set('company.state', 'own', 'made', 1); // known here, so nothing is made beside this look
  await assert.rejects(startOwn({ s: running.s, remote: never, waitMs: 60 }), /not made in time/);
  running.kv.set('company', 'key', { sealed: 'x' }, 1);
  await assert.rejects(startOwn({ s: running.s, remote: never, waitMs: 60 }), /cannot be opened with this key/);
  running.kv.delete('company', 'key');
});

test('the phone line is read as strictly as a pairing request; a mark that is none is left out', () => {
  const phone = newPhone();
  assert.deepEqual(parseOwnPhone({ ...phone, kind: 'pc', addresses: ['http://192.168.1.4:47812'], more: 1 }), { info: { ...phone, kind: 'phone', addresses: [] } });
  assert.equal(parseOwnPhone({ ...phone, mark: ' a1b2 ' })?.mark, 'a1b2');
  for (const mark of [7, null, '', '  ', 'x'.repeat(201), { a: 1 }]) assert.deepEqual(Object.keys(parseOwnPhone({ ...phone, mark })!), ['info'], String(mark));
  for (const no of [undefined, null, true, 'S23', [], {}, { ...phone, pub: 'short' }, { ...phone, pub: undefined }, { ...phone, id: '' }]) assert.equal(parseOwnPhone(no), undefined, JSON.stringify(no));
});

test('what the phone hears when no link came of it, and what the log then says', async () => {
  const secret = 'PRIVATE-KEY-OF-THE-COMPANY';
  const logs: string[] = [];
  const ask = (linkPhone: () => Promise<unknown>, value: unknown = newPhone()) => linkOwnPhone({ linkPhone } as unknown as Parameters<typeof linkOwnPhone>[0], value, (text) => { logs.push(text); });
  assert.deepEqual(await ask(async () => ({}), { name: 'S23' }), { grant: null, why: 'The app named no valid phone.' });
  assert.deepEqual(await ask(async () => undefined), { grant: null, why: 'This company could not link the phone.' }); // PR #978: no place is an answer too
  assert.deepEqual(await ask(async () => { throw new WorkforceError('forbidden', 'This company cannot link the phone.'); }), { grant: null, why: 'This company cannot link the phone.' });
  assert.deepEqual(logs, []);
  // What the link hears about the phone: it is the one that runs this company, and its mark where the app has one.
  const about: unknown[] = [];
  const heard = { linkPhone: async (...said: unknown[]) => { about.push(said[2]); return {}; } } as unknown as Parameters<typeof linkOwnPhone>[0];
  for (const phone of [newPhone(), { ...newPhone(), mark: 'm1' }]) await linkOwnPhone(heard, phone, () => undefined);
  assert.deepEqual(about, [{ here: true }, { here: true, mark: 'm1' }]);
  const broken = await ask(async () => { throw new TypeError(`cannot sign ${secret}`); });
  assert.deepEqual(broken, { grant: null, why: 'This company could not link the phone.' });
  assert.deepEqual(logs, ['[own] the phone was not linked: TypeError']);
});

test('the port is said once per change', () => {
  let hear!: (state: { status: string; port?: number }) => void;
  let off = 0;
  const said: unknown[] = [];
  const peer = { state: () => ({ status: 'closed' }), onChange: (listener: typeof hear) => { hear = listener; return () => { off++; }; } } as unknown as Parameters<typeof tellPeerPort>[0];
  const end = tellPeerPort(peer, 'FP', (message) => { said.push(message); });
  for (const state of [{ status: 'open', port: 5 }, { status: 'open', port: 5 }, { status: 'open', port: 6 }, { status: 'error' }, { status: 'off' }]) hear(state);
  assert.deepEqual(said, [null, 5, 6, null].map((port) => ({ peer: port, fp: 'FP' })));
  end();
  assert.equal(off, 1);
});

test('a key that was handed in is written nowhere; a key file with the same key goes, any other stays', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-own-key-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'runtime.key');
  const [key, other] = [randomBytes(32), randomBytes(32)];
  const host = (given?: Buffer) => createNodeHost({ dataDir: dir, resourcesDir: dir, version: 'test', ...(given ? { key: given } : {}) });
  const sealed = await host(key).encrypt('hello');
  assert.equal(existsSync(file), false);
  assert.equal(dropKeyFile(dir, key), false);

  writeFileSync(file, `${key.toString('base64')}\n`);
  assert.equal(await host(key).decrypt(sealed), 'hello');
  assert.equal(await host().decrypt(sealed), 'hello', 'the file and the app hold the same key');
  assert.equal(existsSync(file), true, 'it goes only after a start that went well');
  assert.equal(dropKeyFile(dir, other), false);
  assert.equal(dropKeyFile(dir, key), true);
  assert.equal(existsSync(file), false);

  writeFileSync(file, other.toString('base64'));
  assert.throws(() => host(key), (error: Error) => /another key/.test(error.message) && !error.message.includes(key.toString('base64')) && !error.message.includes(other.toString('base64')));
  assert.equal(readFileSync(file, 'utf8'), other.toString('base64'));
});
