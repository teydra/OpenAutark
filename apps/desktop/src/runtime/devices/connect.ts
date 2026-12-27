// The devices part of the composition (called once by compose/network.ts): phone access and web push (pwa/*), the
// company island (runtime/company: key, certificates, trust by the devices list, removals), pairing devices and phones
// to the company (remote/*: one "Enter a code" field, this network first, then the meeting server; the new device shows a
// code, typed on the one that accepts), the meeting server (rendezvous/service.ts), the peer listener other PCs and phone apps dial
// (http/peer-server.ts with portmap.ts; /peer/phone), the phones island (devices/phones: one RPC connection per phone
// with the scope its row gives), the device tools with their peer handlers, and the browser's page read for web.fetch.
// A company exists once its first run is done (settings.onboarding.step 'done', then kept by a kv mark); before, this
// PC is not findable and shows no codes, and its own accepted request finishes the first run.
// Settings read here (settings.json): devices.peer, .peerPort, .findable, .relay, .rtc and .stun, and pwa.bind.
// Owns: this wiring. Never: business logic.
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { keepWakeFile } from './wake-keeper.ts';
import { nudgesMeeting } from './connect-signals.ts';
import { startJoinNotices } from './join-notices.ts';
import { localGone, watchNetwork } from './net-change.ts';
import { phoneNets } from './phone-nets.ts';
import { cutSockets } from '../http/keepalive.ts';
import { createCompany, createLeaving } from '../company/compose.ts';
import type { Leaving } from '../company/leaving.ts';
import { parcelsDir, parcelsFor, phoneHeard } from '../company/parcels.ts';
import { admitByRow } from '../company/trust.ts';
import type { Company } from '../company/index.ts';
import { OwnRemovals } from '../company/own-removals.ts';
import { removedHere } from './removed-here.ts';
import { grantFor } from '../remote/accept.ts';
import { alreadyHere } from '../remote/already-here.ts';
import { KvRepo } from '../store/kv.ts';
import type { CompanyStart } from '../../shared/model/companies.ts';
import type { PairingHttp, RpcAttach } from '../http/types.ts';
import { Door } from '../http/door.ts';
import { LINKING_WINDOW_MS, PeerServer, hasLinkedPc, rememberedPeerPort, type PeerMode } from '../http/peer-server.ts';
import { OutsideAddress } from '../http/outside-address.ts';
import { Pinhole } from '../http/pinhole.ts';
import { peerPortMap } from '../http/portmap.ts';
import { PushService } from '../pwa/push.ts';
import { pushPeopleMessages } from '../pwa/person-push.ts';
import { startReadClear } from '../pwa/read-clear.ts';
import { PwaService } from '../pwa/service.ts';
import { VapidKeys } from '../pwa/vapid.ts';
import { qrDataUrl } from '../pwa/qr.ts';
import { REMOTE_KINDS, RemoteService } from '../remote/service.ts';
import { unpackedPath, type ComputerService } from '../computer/service.ts';
import type { BrowserService } from '../browser/service.ts';
import { browserReader } from '../browser/read-page.ts';
import type { Supervisor } from '../system/supervisor.ts';
import { AdbPhone, adbOverride, type AdbDeps } from '../phone/adb.ts';
import { adbServer } from '../phone/adb-server.ts';
import { adbHere, NO_ADB_HERE } from '../phone/adb-here.ts';
import '../contracts/phones.ts';
import { AppPhones } from '../phone/app-driver.ts';
import { lineDeps } from '../phone/bubble-input.ts';
import { mergedPhones } from '../phone/drivers.ts';
import { appShell, shellDoors } from '../phone/app-shell.ts';
import { promptOverAdb } from '../phone/prompt-over-adb.ts';
import { companySign, secondScreens } from '../phone/second-screen.ts';
import { DiscoveryResponder, discover } from './discovery.ts';
import { loopbackOnly } from '../root/test-network.ts';
import type { DeviceIdentity } from './identity.ts';
import { zoneToHand, zoneToTake } from './join-zone.ts';
import type { DeviceMesh } from './mesh.ts';
import { postPair } from './pair-post.ts';
import { fail } from './pair-proof.ts';
import { Meeting, RELAY_PREFIX } from './rendezvous/service.ts';
import { PhoneBridge, hasRelayPhone } from './rendezvous/phone.ts';
import { relayAddressFile } from './rendezvous/relay-dial.ts';
import { Courier } from './rendezvous/courier.ts';
import { PhoneLinks, phoneGone, phoneScope } from './phones/index.ts';
import { ownDevice } from './phones/whose.ts';
import { rtcStun } from './rendezvous/rtc.ts';
import { DevicesRepo } from './repo.ts';
import { endRemoved } from './removals.ts';
import { oneEntry } from './one-entry.ts';
import { CompanyCard } from './company-card.ts';
import type { DeviceMarks } from './marks.ts';
import { takeLists } from './sync/lists.ts';
import { running } from './sync/pull.ts';
import { meetingAddress } from './meeting-address.ts';
import { canWelcome, welcomeMember } from '../org/member-welcome.ts';
import { PersonTerms } from '../people/terms.ts';
import { modeOf } from '../security/policy.ts';
import { systemEnvironment } from '../settings/defaults.ts';
import { dropHandedCode, handedCode, madeToJoin } from '../root/profiles.ts';
import { AccountOffers } from '../remote/company-offers.ts';
import { RemoveElsewhere } from '../remote/remove-elsewhere.ts';
import { addingHere, proven, useByHand } from '../remote/profile-pc.ts';
import { PlanOffers } from '../remote/plan-offers.ts';

import { deviceTools, localCaps, registerDeviceHandlers } from './tools.ts';

export interface DevicesInput {
  s: RuntimeServices;
  identity: DeviceIdentity;
  mesh: DeviceMesh;
  computer: ComputerService;
  browser: BrowserService;
  /** adb lookup (core.supervisor, core.finder). */
  adb: Pick<AdbDeps, 'finder'> & { supervisor: Supervisor };
  /** The runtime HTTP server's port once it listens (web push, the phone access state). */
  port(): number;
  /** identity-sync P8: the RPC server a linked phone's calls run on (devices/phones). */
  rpc(): RpcAttach;
  /**
   * Peer listener mode of this process (the headless CLI's `--peer`); default settings.devices.peer. 'self' (23.12.2026): only
   * this device dials it – it listens on 127.0.0.1; others come through the meeting server, and a phone of the company also through
   * the port it asked for there, open for seconds (`door`).
   */
  peerMode?: PeerMode | 'self';
  /** 2.1.87: the meeting server of this process (the headless CLI's `--relay`, AUTARK_RELAY; '' = off); default settings.devices.relay. */
  relay?: string;
}

export interface Devices {
  pwa: PwaService;
  push: PushService;
  /** The company island: key, codes, certificates, removals, communication only (runtime/company). */
  company: Company & { /** Has this very PC removed by another one (company/remove-self.ts). */ removeSelf(): Promise<void> };
  /** 24.12.2026: which devices their own person took out; those come back with one tap (company/own-removals.ts). */
  ownRemovals: OwnRemovals;
  /** 21.12.2026: leaving the company on all my devices, and what a leave from elsewhere does here (company/leaving.ts). */
  leaving: Leaving;
  /** 22.12.2026: which device is behind a key, so that one device is one entry (devices/marks.ts). */
  marks: DeviceMarks;
  /** 23.12.2026: the companies the person has on their other devices, for "Add to this device" (remote/company-offers.ts). */
  offers: AccountOffers;
  /** 24.12.2026: a device the person removes here leaves their other companies on this PC too. */
  elsewhere: RemoveElsewhere;
  /** Pairing devices – PCs and phones – to the company (one flow, two codes). */
  remote: RemoteService;
  meeting: Meeting;
  /** The listener other PCs dial (started by main.ts, closed on shutdown). */
  peer: PeerServer;
  /** 24.12.2026: the port this runtime opens on a phone for another phone of the company (http/door.ts). */
  door: Door;
  /** What /peer/pair and /.well-known/workforce serve (the HTTP server and the peer listener). */
  http: PairingHttp;
  /** What this PC offers linked PCs (computer use, browser), announced once at start. */
  announceCaps(): Promise<void>;
  /** Shutdown: the meeting server connection and the LAN answers end. */
  stop(): void;
}

/**
 * F09, 03.12.2026: the name this company gave itself (profile.company) – what a grant, a hello and a request carry as its
 * name, or '' where it has none. Never the person's name and never this folder ("company-3"): an employee's PC kept those
 * as its employer's name. Lists and the head say "Unnamed company" for such a company, never a number (shared/model/companies.ts
 * companyLabel, UNNAMED_COMPANY).
 */
export function companyName(s: Pick<RuntimeServices, 'settings'>): string {
  return explicitCompanyName(s.settings.get().profile?.company);
}

/**
 * This device joined a company (remote/grant.ts): the company's own name becomes this folder's (profile.company) where
 * it has no real name yet, and the name proposed for my person fills an empty profile.name; the first run is done. A name
 * that is set stays here (it is the person's or the company's own; on a PC that is only their seat the company's follows,
 * company-card.ts); an empty name, or the folder name an older sender put there, changes nothing. An older "company-3" left
 * in profile.company counts as no name and is replaced. `zone`: my person's time zone, from their PC that accepted this one
 * (join-zone.ts). My name comes first: with it the values my person has in another company of this PC hold
 * (settings/shared-values.ts), and a zone picked there stays.
 */
export function joinedCompany(s: Pick<RuntimeServices, 'settings' | 'db'>, company: string, person?: string, zone?: unknown, system = systemEnvironment().timezone): void {
  s.settings.latest?.(); // a name or zone set a moment ago counts
  const owner = nameOwner(s, person);
  const { profile } = s.settings.get();
  const named = explicitCompanyName(profile?.company) ? '' : explicitCompanyName(company);
  // Only beside a name written here: that makes this profile the newer one. Without one the person's own arrives with the sync.
  const timezone = owner || named ? zoneToTake(zone, profile?.timezone, system) : undefined;
  if (named || timezone) s.settings.update({ profile: { ...(named ? { company: named } : {}), ...(timezone ? { timezone } : {}) } }); // one change, as before
  finishFirstRun(s);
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

/** A company that exists before its first-run cards are through (remote/own-company.ts): the mark alone, the step stays. */
export function markSetUp(s: Pick<RuntimeServices, 'db'>): void { new KvRepo(s.db).set(COMPANY.ns, COMPANY.key, true, Date.now()); }

/**
 * How this company was asked for under "+": this start's `--start=`, or the join it was made for while its first run
 * stands at the first card – a restart (a crash, an update) comes without the flag.
 */
export function askedStart(s: Pick<RuntimeServices, 'settings' | 'db' | 'host'>): CompanyStart | undefined {
  if (s.host.app.start) return s.host.app.start;
  return madeToJoin(s.host.app) && s.settings.get().onboarding.step === 'tour' && !isSetUp(s) ? 'join' : undefined;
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
  nameOwner(s, name);
  if (s.settings.get().onboarding?.step !== 'done') s.settings.update({ onboarding: { completed: true, step: 'done' } });
  isSetUp(s); // the mark
}

/** The name I joined with is this PC's person's name where none is set yet; true when it was written. */
function nameOwner(s: Pick<RuntimeServices, 'settings'>, name?: string): boolean {
  const own = name?.trim().slice(0, 80);
  if (!own || s.settings.get().profile?.name?.trim()) return false;
  s.settings.update({ profile: { name: own } });
  return true;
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
  const mine = (deviceId: string): boolean => ownDevice({ db: s.db, numbers: () => s.numbers }, deviceId);
  const push = new PushService({
    db: s.db, clock: s.clock, log: s.log, mine,
    vapid: () => (vapid ??= VapidKeys.load({ db: s.db, host: s.host, clock: s.clock, log: s.log }).catch((error: unknown) => {
      s.log.warn('web-push key unavailable');
      throw error;
    })),
  });
  const pwa = new PwaService({ db: s.db, clock: s.clock, bus: s.bus, log: s.log, settings: s.settings, push, port: input.port, qr: qrDataUrl, mine });
  s.notifications.addChannel?.((message) => { void pwa.pushNotify(message).catch((error) => s.log.warn('web push failed', { error: String(error) })); });
  const offPeoplePush = pushPeopleMessages(s, push); // employees' devices: a new message in a chat they are in
  const offReadClear = startReadClear(s); // B-078: a chat read anywhere closes its notice on every phone

  const selfOnly = input.peerMode === 'self';
  const peerMode = (): PeerMode => (input.peerMode === 'self' ? 'lan' : input.peerMode ?? s.settings.get().devices.peer);
  const findable = () => !removedHere(s.db) && findableNow(s, peerMode());
  const responder = new DiscoveryResponder();
  let meeting: Meeting | undefined;
  let peer: PeerServer | undefined;
  const post = (address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }) =>
    address.startsWith(RELAY_PREFIX) && meeting ? meeting.post(address, body, options) : postPair(address, body, options);
  const joinNotices = startJoinNotices(s, { online: (id) => mesh.online(id), mine }); // 11.1.30: a request rings on every device that shows it
  // One that left is ended here: its access, its push address, its link (devices/removals.ts)
  const endHere = (record: { id: string; kind: string }) => { if (record.kind === 'pc') mesh.revoke(record.id); else void pwa.revoke(record.id); };
  const company = createCompany({ s, identity, mesh, setUp: () => isSetUp(s), removePhone: (deviceId, at) => { void pwa.revoke(deviceId, undefined, at); }, mergedAway: (key) => entries.marks.mergedAway(key) });
  const devicesRepo = new DevicesRepo(s.db);
  const entries = oneEntry({ s, selfKey: company.selfKey, mesh, company, repo: devicesRepo, end: endHere }); // one device is one entry
  const ownRemovals = new OwnRemovals({ db: s.db, clock: s.clock, log: s.log, bus: s.bus, numbers: () => s.numbers, company, mesh, person: (ref) => s.people?.get(ref), proven: (key) => proven({ db: s.db, numbers: s.numbers }, 'pc', key) }); // which devices their own person took out
  ownRemovals.start();
  const remote = new RemoteService({
    db: s.db, identity, clock: s.clock, bus: s.bus, log: s.log, company, numbers: () => s.numbers, mesh, findable, post, responder, notify: joinNotices.tell,
    trustAi: () => modeOf(s.security) === 'trust', // 2.1.82: in Secure mode an agent's Accept is refused here, also from a linked PC
    // 11.12.2026: LAN answers only while the peer listener is open; looking at the codes opens it for a while (Windows Firewall)
    lanOpen: () => !selfOnly && peer?.state().status === 'open', linkingWindow: () => peer?.holdFor(LINKING_WINDOW_MS),
    handed: { code: () => (isSetUp(s) ? undefined : handedCode(s.host.app)), drop: () => dropHandedCode(s.host.app) },
    alreadyHere: (key) => alreadyHere(s.host.app, key), // CEO 21.12.2026: a company once per PC
    adding: () => addingHere(s.host.app), byHand: () => useByHand(s.host.app), // 23.12.2026: a folder "Add to this device" made
    removed: () => { const mark = removedHere(s.db), company = mark && explicitCompanyName(s.settings.get().profile?.company); return mark && { at: mark.at, ...(company ? { company } : {}) }; },
    addPhone: (phone) => entries.paired(phone.publicKey, pwa.pairPhone(phone)), endPhones: entries.end, twins: (name) => pwa.twinsOf(name),
    mark: (key, mark) => entries.marks.says(key, mark), isDevice: (key, mark) => entries.marks.isDevice(key, mark), mergedAway: (key) => entries.marks.mergedAway(key), ownRemoval: (row) => ownRemovals.by(row),
    linked: (note) => s.notifications.notify({ kind: 'important', ...note }),
    companyName: () => companyName(s),
    timezone: () => zoneToHand(s.settings.get().profile?.timezone, systemEnvironment().timezone),
    joinedCompany: (name, person, zone) => joinedCompany(s, name, person, zone), terms: { of: (ref) => new PersonTerms(s).of(ref), take: (ref, record) => { new PersonTerms(s).take(ref, record); } },
    rejoined: (key) => courier.withdrawOf(key),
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
    lan: (also) => discover({ self: identity.deviceId, ...(also?.length ? { also } : {}) }),
    meeting: (code, signal, by) => meeting?.find(code, signal, by) ?? Promise.resolve([]),
    holdListener: () => peer?.hold().catch(() => undefined) ?? Promise.resolve(undefined),
    peerPort: () => (selfOnly ? undefined : peer?.port()),
  });
  const http: PairingHttp = {
    wellKnown: () => remote.wellKnown(),
    handle: async (body, from) => {
      const kind = (body as { kind?: unknown } | null)?.kind;
      return typeof kind === 'string' && REMOTE_KINDS.has(kind) ? remote.handle(body as Record<string, unknown>, from) : fail('bad_request', 'Unknown request.');
    },
  };
  const here = () => ({ app: s.host.app, db: s.db, numbers: s.numbers });
  // 23.12.2026: the companies the person has on their other devices, for this PC and for their phones linked here (remote/company-offers.ts)
  const { openCompany, removeCompany } = s.host;
  const offers = new AccountOffers({
    bus: s.bus, log: s.log, mesh, now: () => s.clock.now(),
    here, name: () => devicesRepo.get(identity.deviceId)?.name ?? '',
    records: () => devicesRepo.list(), mark: (key) => entries.marks.saidBy(key), isDevice: (key, mark) => entries.marks.isDevice(key, mark), ownKey: () => (removedHere(s.db) ? undefined : company.keys.pub()),
    open: async (what) => { if (!openCompany) throw new WorkforceError('unavailable', 'This device cannot open a company.'); return openCompany.call(s.host, what); },
    ...(removeCompany ? { remove: (what: { id: string }) => removeCompany.call(s.host, what) } : {}),
  });
  offers.start();
  // 2.1.164: the plans the person signed in to on their other PCs are offered here, and this PC's there
  let planOffers: PlanOffers | undefined;
  if (s.accounts.setOtherPcs) {
    planOffers = new PlanOffers({
      here, device: (id) => devicesRepo.get(id), mesh, now: () => s.clock.now(), log: s.log,
      own: () => s.accounts.ownOffers?.() ?? Promise.resolve([]),
      use: (key, everyone) => s.accounts.useFound?.(key, everyone) ?? Promise.reject(new WorkforceError('unavailable', 'Plans cannot be used on that PC.')),
      removed: () => s.accounts.removedPlans?.() ?? [], removedRows: () => s.accounts.removedRows?.() ?? [],
      takeRemoved: (logins, rows) => s.accounts.takeRemoved?.(logins, rows) ?? Promise.resolve(false),
    });
    s.accounts.setOtherPcs(planOffers);
  }
  // P8: a phone's channel serves the one frame set with the scope its row gives (devices/phones), and devices.call reaches it
  const whose = { db: s.db, numbers: () => s.numbers };
  const links = new PhoneLinks({ rpc: { attach: (connection, scope) => input.rpc().attach(connection, scope) }, scope: (deviceId) => phoneScope(whose, deviceId), gone: (deviceId) => phoneGone(whose, deviceId), out: () => removedHere(s.db) !== undefined, bus: s.bus, log: s.log });
  mesh.setPhones(links);
  // A phone given to another person, here or by the sync, keeps no link with the scope it had; after the step that changed the list
  let rescoping = false;
  const offPlans = s.bus.on('device.upserted', (device) => planOffers?.came(device));
  const offScopes = s.bus.on('numbers.changed', () => {
    planOffers?.forgetRemoved();
    if (rescoping) return;
    rescoping = true;
    queueMicrotask(() => { rescoping = false; endRemoved(devicesRepo, endHere); links.rescope(); });
  });
  // A phone's row says whether it is linked here (as a PC's does): the devices list shows it, and the sync hears it (device.upserted)
  const offLinks = links.onChange((deviceId, online) => {
    const next = devicesRepo.seen(deviceId, online ? 'online' : 'offline', s.clock.now());
    if (next && !next.revokedAt) mesh.emit(deviceId); // as every row goes out: with its user's name (mesh view)
    entries.marks.phone(deviceId, online);
  });
  const bridge = new PhoneBridge({
    identity, log: s.log, links, phone: (fingerprint) => devicesRepo.byFingerprint(fingerprint), version: () => devicesRepo.get(identity.deviceId)?.caps.version,
    // P5: a phone unknown here, by its signed row; a phone paired before asks for its certificate at its first link
    admit: async (rows, key, claimedId) => (s.numbers && !removedHere(s.db) ? admitByRow({ db: s.db, numbers: s.numbers, log: s.log, clock: s.clock }, rows, key, claimedId, 'phone') : false),
    enrol: async (deviceId) => {
      const record = devicesRepo.get(deviceId);
      if (!record?.publicKey) throw new WorkforceError('not_found', 'This phone is not in the devices list here.');
      return grantFor({ db: s.db, company, numbers: () => s.numbers, companyName: () => companyName(s) }, record.publicKey, deviceId);
    },
    offers: (deviceId, mark) => offers.forPhone(deviceId, mark), add: (deviceId, tap) => offers.addToPhone(deviceId, tap),
    mark: entries.said,
    left: (key) => company.leaves.naming(s.numbers, key), // 21.12.2026: its person left the company (company/leave.ts)
    carried: (key) => { const dir = parcelsDir(s.host.app); return dir ? parcelsFor(dir, key, s.clock.now()) : []; }, // 22.12.2026: and other companies of this PC
    carriedHeard: (key, said) => { const dir = parcelsDir(s.host.app); if (dir) phoneHeard(dir, key, said, s.clock.now()); },
  });
  const relayUrl = () => (removedHere(s.db) ? undefined : meetingAddress(input.relay ?? s.settings.get().devices.relay)); // off the server once removed
  const lists = async (id: string) => { const sync = running.get(s); if (!sync) throw new Error('the sync does not run'); return takeLists(sync, id); };
  const leaving = createLeaving({ s, company, mesh, lists, tellPhones: (ids, leave) => bridge.tellLeft(ids, leave), relay: relayUrl });
  // 22.12.2026: whoever was off when a company was left here hears it from any company of this PC (rendezvous/courier.ts)
  const courier = new Courier({ dir: parcelsDir(s.host.app), log: s.log, now: () => s.clock.now() });
  courier.start();
  const stun = () => rtcStun(s.settings.get().devices);
  const listener = new PeerServer({
    pairing: http, mesh, phones: bridge, log: () => s.log, bus: s.bus, remember: rememberedPeerPort(() => s),
    config: () => ({ mode: peerMode(), port: s.settings.get().devices.peerPort }),
    linked: () => hasLinkedPc(mesh.list()) || hasRelayPhone(devicesRepo.list({ kinds: ['phone'] })), // F29: my phone's direct socket
    // B-078: the home router maps the peer port while it listens, b7 G1: and opens its IPv6 firewall for it (a test
    // profile never touches the router)
    ...(selfOnly || process.env.WORKFORCE_TEST_DATA || process.env.WORKFORCE_FAKE_ENGINE === '1' ? {} : { portmap: peerPortMap({ log: () => s.log }), pinhole: new Pinhole({ log: () => s.log }), outside: new OutsideAddress({ log: () => s.log, stun, meeting: relayUrl }) }),
    // A test profile's listener stays on this PC (no Windows Firewall question on a shared screen) and says so: it
    // advertises the loopback address it listens on, not this PC's LAN addresses (another Autark may hold that port there).
    ...(selfOnly ? { hosts: () => ['127.0.0.1'], advertise: () => [] }
      : loopbackOnly() ? { hosts: () => ['127.0.0.1'], advertise: (port: number) => [`http://127.0.0.1:${port}`] } : {}),
  });
  peer = listener;
  // 24.12.2026: this runtime on a phone opens a port for the phone app that asks, beside the listener and in every peer mode
  const door = new Door({ phones: bridge, pairing: http, nets: phoneNets, keepAwake: (reason) => s.host.keepAwake(reason), log: () => s.log });
  const meet = new Meeting({
    db: s.db, bus: s.bus, log: s.log, clock: s.clock, identity, mesh,
    remote: { handle: (body, from) => remote.handle(body, from), wellKnown: () => remote.wellKnown(), kinds: REMOTE_KINDS },
    relayUrl, addresses: relayAddressFile(s.paths.data),
    carried: ({ left, rows, told }, answered) => company.takeCarried(left, rows, told, answered),
    findable,
    port: () => (selfOnly ? undefined : listener.port()),
    outsidePort: () => (selfOnly ? undefined : listener.outsidePort()),
    phones: bridge,
    company: { relay: () => company.relay(), onChange: (listener) => company.onChange(listener), pins: () => company.removed.pins() }, // P5: protocol 2
    stun, // 18.11.2026: PC ↔ PC over WebRTC too (rendezvous/pc-rtc.ts)
  });
  meeting = meet;
  listener.onChange((state) => { mesh.updateSelf({ addresses: state.addresses }); remote.refresh(); meet.portChanged(); });
  const offSettings = s.bus.on('settings.updated', () => remote.refresh());
  const card = new CompanyCard({ s, mesh }); // 24.12.2026: the company's name and logo on its members' own PCs
  card.start();
  const offPower = s.host.onPower((event) => { if (nudgesMeeting(event)) { meet.nudge(); courier.nudge(); } });
  // identity-sync P1 (30.11.2026): a new address (Wi-Fi → cable) without an offline phase – the mesh marks its live links
  // first (a close now gets its retry on either side), then the sockets on an address that left end, the meeting-server
  // connection is cut or probed, and the linked PCs hear the new addresses.
  const offNet = watchNetwork(() => {
    mesh.reconnect();
    const cut = cutSockets(localGone);
    meet.networkChanged();
    courier.nudge();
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
  const adbPhone = new AdbPhone({ ...input.adb, log: s.log, ...adbOverride(), changed: adbChanged, bus: s.bus, ...(s.host.noScreen ? { missing: NO_ADB_HERE } : {}), server: adbServer(input.adb.supervisor),
    doors: shellDoors(() => shell) });
  // 2.1.98: an agent works on a second screen of the phone where that is possible (phone/second-screen.ts).
  // ADB over the link the Autark app has, from anywhere (phone/app-shell.ts).
  const shell = appShell({ bus: s.bus, adb: adbPhone, log: s.log, useOf: (id) => appPhones.useOf(id), agentsOff: (id) => s.devices.list().some((device) => device.id === id && Boolean(device.commOnly)), direct: (id) => links.direct(id), ...(s.host.noScreen ? { here: adbHere({ adb: adbPhone, supervisor: input.adb.supervisor, log: s.log, awake: () => s.host.keepAwake('adb for this phone is fetched') }) } : {}) });
  const screens = secondScreens({
    phones: mergedPhones(adbPhone, appPhones, shell), adb: adbPhone, jar: unpackedPath(path.join(s.paths.resources, 'phone-display', 'autark-display.jar')), log: s.log, bus: s.bus,
    trust: () => modeOf(s.security) === 'trust', sign: () => { const pub = company.keys.pub(); return pub === undefined ? undefined : companySign(pub); },
  });
  // 2.1.74: a recording in Android's own prompt, where Android keeps the Autark app out of it.
  const phone = Object.assign(screens.phone, { overPrompt: promptOverAdb({ phones: screens.phone, app: appPhones, adb: adbPhone, jar: unpackedPath(path.join(s.paths.resources, 'phone-display', 'autark-display.jar')), log: s.log }) });
  s.phones = { useOf: (deviceId) => appPhones.useOf(deviceId), here: () => phone.here(), adbInstalled: () => phone.adbInstalled(), inputs: appPhones.inputs, files: (deviceId, args, limitMs) => appPhones.fileStep(deviceId, args, undefined, limitMs), notices: (deviceId, since, signal) => phone.notices(deviceId, since, { signal }) }; // phone use, the phones on this PC and adb here (contracts/phones.ts)
  const removal = { list: () => s.devices.list(), keyOf: (id: string) => devicesRepo.get(id)?.publicKey, everywhere: (key: string) => company.remove(key), phone: (id: string) => pwa.revoke(id), pc: (id: string) => mesh.revoke(id) };
  const elsewhere = new RemoveElsewhere({ here: () => ({ app: s.host.app, db: s.db, numbers: s.numbers }), selfKey: company.selfKey, log: s.log, mark: (key) => entries.marks.saidBy(key), marked: (key) => entries.marks.marked(key), isDevice: (key, mark) => entries.marks.isDevice(key, mark), mergedAway: (key) => entries.marks.mergedAway(key), away: async () => (await offers.forThisPc()).map(({ name }) => name), removal: { ...removal, everywhere: (key) => ownRemovals.remove(key) } });
  for (const tool of deviceTools({ computer: input.computer, browser: input.browser, phone, link: { remote, meeting: meet }, removal })) s.tools.register(tool);
  registerDeviceHandlers(mesh, { services: () => s, computer: input.computer });
  s.browserRead = browserReader(input.browser); // B-080: web.fetch's way past a bot check, in every mode

  const announceCaps = () => localCaps({ computer: input.computer, browser: input.browser, phone, version: s.host.app?.version }).then((caps) => { mesh.updateSelf({ caps }); }); // F25: with this PC's app version
  // A phone's app attaches here or leaves: my other PCs hear which PC holds it (their prompt names it, phone/linked.ts).
  const offPhones = s.bus.on('phoneUse.attached', () => { void announceCaps().catch(() => undefined); });
  // One look at start (adb only where it is installed): whether adb is here (phone.* can work then), and a phone on the
  // cable since before the start is named in the prompt.
  void adbPhone.firstLook().then(() => announceCaps()).catch(() => undefined);

  return {
    pwa, push, company, ownRemovals, leaving, marks: entries.marks, remote, offers, elsewhere, meeting: meet, peer: listener, door, http,
    announceCaps,
    stop: () => { void door.stop(); offers.stop(); card.stop(); offSettings(); offWakeFile(); offPower(); offNet(); offPeoplePush(); offReadClear(); joinNotices.stop(); offPhones(); screens.stop(); void shell.stop(); appPhones.stop(); adbPhone.stop(); bridge.closeAll(); offPlans(); offScopes(); offLinks(); entries.stop(); links.closeAll(); mesh.setPhones(undefined); mesh.setWaker(undefined); meet.stop(); remote.stop(); leaving.stop(); courier.stop(); ownRemovals.stop(); company.stop(); mesh.setCompany(undefined); responder.close(); },
  };
}
