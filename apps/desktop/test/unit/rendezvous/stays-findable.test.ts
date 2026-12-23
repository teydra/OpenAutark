// 5.1.9 (23.12.2026): a PC stays findable from outside the home while a device is taken out. After a removal it could tell
// the meeting server "not findable", without its certificate: the removal was said again for each changed row that was
// shown again, until the stack was full, and the two reads for the server failed with it. Here: what the server is told
// during a removal, put together as compose/services.ts does, and when one of those reads fails for another reason.
// Owns: these assertions. Never: the server itself (relay-flow.test.ts), or how often a removal is said (removed-everywhere.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Logger, SettingsService } from '../../../src/runtime/contracts.ts';
import { Meeting } from '../../../src/runtime/devices/rendezvous/service.ts';
import type { RelayCompany } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { sharePcSecurity } from '../../../src/runtime/security/pc-security.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { company as companyOf, level, pair, phonesOf, type Pc } from '../company/pcs.ts';
import { World } from '../company/rig.ts';
import { silentLog } from '../devices/fakes.ts';

interface Told { findable: boolean; cert: boolean }

/** The PC's connection to the meeting server, with what it would tell the server; `fails` makes the two reads throw. */
function meetingOf(pc: Pc): { told: Told[]; warned: string[]; fails: { now: boolean }; sync(): void; stop(): void } {
  const told: Told[] = [];
  const warned: string[] = [];
  const fails = { now: false };
  const read = <T>(value: () => T): T => { if (fails.now) throw new Error('not now'); return value(); };
  const { dev, s } = pc;
  const meeting = new Meeting({
    db: dev.db, bus: s.bus, clock: dev.clock, identity: dev.identity,
    log: { ...silentLog, warn: (text: string) => { warned.push(text); } } as Logger,
    mesh: { setMeeting: () => undefined, accept: async () => undefined, online: () => false, cameOnline: () => undefined } as never,
    remote: { handle: async () => ({}), wellKnown: () => ({ deviceId: dev.identity.deviceId, name: dev.name, fingerprint: dev.identity.fingerprint }), kinds: new Set() },
    relayUrl: () => undefined, port: () => undefined,
    findable: () => read(() => true),
    company: { relay: () => read(() => dev.company.relay()), onChange: (listener) => dev.company.onChange(listener) },
  });
  const client = (meeting as unknown as { relay: { setPeers(peers: unknown[], findable: boolean, port?: number, company?: RelayCompany): void } }).relay;
  client.setPeers = (_peers, findable, _port, company) => { told.push({ findable, cert: Boolean(company?.cert) }); };
  meeting.start();
  return { told, warned, fails, sync: () => meeting.portChanged(), stop: () => meeting.stop() };
}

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
  assert.equal(server.warned.length, 2, 'one line for each of the two');
  server.fails.now = false;
  server.sync();
  assert.deepEqual(server.told.at(-1), { findable: true, cert: true });
  server.stop();
});
