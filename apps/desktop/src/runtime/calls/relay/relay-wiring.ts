// The meeting relay in this runtime: this PC as a relay (relay-host.ts), the desk of the calls it holds (relay-desk.ts), and
// the one method 'calls.relay' between the PCs of the company, over their own linked and encrypted connection:
//   login            – to the PC that holds the call: the logins of a device in it, and of the guests that device let in.
//   offer, hold, end – to a PC that may relay: would it, these are the meeting's logins, the meeting is over. With `link`
//                      the same for two devices that find no direct way to each other (devices/pass.ts).
// Only linked PCs reach it, and this company's database links only this company's PCs: another company on this same PC has
// a runtime, links and a relay of its own.
// Owns: that wiring and the window's question (calls.pcRelay). Never: a port, a login or a choice of its own.

import type { PhonePass, PhonePassAsk } from '../../../shared/api/methods-phone.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { callDevices, callHolder, callState } from '../../../shared/model/call.ts';
import type { MediaRelayAnswer } from '../../../shared/model/media-relay.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { watchNetwork } from '../../devices/net-change.ts';
import { EVERY_LINK } from '../../devices/mesh-methods.ts';
import { PassDesk, PhonePasses, type Passage } from '../../devices/pass.ts';
import { removedHere } from '../../devices/removed-here.ts';
import { hasRelayPhone } from '../../devices/rendezvous/phone.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { links } from '../../devices/sync/home.ts';
import { hasLinkedPc } from '../../http/peer-server.ts';
import { Pinhole } from '../../http/pinhole.ts';
import { PortMap, unreachableIp } from '../../http/portmap.ts';
import { KvRepo } from '../../store/kv.ts';
import type { CallLog } from '../call-log.ts';
import { callRecordOf, quiet, thisPc } from '../call-row.ts';
import type { Rings } from '../ring.ts';
import { firewallAsksNobody } from './firewall.ts';
import { RelayDesk, type LoginAsk, type RelayOp } from './relay-desk.ts';
import { RELAY_LEASE_S, RelayHost, type Proof } from './relay-host.ts';
import { RelayProcess, relayProgram } from './relay-process.ts';
import type { Word } from './turn.ts';

const METHOD = 'calls.relay';
/** The PC that holds the call may have to open a relay first. */
const LOGIN_MS = 25_000;
/** So long after the start the firewall's rules are read ahead of the first meeting, and the port opens if somebody may need it. */
export const READ_AHEAD_MS = 20_000;

interface Parts { host: RelayHost; desk: RelayDesk; pass: PassDesk; phones: PhonePasses; log: CallLog; rings: Rings; guests: (awaited: boolean) => void; stop: () => void }
const wired = new WeakMap<object, Parts>();

/** The address a test profile relays at; without one it never relays, so that no test opens a port or asks a router. */
const testAddress = (): string | undefined => (process.env.WORKFORCE_TEST_DATA ? process.env.WORKFORCE_TEST_RELAY || undefined : undefined);
/** Runtimes whose process opens no port to others, whatever the setting says (the headless CLI's `--peer off` or `self`). */
const shut = new WeakSet<object>();
export const keepRelayShut = (services: object): void => { shut.add(services); };
const mayRelay = (s: RuntimeServices): boolean => {
  if (shut.has(s)) return false;
  if (process.env.WORKFORCE_TEST_DATA && !testAddress()) return false;
  if (removedHere(s.db)) return false; // it carries no meeting of a company it is not in
  const { peer, meetingRelay } = s.settings.get().devices;
  return peer === 'lan' && meetingRelay !== false && relayProgram() !== undefined;
};

/** Another device is linked, online or not: the peer listener's own rule (devices/connect.ts). */
const anotherDevice = (s: RuntimeServices): boolean => quiet(() => { const all = new DevicesRepo(s.db).list(); return hasLinkedPc(all) || hasRelayPhone(all); }, false);

/** The router lets the peer listener through already: its outside address is among this PC's own. */
const mapped = (s: RuntimeServices): boolean => quiet(() => (s.devices.self().addresses ?? []).some((url) => {
  const { hostname } = new URL(url);
  return /^\d+(?:\.\d+){3}$/.test(hostname) && !unreachableIp(hostname);
}), false);

function relayHost(s: RuntimeServices, wanted: () => boolean, firewall?: () => Promise<boolean>): RelayHost {
  const kv = new KvRepo(s.db);
  const address = testAddress();
  return new RelayHost({
    log: () => s.log,
    enabled: () => mayRelay(s),
    wanted,
    firewall: firewall ?? (address ? () => Promise.resolve(true) : firewallAsksNobody()),
    start: (events) => new RelayProcess(events),
    portmap: (protocol) => new PortMap({ log: () => s.log, lease: RELAY_LEASE_S, protocol, title: 'Autark meeting', spare: 4 }),
    pinhole: (protocol) => new Pinhole({ log: () => s.log, lease: RELAY_LEASE_S, protocol }),
    mapped: () => mapped(s),
    proof: { get: () => kv.get<Proof>('calls', 'relay-proof'), set: (proof) => kv.set('calls', 'relay-proof', proof, s.clock.now()) },
    ...(address ? { testAddress: address } : {}),
  });
}

/** This PC, then the CEOs', then the employees', as far as they are online. */
function pcsNow(s: RuntimeServices): string[] {
  const pc = thisPc(s);
  const linked = quiet(() => links(s.db), []).filter(({ record }) => s.devices.online(record.id));
  return [...(pc ? [pc] : []), ...linked.filter(({ link }) => link.kind !== 'employee').map(({ record }) => record.id), ...linked.filter(({ link }) => link.kind === 'employee').map(({ record }) => record.id)];
}

/** The devices with a connection of their own in the call this PC holds. */
function legsHere(s: RuntimeServices, conversationId: string, callId: string): string[] | undefined {
  const record = callRecordOf(s, conversationId, callId);
  if (!record || record.pc !== thisPc(s) || callState(record, s.clock.now()) !== 'running') return undefined;
  return callDevices(record).filter((device) => device.pc && device.participant.startsWith('device:')).map(callHolder);
}

interface Asked { op?: unknown; conversationId?: unknown; callId?: unknown; leg?: unknown; guests?: unknown; meeting?: unknown; words?: unknown; link?: unknown }
const isWord = (word: unknown): word is Word => typeof (word as Word | null)?.name === 'string' && typeof (word as Word).word === 'string';

/** 'calls.relay' from a linked PC, or from this one. */
async function serve(s: RuntimeServices, { host, desk }: Parts, params: unknown, from: string): Promise<unknown> {
  const o = (params ?? {}) as Asked;
  if (o.op === 'offer') return host.offer();
  if (o.op === 'hold' && typeof o.meeting === 'string' && Array.isArray(o.words) && o.words.every(isWord)) return host.hold(from, o.meeting, o.words.map(({ name, word }) => ({ name, word })), o.link === true);
  if (o.op === 'end' && typeof o.meeting === 'string') { await host.end(from, o.meeting); return { ok: true }; }
  if (o.op !== 'login' || typeof o.conversationId !== 'string' || typeof o.callId !== 'string' || typeof o.leg !== 'string') throw new WorkforceError('bad_request', 'Not a question for the meeting relay.');
  if (!o.leg.startsWith(`${from}/`)) throw new WorkforceError('forbidden', 'A PC asks for its own devices only.');
  const guests = Array.isArray(o.guests) ? o.guests.filter((guest): guest is string => typeof guest === 'string') : undefined;
  return await desk.login({ conversationId: o.conversationId, callId: o.callId, leg: o.leg, ...(guests ? { guests } : {}) }) ?? { none: true };
}

/** `firewall`: a test's own answer for firewall.ts. */
export function wireMeetingRelay(s: RuntimeServices, { log, rings, firewall }: { log: CallLog; rings: Rings; firewall?: () => Promise<boolean> }): void {
  let awaited = false; // a running meeting's link is open to guests
  const wanted = () => awaited || anotherDevice(s);
  const host = relayHost(s, wanted, firewall);
  let before = wanted();
  const look = () => { const now = wanted(); if (now !== before) { before = now; void host.look().catch(() => undefined); } };
  const ask = (pc: string, op: RelayOp, params: object, ms: number) => Promise.resolve().then(() => s.devices.call(pc, METHOD, { op, ...params }, undefined, ms));
  const desk = new RelayDesk({ log: () => s.log, now: () => s.clock.now(), pcs: () => pcsNow(s), ask, legs: (conversationId, callId) => legsHere(s, conversationId, callId) });
  const pass = new PassDesk({ log: () => s.log, now: () => s.clock.now(), self: () => thisPc(s), pcs: () => pcsNow(s), ask });
  const phones = new PhonePasses(() => pass.get(false, false));
  const offEnd = log.onEnd((_conversationId, callId) => { void desk.end(callId); });
  const offNet = watchNetwork(() => { void host.networkChanged(); });
  // Reading the firewall's rules took up to 17 seconds on a busy PC (25.12.2026). Asked for the first time by a guest who
  // needs the relay, that guest sat there without a sound for so long; read before, the answer is there.
  // It asks this PC only, never the network.
  const ahead = () => { void host.offer().catch(() => undefined); };
  const early = setTimeout(() => { void host.offer().then(() => host.keepOpen()).catch(() => undefined); }, READ_AHEAD_MS);
  early.unref?.();
  const offStart = log.onStart(ahead); // a no is read again after a while (firewall.ts)
  const offDevices = s.bus.on('device.upserted', look);
  const parts: Parts = { host, desk, pass, phones, log, rings, guests: (on) => { awaited = on; look(); }, stop: () => { clearTimeout(early); offDevices(); offStart(); offEnd(); offNet(); desk.stop(); phones.stop(); pass.stop(); void host.stop(); } };
  wired.set(s, parts);
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds?: readonly string[]) => void } | undefined;
  if (typeof mesh?.register === 'function') mesh.register(METHOD, (params, from) => serve(s, parts, params, from), EVERY_LINK);
}

/** This PC passes the sound of a meeting on, also one that another PC holds. */
export const relaysMeeting = (services: object): boolean => (wired.get(services)?.host.running ?? 0) > 0;

/** A running meeting's link is open to guests here, or none is any more: for them the port is open before the first one needs it. */
export const relayForGuests = (services: object, awaited: boolean): void => wired.get(services)?.guests(awaited);

/** Two logins at a PC of the company that passes on, for two devices that found no direct way (undefined: no PC can now). Whoever asks ends it. `guest`: for a meeting's guest. */
export const passThrough = (services: object, guest = false): Promise<Passage | undefined> => wired.get(services)?.pass.get(guest) ?? Promise.resolve(undefined);

/** The same for a phone of this PC that asks (`phone.pass`). */
export const passForPhone = (services: object, phone: string, ask: PhonePassAsk): Promise<PhonePass> => wired.get(services)?.phones.ask(phone, ask) ?? Promise.resolve({});

export function stopMeetingRelay(services: object): void { wired.get(services)?.stop(); wired.delete(services); }

/** The call the device `key` of this PC is in, and the PC that holds it. */
function callOf(s: RuntimeServices, { log, rings }: Parts, key: string): { conversationId: string; callId: string; pc: string } | undefined {
  for (const { conversationId, callId, state } of rings.live().reverse()) {
    if (state !== 'running' || !log.live(conversationId, callId, key)) continue;
    const pc = callRecordOf(s, conversationId, callId)?.pc;
    if (pc) return { conversationId, callId, pc };
  }
  return undefined;
}

/** Only a company PC may supply a login, and only for a live call. Otherwise the window uses direct ICE alone. */
export async function relayLogin(s: RuntimeServices, key: string, guests: readonly string[] | undefined): Promise<MediaRelayAnswer> {
  const parts = wired.get(s);
  const pc = thisPc(s);
  const call = parts && pc ? callOf(s, parts, key) : undefined;
  if (parts && call) {
    const ask: LoginAsk = { conversationId: call.conversationId, callId: call.callId, leg: callHolder({ pc, participant: `device:${key}` }), ...(guests ? { guests } : {}) };
    const answer = call.pc === pc ? await parts.desk.login(ask)
      : await Promise.resolve().then(() => s.devices.call(call.pc, METHOD, { op: 'login', ...ask }, undefined, LOGIN_MS)).catch(() => undefined) as MediaRelayAnswer | undefined;
    if (answer?.pcRelay === true && answer.servers?.length) return answer;
  }
  throw new WorkforceError('unavailable', 'No relay for this call now.');
}
