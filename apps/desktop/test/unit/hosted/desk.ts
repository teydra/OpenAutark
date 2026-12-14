// Test rig for the iPhone web app against a real PC of a company (identity-sync P5): the PC's identity, mesh, numbers
// (company/fake-numbers.ts, or real numbers for member phones), Company (it makes the company key: its user is the CEO – or, `setUp: false`, it joins one
// through the meeting server with remote.connect), RemoteService accepting the phone through PwaService.pairPhone,
// PhoneBridge with the phones island (identity-sync P8: the frames on a real RPC server – session.info, phone.pcs,
// phone.forget and the interface files phone.ui/phone.uiPiece of a tiny UI –, a phone it does not know by its signed row –
// company/trust.ts – and {t:'enrol'} through remote/accept.ts grantFor) and Meeting on the real meeting server (protocol 2 with its certificate, so it is
// found under the Company ID and My ID). The phone tunnels the PC accepts are tapped: `hellos` holds the first text
// frame of each (the phone's hello).
// Owns: these fixtures. Never: assertions.

import { createHash } from 'node:crypto';
import { Company } from '../../../src/runtime/company/index.ts';
import { admitByRow } from '../../../src/runtime/company/trust.ts';
import type { SocketLike } from '../../../src/runtime/devices/channel.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh, type Timers } from '../../../src/runtime/devices/mesh.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { PhoneBridge } from '../../../src/runtime/devices/rendezvous/phone.ts';
import { Meeting, type MeetingDeps } from '../../../src/runtime/devices/rendezvous/service.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { grantFor } from '../../../src/runtime/remote/accept.ts';
import { PhoneLinks, phoneScope } from '../../../src/runtime/devices/phones/index.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as phoneUse } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { register as uiFiles, type UiFilesApi } from '../../../src/runtime/rpc/handlers/ui-files.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RpcExtras } from '../../../src/runtime/rpc/extras.ts';
import { REMOTE_KINDS, RemoteService } from '../../../src/runtime/remote/service.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { fromUtf8 } from '../../../src/shared/bytes.ts';
import { createNumbers, type Numbers } from '../../../src/runtime/numbers/index.ts';
import { FakeNumbers } from '../company/fake-numbers.ts';
import { fakeHost, memoryDb, recordingBus, silentLog } from '../devices/fakes.ts';

export const realTimers: Timers = { set: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) };

/** The device's UI folder (identity-sync P8: read over the link with phone.ui / phone.uiPiece): index.html with the hosted marker, main.js, main.css. */
export async function pcUi(_t?: unknown): Promise<UiFilesApi> {
  const files = new Map<string, Buffer>([
    ['index.html', Buffer.from('<!doctype html><meta name="autark-hosted" content="1"><link rel="stylesheet" href="main.css"><script type="module" src="main.js"></script><div id="app"></div>')],
    ['main.js', Buffer.from('export const ui = 1;\n'.repeat(80_000))], // more than one piece
    ['main.css', Buffer.from('body { color: black }')],
  ]);
  return {
    list: async () => Object.fromEntries([...files].map(([name, bytes]) => [name, createHash('sha256').update(bytes).digest('hex')])),
    piece: async (relative, offset) => {
      const bytes = files.get(relative);
      return bytes ? { data: bytes.subarray(offset, offset + 1024 * 1024).toString('base64'), size: bytes.length } : undefined;
    },
  };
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

interface DeskOptions {
  setUp?: boolean;
  socket?: MeetingDeps['socket'];
  /** Supply real handlers and services. Member phones need the user number assigned at Accept. */
  memberHandlers?(services: RuntimeServices, numbers: Numbers): HandlerTable;
}

export async function desk(relay: () => string, ui: UiFilesApi, name = 'Desk', options: DeskOptions = {}) {
  const db = memoryDb();
  const { bus } = recordingBus();
  const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock: systemClock, name });
  const mesh = new DeviceMesh({ db, identity, clock: systemClock, log: silentLog, bus, timers: realTimers, dial: async () => { throw new Error('no direct path'); } });
  const numbers = options.memberHandlers ? createNumbers({ db, clock: systemClock }) : new FakeNumbers(db, 'Owner');
  const company = new Company({
    db, host: fakeHost(), clock: systemClock, log: silentLog, bus, identity, numbers: () => numbers, setUp: () => options.setUp ?? true,
    mesh: { register: (method, handler, kinds) => mesh.register(method, handler, kinds), call: (id, method, params) => mesh.call(id, method, params), online: (id) => mesh.online(id) },
    removeHere: () => undefined,
  });
  await company.start();
  const settings = { get: () => ({ pwa: { enabled: false, bind: 'localhost' } }), update: () => undefined } as never;
  const push = { subscribedDevices: () => new Set<string>(), publicKey: async () => 'key', removeDevice: () => undefined } as never;
  const pwa = new PwaService({ db, clock: systemClock, bus, log: silentLog, settings, push, port: () => 1, qr: async () => '', serveStatus: async () => undefined, interfaces: () => ({}) });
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
  // P8: the phone's frames on a real RPC server with the scope its row gives
  const services = { db, bus, log: silentLog, clock: systemClock } as unknown as RuntimeServices;
  const table = options.memberHandlers?.(services, numbers) ?? new HandlerTable();
  if (!options.memberHandlers) {
    phoneUse(table);
    uiFiles(table);
    table.add('session.info', { agent: 'open', params: { type: 'object', properties: {} } }, (_params, ctx) => ({ scope: ctx.scope.kind }) as never);
  }
  const rpc = new RpcServer({ services: () => services, extras: () => ({ pwa, ui }) as unknown as RpcExtras, table, log: silentLog });
  const links = new PhoneLinks({ rpc, scope: (deviceId) => phoneScope({ db, numbers: () => numbers }, deviceId), bus, log: silentLog });
  const bridge = new PhoneBridge({
    identity, log: silentLog, links, phone: (fingerprint) => repo.byFingerprint(fingerprint),
    admit: (rows, key, claimedId) => admitByRow({ db, numbers, log: silentLog }, rows, key, claimedId, 'phone'),
    enrol: async (deviceId) => {
      enrols.push(deviceId);
      if (control.enrolFails > 0) { control.enrolFails--; throw new Error('This device has no number or company key here yet.'); }
      const record = repo.get(deviceId);
      if (!record?.publicKey) throw new Error('This phone is not in the devices list here.');
      return grantFor({ db, company, numbers: () => numbers, companyName }, record.publicKey, deviceId);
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
    relayUrl: relay, socket: options.socket, findable: () => control.findable, port: () => undefined,
    company: { relay: () => company.relay(), onChange: (listener) => company.onChange(listener) },
  });
  meeting.start();
  company.ids(); // My ID is worked out asynchronously
  const running = meeting;
  let stopped = false;
  return {
    identity, company, numbers, remote, pwa, meeting: running, repo, hellos, enrols, control, links,
    stop: () => { if (stopped) return; stopped = true; running.stop(); bridge.closeAll(); links.closeAll(); rpc.close(); remote.stop(); company.stop(); mesh.close(); },
  };
}
