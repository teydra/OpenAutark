// 5.1.9 (23.12.2026): a PC stays findable from outside the home while a device is taken out. After a removal it could tell
// the meeting server "not findable", without its certificate: the removal was said again for each changed row that was
// shown again, until the stack was full, and the two reads for the server failed with it. Here: what the server is told
// during a removal, put together as compose/services.ts does, and when one of those reads fails for another reason – then
// the old answer is a short bridge: read again without an event, never repeated on a new connection, over after a minute,
// also when no row can be read while other devices are online.
// 5.1.19: the PC that took another one out still shows itself to that one at the server, so that its next dial gets there and
// hears why; the removed one leaves the server once it heard it. After 30 days it is not waited for any more, by itself.
// Owns: these assertions. Never: the server itself (relay-flow.test.ts), or how often a removal is said (removed-everywhere.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Logger, SettingsService } from '../../../src/runtime/contracts.ts';
import { Meeting, PINS_LOOK_MS, UNREAD_RETRY_MS } from '../../../src/runtime/devices/rendezvous/service.ts';
import { RelayClient, type RelayCompany } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import { removedHere } from '../../../src/runtime/devices/removed-here.ts';
import { sharePcSecurity } from '../../../src/runtime/security/pc-security.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { KEEP_MS, READS_REFUSAL, type Removed } from '../../../src/runtime/company/removed.ts';
import { apart, company as companyOf, level, pair, phonesOf, row, type Pc } from '../company/pcs.ts';
import { World } from '../company/rig.ts';
import { silentLog } from '../devices/fakes.ts';
import { startRelay, until } from './rig.ts';

interface Told { findable: boolean; cert: boolean }
interface Server {
  told: Told[]; warned: string[]; fails: { now: boolean; pins: boolean }; settings: { findable: boolean }; relay: RelayClient;
  /** The removed devices it named last. */
  removed(): string[];
  /** The devices it let in last, by fingerprint; a removed phone stays among them for a moment, to hear why its link ends. */
  peers(): string[];
  /** Runs the tries that wait after a failed read; how many there were. */
  again(): number;
  /** Runs the look at the removed PCs' pins that waits; after how long it was due. */
  look(): number[];
  sync(): void; stop(): void;
}

/** The PC's connection to the meeting server (at `url`, else none), with what it tells the server; `fails` makes its reads throw, `pins` the one of the removed PCs alone. */
function meetingOf(pc: Pc, url?: string): Server {
  const told: Told[] = [];
  let last: RelayCompany | undefined;
  let named: string[] = [];
  const warned: string[] = [];
  const fails = { now: false, pins: false };
  const settings = { findable: true };
  const tries = new Map<object, () => void>();
  const looks = new Map<object, { fn: () => void; ms: number }>();
  const read = <T>(value: () => T): T => { if (fails.now) throw new Error('not now'); return value(); };
  const { dev, s } = pc;
  const meeting = new Meeting({
    db: dev.db, bus: s.bus, clock: dev.clock, identity: dev.identity,
    log: { ...silentLog, warn: (text: string) => { warned.push(text); } } as Logger,
    mesh: { setMeeting: () => undefined, accept: async () => undefined, online: () => false, cameOnline: () => undefined } as never,
    remote: { handle: async () => ({}), wellKnown: () => ({ deviceId: dev.identity.deviceId, name: dev.name, fingerprint: dev.identity.fingerprint }), kinds: new Set() },
    relayUrl: () => (removedHere(dev.db) ? undefined : url), port: () => undefined, phones: { accept: async () => undefined, closeAll: () => undefined } as never,
    timers: {
      set: (fn, ms) => { if (ms >= 3_600_000) { const look = { fn, ms }; looks.set(look, look); return look; } if (ms !== UNREAD_RETRY_MS) return realTimers.set(fn, ms); const handle = {}; tries.set(handle, fn); return handle; },
      clear: (handle) => { if (!looks.delete(handle as object) && !tries.delete(handle as object)) realTimers.clear(handle); },
    },
    findable: () => read(() => settings.findable && !removedHere(dev.db)),
    company: {
      relay: () => read(() => dev.company.relay()), onChange: (listener) => dev.company.onChange(listener),
      pins: () => { if (fails.pins) throw new Error('not now'); return (dev.company as typeof dev.company & { removed: Removed }).removed.pins(); },
    },
  });
  const { relay, repo } = meeting as unknown as { relay: RelayClient; repo: Record<'list' | 'byFingerprint' | 'get', (query: never) => unknown> };
  for (const name of ['list', 'byFingerprint', 'get'] as const) { const real = repo[name].bind(repo); repo[name] = (query) => read(() => real(query)); }
  const tell = relay.setPeers.bind(relay);
  relay.setPeers = (peers, findable, port, company) => { told.push({ findable, cert: Boolean(company?.cert) }); last = company; named = peers.map(({ fp }) => fp); tell(peers, findable, port, company); };
  meeting.start();
  return {
    told, warned, fails, settings, relay, removed: () => last?.removed ?? [], peers: () => named,
    again: () => { const due = [...tries.values()]; tries.clear(); for (const fn of due) fn(); return due.length; },
    look: () => { const due = [...looks.values()]; looks.clear(); for (const { fn } of due) fn(); return due.map(({ ms }) => ms); },
    sync: () => meeting.portChanged(), stop: () => meeting.stop(),
  };
}

/** Another device of the company at the same meeting server, with the certificate it has now: whether the server shows it `pc`. */
async function watching(t: TestContext, url: string, by: Pc, pc: Pc): Promise<() => boolean> {
  const client = new RelayClient({ identity: by.dev.identity, log: silentLog, events: { changed: () => undefined, presence: () => undefined, incoming: () => undefined, pair: async () => ({}) } });
  t.after(() => client.stop());
  client.setPeers([], true, undefined, by.dev.company.relay());
  client.configure(url);
  const sees = () => client.online(pc.dev.identity.fingerprint);
  await until(sees, Boolean, 'the other device sees this PC');
  return sees;
}
const connected = (server: Server) => until(() => server.relay.state().status, (status) => status === 'connected', 'the meeting server');
const moment = () => new Promise((resolve) => setTimeout(resolve, 150));

test('while a phone and then a PC are taken out, the server hears all the time that this PC can be found, with its certificate', async () => {
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  const phone = await pair(a);
  await level(a, b);
  const settings = { get: () => ({ security: securityDefaults('trust') }), update: () => { throw new Error('nothing changes here'); } } as unknown as SettingsService;
  const off = sharePcSecurity({ db: a.s.db, numbers: a.dev.numbers, bus: a.s.bus, settings, told: (ref) => a.dev.mesh.emit(ref) });
  const server = meetingOf(a);
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true }, 'before');

  a.dev.company.remove(a.dev.numbers.device(phone)!.key!);
  await level(a, b);
  a.dev.company.remove(a.dev.numbers.deviceByRef(b.dev.identity.deviceId)!.key!);
  await level(a);

  assert.deepEqual(phonesOf(a), [], 'the phone is gone');
  assert.ok(server.told.length > 1, 'the removals reached the connection');
  assert.deepEqual(server.told.filter((one) => !one.findable || !one.cert), [], 'never "not findable", never without the certificate');
  assert.deepEqual(server.warned, []);
  for (const stop of [off, server.stop]) stop();
});

test('a read that fails tells the server nothing new, and the log says why', async () => {
  const { a } = await companyOf(new World({ realNumbers: true }));
  const server = meetingOf(a);
  server.fails.now = true;
  server.sync();
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true }, 'what it was told before still stands');
  const lines = server.warned.length;
  server.sync();
  assert.equal(server.warned.length, lines, 'a line for each read, not for each try');
  server.fails.now = false;
  server.sync();
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true });
  assert.equal(server.again(), 0, 'nothing is left to try again');
  server.stop();
});

test('when only the number of this device cannot be read, the server does not hear "no certificate"', async () => {
  const { a } = await companyOf(new World({ realNumbers: true }));
  const server = meetingOf(a);
  const { numbers } = a.dev;
  const self = numbers.self.bind(numbers);
  numbers.self = () => { throw new Error('not now'); };
  server.sync();
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true });
  assert.equal(server.warned.length, 1);
  numbers.self = self;
  assert.deepEqual([server.again(), server.again()], [1, 0], 'read once more, then nothing is left to try');
  server.stop();
});

test('a read that failed is made again without any event, until it works or the PC stops', async () => {
  const { a } = await companyOf(new World({ realNumbers: true }));
  const server = meetingOf(a);
  server.fails.now = true;
  server.settings.findable = false; // turned off just when it cannot be read
  server.sync();
  assert.equal(server.told.at(-1)!.findable, true);
  assert.deepEqual([server.again(), server.again()], [1, 1], 'one try at a time');
  server.fails.now = false;
  assert.equal(server.again(), 1);
  assert.deepEqual(server.told.at(-1), { findable: false, cert: true }, 'the server hears that it is off');
  assert.equal(server.again(), 0);

  server.fails.now = true;
  server.sync();
  server.stop();
  server.sync();
  assert.equal(server.again(), 0, 'a stopped PC tries nothing');
});

test('a device taken out while the PC cannot read its own state does not see the PC on its next connection, nor after the read works', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  const server = meetingOf(a, relay.url);
  t.after(() => server.stop());
  const seen = await watching(t, relay.url, b, a);
  await until(() => server.relay.online(b.dev.identity.fingerprint), Boolean, 'this PC sees the other device');

  server.fails.now = true;
  a.dev.company.remove(a.dev.numbers.deviceByRef(b.dev.identity.deviceId)!.key!);
  await level(a);
  server.relay.renew(); // the line broke
  await until(seen, (on) => !on, 'the old connection to end');
  await connected(server);
  await moment();
  assert.deepEqual([seen(), server.told.at(-1)], [false, { findable: false, cert: false }], 'the new connection repeats nothing old');

  server.fails.now = false;
  assert.equal(server.again(), 1);
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true });
  assert.ok(server.removed().includes(b.dev.identity.fingerprint), 'the server hears of the removal');
  await moment();
  assert.equal(seen(), false);
});

test('what a PC cannot read for a minute the server is not told any longer', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  const server = meetingOf(a, relay.url);
  t.after(() => server.stop());
  const seen = await watching(t, relay.url, b, a);
  await until(() => server.relay.online(b.dev.identity.fingerprint), Boolean, 'this PC sees the other device'); // its row is read when the line ends

  server.fails.now = true;
  a.dev.company.remove(a.dev.numbers.deviceByRef(b.dev.identity.deviceId)!.key!);
  await level(a);
  for (let i = 0; i < 5; i++) assert.equal(server.again(), 1);
  await moment();
  assert.equal(seen(), true, 'a short bridge');
  assert.equal(server.again(), 1);
  await until(seen, (on) => !on, 'the bridge to end by itself');
  await connected(server);
  const { length } = server.told;
  for (let i = 0; i < 8; i++) server.again();
  await moment();
  assert.deepEqual([seen(), server.relay.state().status, server.told.length > length], [false, 'connected', true], 'it goes on trying and stays connected');
  server.fails.now = false;
  server.again();
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true });
});

test('5.1.19: a PC taken out while it was off sees the PC that did it at the server; once it heard it, it leaves the server', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  const [fpA, fpB] = [a, b].map((pc) => pc.dev.identity.fingerprint) as [string, string];
  Object.assign(b.s.dispatcher, { haltAll: () => ({ runIds: [], settled: Promise.resolve() }) });
  b.dev.mesh.updateSelf({ caps: { version: READS_REFUSAL } });
  await apart(a, b);
  b.dev.off = true;
  b.dev.clock.advance(1000);
  a.dev.clock.advance(1000);
  a.dev.company.remove(b.dev.company.selfKey);
  await level(a);
  const server = meetingOf(a, relay.url);
  t.after(() => server.stop());
  await connected(server);
  assert.deepEqual([server.removed(), server.peers().includes(fpB)], [[fpB], true], 'named as removed, and still as one it waits for');

  const back = meetingOf(b, relay.url); // turned on again
  t.after(() => back.stop());
  await connected(back);
  await until(() => back.relay.online(fpA), Boolean, 'the removed PC sees the one that took it out');
  b.dev.off = false;
  await b.dev.mesh.connect(a.dev.identity.deviceId).catch(() => undefined);
  await until(() => removedHere(b.dev.db)?.by, (by) => by === a.dev.company.selfKey, 'the removed PC to hear it');
  await until(() => back.relay.state().status, (status) => status === 'off', 'the removed PC to leave the server');
  assert.equal(back.told.at(-1)!.findable, false);
  await until(() => server.relay.online(fpB), (on) => !on, 'the server to show it to nobody');
});

test('5.1.19: after 30 days a removed PC is not waited for any more, although nothing else happens here; no single wait is too long for a timer', async (t) => {
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  a.dev.clock.advance(1000);
  a.dev.company.remove(b.dev.company.selfKey);
  await level(a);
  const { at } = a.dev.company.state.removals()[0]!;
  a.dev.clock.advance(at + 43_200_000 - a.dev.clock.now()); // half a day after it
  const server = meetingOf(a);
  t.after(() => server.stop());
  const waited: number[] = [];
  const waits = () => server.peers().includes(b.dev.identity.fingerprint);
  for (let day = 0; day < 29; day++) {
    a.dev.clock.advance(PINS_LOOK_MS);
    waited.push(...server.look());
    assert.equal(waits(), true, `day ${day}`);
  }
  a.dev.clock.advance(43_200_000);
  waited.push(...server.look());
  assert.equal(a.dev.clock.now(), at + KEEP_MS);
  assert.deepEqual([waits(), waited, server.look()], [false, [...Array<number>(29).fill(PINS_LOOK_MS), 43_200_000], []]);
  assert.ok(PINS_LOOK_MS < 2 ** 31);
});

test('5.1.19: the removed PCs cannot be read for a moment: they are read again by themselves, and one that was named stays named until its own end', async (t) => {
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  const server = meetingOf(a);
  t.after(() => server.stop());
  const waits = () => server.peers().includes(b.dev.identity.fingerprint);
  server.fails.pins = true;
  a.dev.clock.advance(1000);
  a.dev.company.remove(b.dev.company.selfKey);
  await level(a);
  assert.deepEqual([waits(), server.look()], [false, []], 'nothing else would look again');
  server.fails.pins = false;
  assert.equal(server.again(), 1);
  assert.equal(waits(), true, 'named, although nothing happened here');

  const { at } = a.dev.company.state.removals()[0]!;
  server.fails.pins = true;
  a.dev.clock.advance(PINS_LOOK_MS);
  assert.deepEqual([server.look(), waits()], [[PINS_LOOK_MS], true], 'a look that fails takes nobody off');
  a.dev.clock.advance(at + KEEP_MS - a.dev.clock.now());
  assert.deepEqual([server.look(), waits(), server.look()], [[PINS_LOOK_MS], false, []], 'its end counts all the same, and is not looked at over and over');
  server.fails.pins = false;
  assert.equal(server.again(), 1);
  assert.deepEqual([waits(), server.again(), server.warned.length], [false, 0, 2]);
});

// 28.12.2026: a removed phone stays named for 30 days by its removal (company/removed.ts pins), so that one that was off hears it.
test('a list that cannot be read takes no phone out; one taken out meanwhile can still come and hear why, for 30 days', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const { a, b } = await companyOf(new World({ realNumbers: true }));
  const [stays, goes] = [await pair(a), await pair(a)];
  await level(a, b);
  const [kept, gone] = [row(a, stays)!.fingerprint, row(a, goes)!.fingerprint];
  const server = meetingOf(a, relay.url);
  t.after(() => server.stop());
  await connected(server);
  const phones = () => server.peers().filter((fp) => fp === kept || fp === gone).sort();
  assert.deepEqual(phones(), [kept, gone].sort(), 'before');

  server.fails.now = true;
  a.dev.company.remove(a.dev.numbers.device(goes)!.key!);
  await level(a, b);
  for (let i = 0; i < 6; i++) server.again();
  await until(phones, (all) => !all.includes(kept), 'the bridge to end: no phone is named as linked');
  assert.deepEqual(phones(), [gone], 'the one that was taken out is named by its removal, which can be read');
  server.fails.now = false;
  server.again();
  assert.deepEqual(phones(), [kept, gone].sort(), 'both again: the one that was taken out hears why');
  a.dev.clock.advance(KEEP_MS + PINS_LOOK_MS);
  server.look();
  await until(phones, (all) => !all.includes(gone), 'the one that was taken out to go after 30 days');
  assert.deepEqual(phones(), [kept]);
});
