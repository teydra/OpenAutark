// The devices part of the composition (called once by compose/network.ts): phone access and web push (pwa/*), the
// company island (runtime/company: the company key, certificates, trust by the devices list, removals – company/compose.ts),
// pairing devices to the company (remote/*: one field "Enter a code" – a Company ID or My ID –, this network first, then
// the meeting server; the same 4-digit code on both screens; Accept names the device and its person), the meeting server
// (rendezvous/service.ts, protocol 2: presence by company), the peer listener other PCs dial (http/peer-server.ts, with
// the router's port mapping – http/portmap.ts), the read-clear of phone notices (pwa/read-clear.ts), and the device tools
// with their peer handlers (computer, browser, phone, devices.connect).
// B-080: the agent's own browser also reads one page for web.fetch when a site turns the direct fetch away as a bot
// (services.browserRead, browser/read-page.ts).
// Phones pair like PCs (the one flow, device kind 'phone'); phone.* tools drive ADB phones and the Android app's phone use
// (phone/drivers.ts, phone/app-driver.ts) alike; services.phones tells the rest of the runtime whether an app phone is
// attached and its phone use on (contracts/phones.ts). A phone unknown here that shows its signed row is taken (P5), and a
// phone paired before re-enrols at its first link ({t:'enrol'} on its channel: remote/accept.ts grantFor).
// B-084: host 'online' nudges the meeting server too; a request's notice opens Settings › Devices (connect-signals.ts).
// identity-sync P1 (30.11.2026): a change of this PC's addresses does more (net-change.ts) – sockets on a vanished address end.
// F29 stage 1: the phone bridge also takes the phone app's direct socket on the peer listener (/peer/phone), which stays
// open while a phone app is linked; a phone has no other way than that socket or its tunnel (02.12.2026: no WebRTC on phones).
// identity-sync P8: every phone channel serves the one frame set through the phones island (devices/phones: one RPC
// connection per phone with the scope its row gives, no token; devices.call reaches a linked phone, mesh.setPhones).
// Owner's addendum 22.11.2026: a company exists once its first run is done (settings.onboarding.step 'done') – before,
// this PC is not findable and shows no codes; its own request still runs, and once that is accepted the first run is done
// (finishFirstRun). Review 22.11.2026 (L6): once done, a kv mark keeps it a company.
// Settings read here (all in settings.json, changed by the AI – skill app-settings): devices.peer,
// devices.peerPort, devices.findable, devices.relay (the meeting server), devices.rtc and devices.stun, pwa.bind.
// Owns: this wiring. Never: business logic.
import type { RuntimeServices } from '../contracts.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { keepWakeFile } from './wake-keeper.ts';
import { connectNotice, nudgesMeeting } from './connect-signals.ts';
import { localGone, watchNetwork } from './net-change.ts';
import { cutSockets } from '../http/keepalive.ts';
import { createCompany } from '../company/compose.ts';
import { admitByRow } from '../company/trust.ts';
import type { Company } from '../company/index.ts';
import { grantFor } from '../remote/accept.ts';
import { KvRepo } from '../store/kv.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import type { PairingHttp, RpcAttach } from '../http/types.ts';
import { LINKING_WINDOW_MS, PeerServer, hasLinkedPc, rememberedPeerPort, type PeerMode } from '../http/peer-server.ts';
import { PortMap } from '../http/portmap.ts';
import { PushService } from '../pwa/push.ts';
import { pushPeopleMessages } from '../pwa/person-push.ts';
import { startReadClear } from '../pwa/read-clear.ts';
import { PwaService } from '../pwa/service.ts';
import { VapidKeys } from '../pwa/vapid.ts';
import { qrDataUrl } from '../pwa/qr.ts';
import { REMOTE_KINDS, RemoteService } from '../remote/service.ts';
import type { ComputerService } from '../computer/service.ts';
import type { BrowserService } from '../browser/service.ts';
import { browserReader } from '../browser/read-page.ts';
import { AdbPhone, adbOverride, type AdbDeps } from '../phone/adb.ts';
import '../contracts/phones.ts';
import { AppPhones } from '../phone/app-driver.ts';
import { lineDeps } from '../phone/bubble-input.ts';
import { mergedPhones } from '../phone/drivers.ts';
import { DiscoveryResponder, discover, loopbackOnly } from './discovery.ts';
import type { DeviceIdentity } from './identity.ts';
import type { DeviceMesh } from './mesh.ts';
import { fail } from './pair-proof.ts';
import { Meeting, RELAY_PREFIX } from './rendezvous/service.ts';
import { PhoneBridge, hasRelayPhone } from './rendezvous/phone.ts';
import { PhoneLinks, phoneScope } from './phones/index.ts';
import { rtcStun } from './rendezvous/rtc.ts';
import { DevicesRepo, publicDevice } from './repo.ts';
import { meetingAddress } from './meeting-address.ts';
import { canWelcome, welcomeMember } from '../org/member-welcome.ts';

import { deviceTools, localCaps, registerDeviceHandlers } from './tools.ts';

export interface DevicesInput {
  s: RuntimeServices;
  identity: DeviceIdentity;
  mesh: DeviceMesh;
  computer: ComputerService;
  browser: BrowserService;
  /** adb lookup (core.supervisor, core.finder). */
  adb: Pick<AdbDeps, 'supervisor' | 'finder'>;
  /** The runtime HTTP server's port once it listens (web push, the phone access state). */
  port(): number;
  /** identity-sync P8: the RPC server a linked phone's calls run on (devices/phones). */
  rpc(): RpcAttach;
  /** Peer listener mode of this process (the headless CLI's `--peer`); default settings.devices.peer. */
  peerMode?: PeerMode;
}

export interface Devices {
  pwa: PwaService;
  push: PushService;
  /** The company island: key, codes, certificates, removals, communication only (runtime/company). */
  company: Company;
  /** Pairing devices – PCs and phones – to the company (one flow, two codes). */
  remote: RemoteService;
  meeting: Meeting;
  /** The listener other PCs dial (started by main.ts, closed on shutdown). */
  peer: PeerServer;
  /** What /peer/pair and /.well-known/workforce serve (the HTTP server and the peer listener). */
  http: PairingHttp;
  /** What this PC offers linked PCs (computer use, browser), announced once at start. */
  announceCaps(): Promise<void>;
  /** Shutdown: the meeting server connection and the LAN answers end. */
  stop(): void;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

/** POST JSON to `<address>/peer/pair` (a pairing request step). */
async function postJson(address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown> {
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const response = await fetch(new URL('/peer/pair', address), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body), redirect: 'error', signal });
  return response.json();
}

/**
 * F09, 03.12.2026: the name this company gave itself (profile.company) – what a grant, a hello and a request carry as its
 * name, or '' where it has none. Never the person's name and never this folder ("company-3"): an employee's PC kept those
 * as its employer's name. Lists and the head say "Company 3" for such a company (shared/model/companies.ts companyLabel).
 */
export function companyName(s: Pick<RuntimeServices, 'settings'>): string {
  return explicitCompanyName(s.settings.get().profile?.company);
}

/**
 * This device joined a company (remote/grant.ts): the company's own name becomes this folder's (profile.company) where
 * it has no real name yet, and the name proposed for my person fills an empty profile.name; the first run is done. A name
 * that is set stays (it is the person's or the company's own); an empty name, or the folder name an older sender put
 * there, changes nothing. An older "company-3" left in profile.company counts as no name and is replaced.
 */
export function joinedCompany(s: Pick<RuntimeServices, 'settings' | 'db'>, company: string, person?: string): void {
  const named = explicitCompanyName(company);
  if (named && !explicitCompanyName(s.settings.get().profile?.company)) s.settings.update({ profile: { company: named } });
  finishFirstRun(s, person);
}

const COMPANY = { ns: 'company.state', key: 'setUp' } as const;

/**
 * Eine-ID addendum: this folder is a company once its first run was done – a mark kept from the first time the step read
 * 'done' (review L6: "Set up team again" opens the first run, the IDs and requests stay).
 */
export function isSetUp(s: Pick<RuntimeServices, 'settings' | 'db'>): boolean {
  const kv = new KvRepo(s.db);
  try { if (kv.get(COMPANY.ns, COMPANY.key) === true) return true; } catch { /* read the step */ }
  if (s.settings.get().onboarding?.step !== 'done') return false;
  try { kv.set(COMPANY.ns, COMPANY.key, true, Date.now()); } catch { /* the step stands for it */ }
  return true;
}

/** Other PCs find and ask this PC only while requests are on, the listener may open, and the company exists. */
export function findableNow(s: Pick<RuntimeServices, 'settings' | 'db'>, peer: PeerMode): boolean {
  return s.settings.get().devices.findable !== false && peer !== 'off' && isSetUp(s);
}

/**
 * My own request was accepted and linked: the first run is done (the one place for Settings, the first-run card and
 * devices.connect). Fest 22.11.2026: `name` – the name I joined with as a new member – is this PC's person's name where
 * none is set yet (an employee's PC named its company after the person's folder before: "company-3").
 */
export function finishFirstRun(s: Pick<RuntimeServices, 'settings' | 'db'>, name?: string): void {
  const own = name?.trim().slice(0, 80);
  if (own && !s.settings.get().profile?.name?.trim()) s.settings.update({ profile: { name: own } });
  if (s.settings.get().onboarding?.step !== 'done') s.settings.update({ onboarding: { completed: true, step: 'done' } });
  isSetUp(s); // the mark
}

/** B-078 (D15): an employee's PC accepted here – the personal manager's one wake about that person (idempotent per person). */
function welcomeEmployee(s: RuntimeServices, personId: string): void {
  const person = s.people?.get(personId);
  if (!person || person.owner || person.status === 'revoked' || !canWelcome(s)) return;
  welcomeMember(s, { id: personId, label: s.people!.label(person) });
}

export function createDevices(input: DevicesInput): Devices {
  const { s, mesh, identity } = input;
  let vapid: Promise<VapidKeys> | undefined;
  const push = new PushService({
    db: s.db, clock: s.clock, log: s.log,
    vapid: () => (vapid ??= VapidKeys.load({ db: s.db, host: s.host, clock: s.clock, log: s.log }).catch((error: unknown) => {
      s.log.warn('web-push key unavailable');
      throw error;
    })),
  });
  const pwa = new PwaService({ db: s.db, clock: s.clock, bus: s.bus, log: s.log, settings: s.settings, push, port: input.port, qr: qrDataUrl });
  s.notifications.addChannel?.((message) => { void pwa.pushNotify(message).catch((error) => s.log.warn('web push failed', { error: String(error) })); });
  const offPeoplePush = pushPeopleMessages(s, push); // employees' devices: a new message in a chat they are in
  const offReadClear = startReadClear(s); // B-078: a chat read anywhere closes its notice on every phone

  const peerMode = (): PeerMode => input.peerMode ?? s.settings.get().devices.peer;
  const findable = () => findableNow(s, peerMode());
  const responder = new DiscoveryResponder();
  let meeting: Meeting | undefined;
  let peer: PeerServer | undefined;
  const post = (address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }) =>
    address.startsWith(RELAY_PREFIX) && meeting ? meeting.post(address, body, options) : postJson(address, body, options);
  const notify = (view: RemoteIncoming) => s.notifications.notify(connectNotice(view));
  const company = createCompany({ s, identity, mesh, setUp: () => isSetUp(s), removePhone: (deviceId) => { void pwa.revoke(deviceId); } });
  const remote = new RemoteService({
    db: s.db, identity, clock: s.clock, bus: s.bus, log: s.log, company, numbers: () => s.numbers, mesh, findable, post, responder, notify,
    // 11.12.2026: LAN answers only while the peer listener is open; looking at the codes opens it for a while (Windows Firewall)
    lanOpen: () => peer?.state().status === 'open', linkingWindow: () => peer?.holdFor(LINKING_WINDOW_MS),
    addPhone: (phone) => pwa.pairPhone(phone), twins: (name) => pwa.twinsOf(name),
    linked: (note) => s.notifications.notify({ kind: 'important', ...note }),
    companyName: () => companyName(s),
    joinedCompany: (name, person) => joinedCompany(s, name, person),
    joinedPc: (personId, device) => {
      try { s.people?.joinedWith(personId, device); }
      catch (error) { s.log.warn('accepted PC: its person is not marked as joined', { error: String(error) }); }
    },
    createPerson: (person) => {
      if (!s.people) throw new WorkforceError('unavailable', 'People cannot be added on this device.');
      const id = s.people.save(person).id;
      welcomeEmployee(s, id); // B-078 (D15): the personal manager's one wake about that person
      return id;
    },
    lan: () => discover({ self: identity.deviceId }),
    meeting: (code, signal) => meeting?.find(code, signal) ?? Promise.resolve([]),
    holdListener: () => peer?.hold().catch(() => undefined) ?? Promise.resolve(undefined),
    peerPort: () => peer?.port(),
  });
  const http: PairingHttp = {
    wellKnown: () => remote.wellKnown(),
    handle: async (body, from) => {
      const kind = (body as { kind?: unknown } | null)?.kind;
      return typeof kind === 'string' && REMOTE_KINDS.has(kind) ? remote.handle(body as Record<string, unknown>, from) : fail('bad_request', 'Unknown request.');
    },
  };
  const devicesRepo = new DevicesRepo(s.db);
  // P8: a phone's channel serves the one frame set with the scope its row gives (devices/phones), and devices.call reaches it
  const links = new PhoneLinks({ rpc: { attach: (connection, scope) => input.rpc().attach(connection, scope) }, scope: (deviceId) => phoneScope({ db: s.db, numbers: () => s.numbers }, deviceId), bus: s.bus, log: s.log });
  mesh.setPhones(links);
  // A phone's row says whether it is linked here (as a PC's does): the devices list shows it, and the sync hears it (device.upserted)
  const offLinks = links.onChange((deviceId, online) => {
    const next = devicesRepo.seen(deviceId, online ? 'online' : 'offline', s.clock.now());
    if (next && !next.revokedAt) mesh.emit(deviceId); // as every row goes out: with its user's name (mesh view)
  });
  const bridge = new PhoneBridge({
    identity, log: s.log, links, phone: (fingerprint) => devicesRepo.byFingerprint(fingerprint), version: () => devicesRepo.get(identity.deviceId)?.caps.version,
    // P5: a phone unknown here, by its signed row; a phone paired before asks for its certificate at its first link
    admit: async (rows, key, claimedId) => (s.numbers ? admitByRow({ db: s.db, numbers: s.numbers, log: s.log }, rows, key, claimedId, 'phone') : false),
    enrol: async (deviceId) => {
      const record = devicesRepo.get(deviceId);
      if (!record?.publicKey) throw new WorkforceError('not_found', 'This phone is not in the devices list here.');
      return grantFor({ db: s.db, company, numbers: () => s.numbers, companyName: () => companyName(s) }, record.publicKey, deviceId);
    },
  });
  const listener = new PeerServer({
    pairing: http, mesh, phones: bridge, log: () => s.log, bus: s.bus, remember: rememberedPeerPort(() => s),
    config: () => ({ mode: peerMode(), port: s.settings.get().devices.peerPort }),
    linked: () => hasLinkedPc(mesh.list()) || hasRelayPhone(devicesRepo.list({ kinds: ['phone'] })), // F29: my phone's direct socket
    // B-078: the home router maps the peer port while it listens (a test profile never touches the router)
    ...(process.env.WORKFORCE_TEST_DATA || process.env.WORKFORCE_FAKE_ENGINE === '1' ? {} : { portmap: new PortMap({ log: () => s.log }) }),
    // A test profile's listener stays on this PC (no Windows Firewall question on a shared screen) and says so: it
    // advertises the loopback address it listens on, not this PC's LAN addresses (another Autark may hold that port there).
    ...(loopbackOnly() ? { hosts: () => ['127.0.0.1'], advertise: (port: number) => [`http://127.0.0.1:${port}`] } : {}),
  });
  peer = listener;
  const meet = new Meeting({
    db: s.db, bus: s.bus, log: s.log, clock: s.clock, identity, mesh,
    remote: { handle: (body, from) => remote.handle(body, from), wellKnown: () => remote.wellKnown(), kinds: REMOTE_KINDS },
    relayUrl: () => meetingAddress(s.settings.get().devices.relay),
    findable,
    port: () => listener.port(),
    phones: bridge,
    company: { relay: () => company.relay(), onChange: (listener) => company.onChange(listener) }, // P5: protocol 2
    stun: () => rtcStun(s.settings.get().devices), // 18.11.2026: PC ↔ PC over WebRTC too (rendezvous/pc-rtc.ts)
  });
  meeting = meet;
  listener.onChange((state) => { mesh.updateSelf({ addresses: state.addresses }); remote.refresh(); meet.portChanged(); });
  const offSettings = s.bus.on('settings.updated', () => remote.refresh());
  const offPower = s.host.onPower((event) => { if (nudgesMeeting(event)) meet.nudge(); });
  // identity-sync P1 (30.11.2026): a new address (Wi-Fi → cable) without an offline phase – the mesh marks its live links
  // first (a close now gets its retry on either side), then the sockets on an address that left end, the meeting-server
  // connection is cut or probed, and the linked PCs hear the new addresses.
  const offNet = watchNetwork(() => {
    mesh.reconnect();
    const cut = cutSockets(localGone);
    meet.networkChanged();
    void listener.refresh().then(() => { mesh.updateSelf({ addresses: listener.state().addresses }); });
    s.log.info('network addresses changed', { cut });
  });
  meet.start();
  mesh.setWaker(meet.relay); // 19.11.2026: a wake to an own PC's helper goes through this meeting-server connection (devices/wake.ts)
  const offWakeFile = keepWakeFile({ s }); // 0.3.19: wake.json stays current while the app runs, so a helper after a hard end finds it
  remote.refresh();

  // Hands, eyes and the phone for agents (executed here or on a linked PC).
  const appPhones = new AppPhones({ bus: s.bus, devices: () => s.devices.list(), lines: lineDeps(() => s) });
  // The ADB phones attached here changed (seen whenever adb runs – no tracking of its own): my other PCs hear it.
  const adbChanged = () => { void announceCaps().catch(() => undefined); };
  const phone = mergedPhones(new AdbPhone({ ...input.adb, log: s.log, ...adbOverride(), changed: adbChanged }), appPhones);
  s.phones = { useOf: (deviceId) => appPhones.useOf(deviceId), here: () => phone.here(), adbInstalled: () => phone.adbInstalled(), inputs: appPhones.inputs, notices: (deviceId, since, signal) => phone.notices(deviceId, since, { signal }) }; // phone use, the phones on this PC and adb here (contracts/phones.ts)
  for (const tool of deviceTools({ computer: input.computer, browser: input.browser, phone, link: { remote, meeting: meet } })) s.tools.register(tool);
  registerDeviceHandlers(mesh, { services: () => s, computer: input.computer });
  s.browserRead = browserReader(input.browser); // B-080: web.fetch's way past a bot check, in every mode

  const announceCaps = () => localCaps({ computer: input.computer, browser: input.browser, phone, version: s.host.app?.version }).then((caps) => { mesh.updateSelf({ caps }); }); // F25: with this PC's app version
  // A phone's app attaches here or leaves: my other PCs hear which PC holds it (their prompt names it, phone/linked.ts).
  const offPhones = s.bus.on('phoneUse.attached', () => { void announceCaps().catch(() => undefined); });
  // One look at start (adb only where it is installed): whether adb is here (phone.* can work then), and a phone on the
  // cable since before the start is named in the prompt.
  void phone.devices().then(() => announceCaps()).catch(() => undefined);

  return {
    pwa, push, company, remote, meeting: meet, peer: listener, http,
    announceCaps,
    stop: () => { offSettings(); offWakeFile(); offPower(); offNet(); offPeoplePush(); offReadClear(); offPhones(); appPhones.stop(); bridge.closeAll(); offLinks(); links.closeAll(); mesh.setPhones(undefined); mesh.setWaker(undefined); meet.stop(); remote.stop(); company.stop(); mesh.setCompany(undefined); responder.close(); },
  };
}
