// Test rig for the iPhone web app against a real PC of a company (identity-sync P5): the PC's identity, mesh, numbers
// (company/fake-numbers.ts), Company (it makes the company key: its user is the CEO – or, `setUp: false`, it joins one
// through the meeting server with remote.connect), RemoteService accepting the phone through PwaService.pairPhone,
// PhoneBridge (streams to a tiny PC UI, a phone it does not know by its signed row – company/trust.ts – and {t:'enrol'}
// through remote/accept.ts grantFor) and Meeting on the real meeting server (protocol 2 with its certificate, so it is
// found under the Company ID and My ID). The phone tunnels the PC accepts are tapped: `hellos` holds the first text
// frame of each (the phone's hello).
// Owns: these fixtures. Never: assertions.

import http from 'node:http';
import { WebSocketServer } from 'ws';
import { Company } from '../../../src/runtime/company/index.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh, type Timers } from '../../../src/runtime/devices/mesh.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { PhoneBridge } from '../../../src/runtime/devices/rendezvous/phone.ts';
import { Meeting } from '../../../src/runtime/devices/rendezvous/service.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { grantFor, phoneTokenHash } from '../../../src/runtime/remote/accept.ts';
import { REMOTE_KINDS, RemoteService } from '../../../src/runtime/remote/service.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fromUtf8 } from '../../../src/shared/bytes.ts';
import { FakeNumbers } from '../company/fake-numbers.ts';
import { fakeHost, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';

export const realTimers: Timers = { set: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

/** The PC's UI: '/' with the hosted marker, and a /ws that answers session.info. */
export async function pcUi(t: { after(fn: () => void): void }): Promise<number> {
  const server = http.createServer((req, res) => {
    if (req.url === '/') { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><meta name="autark-hosted" content="1"><link rel="stylesheet" href="main.css"><script type="module" src="main.js"></script><div id="app"></div>'); return; }
    res.statusCode = 404; res.end();
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => ws.on('message', (data) => {
    const frame = JSON.parse(data.toString()) as { id?: number; method?: string };
    if (frame.method === 'session.info') ws.send(JSON.stringify({ id: frame.id, result: { scope: 'device' } }));
  }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { wss.close(); server.closeAllConnections(); server.close(); });
  return (server.address() as { port: number }).port;
}

/** `socket` with the first text frame it receives kept in `into`. */
function tapped(socket: SocketLike, into: unknown[]): SocketLike {
  let first = true;
  return {
    send: (data) => socket.send(data),
    close: (code, reason) => socket.close(code, reason),
    onMessage: (listener) => socket.onMessage((data, isText) => {
      if (first && isText) { first = false; try { into.push(JSON.parse(fromUtf8(data))); } catch { /* not JSON */ } }
      listener(data, isText);
    }),
    onClose: (listener) => socket.onClose(listener),
  };
}

export type Desk = Awaited<ReturnType<typeof desk>>;

export async function desk(relay: () => string, uiPort: number, name = 'Desk', options: { setUp?: boolean } = {}) {
  const db = memoryDb();
  const { bus } = recordingBus();
  const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock: systemClock, name });
  const mesh = new DeviceMesh({ db, identity, clock: systemClock, log: silentLog, bus, timers: realTimers, dial: async () => { throw new Error('no direct path'); } });
  const numbers = new FakeNumbers(db, 'Owner');
  const company = new Company({
    db, host: fakeHost(), clock: systemClock, log: silentLog, bus, identity, numbers: () => numbers, setUp: () => options.setUp ?? true,
    mesh: { register: (method, handler, kinds) => mesh.register(method, handler, kinds), call: (id, method, params) => mesh.call(id, method, params), online: (id) => mesh.online(id) },
    removeHere: () => undefined,
  });
  await company.start();
  const settings = { get: () => ({ pwa: { enabled: false, bind: 'localhost' } }), update: () => undefined } as never;
  const push = { subscribedDevices: () => new Set<string>(), publicKey: async () => 'key', removeDevice: () => undefined } as never;
  const pwa = new PwaService({ db, clock: systemClock, bus, log: silentLog, settings, push, port: () => uiPort, qr: async () => '', serveStatus: async () => undefined, interfaces: () => ({}) });
  const companyName = () => `${name} Co`;
  /** `findable`: this PC accepts pairing requests (settings.devices.findable); `enrolFails`: {t:'enrol'} answers that are errors first. */
  const control = { findable: true, enrolFails: 0 };
  let meeting: Meeting | undefined;
  const remote = new RemoteService({
    db, identity, clock: systemClock, bus, log: silentLog, company, numbers: () => numbers, mesh, timers: realTimers, companyName,
    findable: () => control.findable, addPhone: (phone) => pwa.pairPhone(phone),
    meeting: (code, signal) => meeting!.find(code, signal), post: (address, body, postOptions) => meeting!.post(address, body, postOptions),
  });
  const repo = new DevicesRepo(db);
  const enrols: string[] = [];
  const bridge = new PhoneBridge({
    identity, log: silentLog, port: () => uiPort, phone: (fingerprint) => repo.byFingerprint(fingerprint),
    admit: (rows, key, claimedId) => admitByRow({ db, numbers, log: silentLog }, rows, key, claimedId, 'phone'),
    enrol: async (deviceId) => {
      enrols.push(deviceId);
      if (control.enrolFails > 0) { control.enrolFails--; throw new Error('This device has no number or company key here yet.'); }
      const record = repo.get(deviceId);
      if (!record?.publicKey) throw new Error('This phone is not in the devices list here.');
      return grantFor({ db, company, numbers: () => numbers, companyName }, record.publicKey, deviceId, phoneTokenHash(db, deviceId));
    },
  });
  const hellos: unknown[] = [];
  meeting = new Meeting({
    db, bus, log: silentLog, clock: systemClock, identity, mesh, timers: realTimers,
    phones: {
      accept: (tunnel: SocketLike, record: DeviceRecord) => bridge.accept(tapped(tunnel, hellos), record),
      acceptUnknown: (tunnel: SocketLike) => bridge.acceptUnknown(tapped(tunnel, hellos)),
      closeAll: () => bridge.closeAll(),
    },
    remote: { handle: (body, from) => remote.handle(body, from), wellKnown: () => remote.wellKnown(), kinds: REMOTE_KINDS },
    relayUrl: relay, findable: () => control.findable, port: () => undefined,
    company: { relay: () => company.relay(), onChange: (listener) => company.onChange(listener) },
  });
  meeting.start();
  company.ids(); // My ID is worked out asynchronously
  const running = meeting;
  let stopped = false;
  return {
    identity, company, numbers, remote, pwa, meeting: running, repo, hellos, enrols, control,
    stop: () => { if (stopped) return; stopped = true; running.stop(); bridge.closeAll(); remote.stop(); company.stop(); mesh.close(); },
  };
}
