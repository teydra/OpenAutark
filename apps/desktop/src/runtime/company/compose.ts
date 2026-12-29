// The company island put together for the runtime (identity-sync P5, 30.11.2026; called once by devices/connect.ts): the
// door with this device's identity, the numbers island and the mesh; the mesh's company hooks (my rows in my hellos, trust
// by a signed row – company/trust.ts); and what a removal does here (a PC's links end, a phone's tokens and row go).
// 21.12.2026: what a leave does here (leaving.ts) – the company goes off this PC the way companies.remove takes it, a member
// who left loses their access (people/service.ts revoke), whom this PC could not tell is written down (parcels.ts).
// 23.12.2026: a PC that was removed hears it, over its link or as its dial's refusal (removed.ts); the PC a phone is connected
// to is removed by another one, which it asks (remove-self.ts).
// A device that is held here: its link (held-links.ts), what the page says of it (held-view.ts) and its notice (held-notice.ts).
// Owns: this wiring. Never: business logic.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/numbers.ts'; // RuntimeServices.numbers
import '../contracts/people.ts'; // RuntimeServices.people
import { endWork } from '../agents/work-stop.ts';
import { endCallsHere } from '../calls/end-here.ts';
import type { DeviceIdentity } from '../devices/identity.ts';
import { b64url, fromB64url } from '../devices/keys.ts';
import type { DeviceMesh } from '../devices/mesh.ts';
import { removedHere } from '../devices/removed-here.ts';
import { DevicesRepo } from '../devices/repo.ts';
import { assignedKind, deviceKey, givenAt, personKey } from '../devices/sync/kinds/assigned.ts';
import type { Ctx } from '../devices/sync/kinds/kind.ts';
import { followHolds } from './held-links.ts';
import { noticeHolds } from './held-notice.ts';
import { Company } from './index.ts';
import { interrupted } from '../../host/follow-legacy.ts';
import { commitStop, loadingOf, readMark } from '../../host/company-loading.ts';
import { KvRepo } from '../store/kv.ts';
import { goodbyeHeard, prepareStop, stopDecided } from '../../host/stop-mark.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Gone, Leave } from '../../shared/company/index.ts';
import { admitByRow } from './trust.ts';
import { Leaving, type LeftHere } from './leaving.ts';
import { Removed } from './removed.ts';
import { heldDevice } from './rules.ts';
import { RemoveSelf } from './remove-self.ts';
import { dropParcel, isGone, makeParcel, parcelName, parcelsDir, readParcels, writeParcel, type ParcelTarget, type Parting } from './parcels.ts';
import { relayAddress } from '../../shared/model/relay.ts';
import { listCompanies } from '../root/companies.ts';
import { explicitCompanyName } from '../../shared/model/companies.ts';

export interface CompanyInput {
  s: RuntimeServices;
  identity: DeviceIdentity;
  mesh: Pick<DeviceMesh, 'register' | 'call' | 'online' | 'revoke' | 'setCompany' | 'emit' | 'unlink' | 'linked' | 'reconnect'>;
  /** This folder is a company (its first run is done). */
  setUp(): boolean;
  /** A removed phone or browser: its tokens and row go (pwa/service.ts revoke). */
  removePhone(deviceId: string, at?: number): void;
  /** Whether a removed row went because another entry of the same device took its place (devices/marks.ts). */
  mergedAway?(key: string): boolean;
}

export function createCompany(input: CompanyInput): Company & { removed: Removed; removeSelf(): Promise<void> } {
  const { s, identity, mesh } = input;
  const repo = new DevicesRepo(s.db);
  const company = new Company({
    db: s.db, host: s.host, clock: s.clock, log: s.log, bus: s.bus, identity,
    numbers: () => s.numbers,
    setUp: input.setUp,
    reserved: () => {
      const dir = s.host.app?.dataDir;
      const mark = dir ? readMark(dir) : undefined;
      return mark === 'broken' ? !!loadingOf(dir!) : !!mark; // a company set up in this folder since is nobody else's
    },
    mesh: {
      register: (method, handler, kinds) => mesh.register(method, handler, kinds),
      call: (deviceId, method, params, timeoutMs) => mesh.call(deviceId, method, params, undefined, timeoutMs),
      online: (deviceId) => mesh.online(deviceId),
      show: (deviceId) => mesh.emit(deviceId),
    },
    people: () => s.people,
    removeHere: (key, at) => {
      // one whose removal the sync brought first is not ended yet (devices/removals.ts); the time is the signed one everywhere
      const records = repo.list({ includeRevoked: true }).filter((entry) => entry.publicKey === key && !entry.self && entry.status !== 'revoked');
      const record = records.find((entry) => entry.revokedAt === undefined) ?? records[0]; // of a phone paired again the row in use
      if (!record) return;
      if (record.kind === 'pc') mesh.revoke(record.id, at, removed.lastWord(key)); else input.removePhone(record.id, at);
    },
    removedHere: (removal, first) => removed.here(removal, first),
    backHere: () => removed.back(),
    writeRole: (ref, role) => {
      const kind = assignedKind(s, s.numbers!); // a word is weighed by the list, so it is there
      const ctx = { at: s.clock.now() } as Ctx; // all this kind reads of it
      s.db.tx(() => kind.write(personKey(ref), { role }, ctx, true));
      kind.emit(personKey(ref), ctx, true);
    },
    ...(input.mergedAway ? { mergedAway: input.mergedAway } : {}),
  });
  const endAll = (reason: string) => { // agents that fail to stop keep neither the calls nor the links open
    try { endWork(s, reason); } catch (error) { s.log.warn('agent work did not end', { error: String(error) }); }
    endCallsHere(s, reason);
  };
  const removed: Removed = new Removed({ s, company, mesh, endWork: endAll, ...(input.mergedAway ? { mergedAway: input.mergedAway } : {}) });
  // A previous version settled peer addresses before saving the grant's signed row. Neither
  // a startup dial nor an incoming link may turn those addresses into a live company while
  // the repeat is pending. applyGrant commits the verified row and the load together.
  const dir = s.host.app?.dataDir;
  let waiting: boolean | undefined;
  mesh.setCompany({
    awaitingRow: () => {
      if (!dir || waiting === false) return false;
      try {
        if (company.state.rows().some((row) => row.device.key === company.selfKey)) {
          waiting = false;
          return false;
        }
        if (waiting) return true;
        const mark = readMark(dir);
        if (mark === 'held') return true; // try on the next dial, not a decision for this whole start
        waiting = typeof mark === 'object' && !!interrupted(dir, s.db.raw, mark);
        return waiting;
      } catch { return true; } // a busy settings file must not abort startup or lose the repeat
    },
    rows: () => company.state.rows(),
    admit: async (rows, key, claimedId) => {
      const numbers = s.numbers;
      return numbers && !removedHere(s.db) ? admitByRow({ db: s.db, numbers, log: s.log, clock: s.clock }, rows, key, claimedId, 'pc') : false;
    },
    refusal: (key, app) => removed.refusal(key, app),
    refused: (said) => removed.hear(said).catch((error: unknown) => { s.log.warn('a refusal was not read', { error: String((error as Error)?.message ?? error) }); return false; }),
    removed: () => removedHere(s.db) !== undefined,
    held: (key) => s.numbers !== undefined && heldDevice(s.numbers, key) !== undefined,
    hold: (key) => company.holdOf(key),
    told: () => company.state.hello(),
    contrary: (values) => company.hearHello(values).catch((error: unknown) => { s.log.warn('a hello\'s removals were not read', { error: String((error as Error)?.message ?? error) }); }),
  });
  const numbers = () => s.numbers; // both before the start, which works out who is held
  const endLinks = followHolds({ bus: s.bus, numbers, mesh });
  const notices = noticeHolds({ db: s.db, clock: s.clock, bus: s.bus, numbers, selfKey: company.selfKey, asks: () => company.asks(), onAsks: (listener) => company.onChange(listener), notify: (note) => s.notifications.notify(note), warn: (message, facts) => s.log.warn(message, facts) });
  void company.start().catch((error: unknown) => s.log.warn('company island not started', { error: String((error as Error)?.message ?? error) }));
  const self = new RemoveSelf({ s, company, mesh });
  const stop = company.stop.bind(company);
  return Object.assign(company, { removed, removeSelf: () => self.ask(), stop: () => { endLinks(); notices.stop(); stop(); } });
}

/** This company off this PC, as companies.remove takes it; 'kept' where no desktop app runs it. */
export async function removeThisCompany(s: Pick<RuntimeServices, 'host'>): Promise<LeftHere> {
  const { host } = s;
  if (!host.removeCompany || !host.app.companies) return 'kept';
  const own = listCompanies(host.app).find((entry) => entry.current);
  if (!own) return 'kept';
  await host.removeCompany({ id: own.id, ...(own.label ? { name: own.label } : {}) });
  return 'removed';
}

export interface LeavingInput {
  s: RuntimeServices;
  company: Company;
  /** What this PC shares with each device goes into the parcel; its private key never does. */
  identity: Pick<DeviceIdentity, 'pairRoot'>;
  mesh: Pick<DeviceMesh, 'online' | 'bye'>;
  /** Takes the lists of a linked PC now (devices/sync/lists.ts takeLists). */
  lists(deviceId: string): Promise<boolean>;
  /** These phones' live channels hear the leave; those that answered (rendezvous/phone.ts tellLeft). */
  tellPhones(ids: string[], leave: Leave): Promise<string[]>;
  /** The company's meeting server, where the devices that are off now are told later (parcels.ts); none: only the links tell them. */
  relay(): string | undefined;
}

/** What tells `to` later: a certificate for the parcel's own key, and what makes the leave's signer known. None without a server to meet at. */
function parcelFor(input: LeavingInput, leave: Parting, to: ParcelTarget[]): Parameters<typeof makeParcel> | undefined {
  const { s, company } = input;
  const relay = relayAddress(input.relay() ?? '');
  const self = company.self();
  const user = isGone(leave) ? self && s.numbers?.user(self.user) : s.numbers?.userOf(leave.user);
  if (!relay || !self || !user) {
    s.log.info('the devices that are off hear this leave only from a linked PC that keeps it', { server: Boolean(relay), devices: to.length });
    return undefined;
  }
  const signer = isGone(leave) ? undefined : company.rowFor(leave.by);
  const rows = isGone(leave) ? [] : leave.by === company.selfKey ? company.state.rows() : signer ? [signer] : [];
  return [{ leave, rows, relay, from: company.selfKey, to, told: isGone(leave) ? [] : company.leaves.told(leave), made: s.clock.now() }, (key) => company.certFor(self.device, user.n, key)];
}

/** A key that is none has no root: that device is told the other ways only. */
const withRoots = (identity: LeavingInput['identity'], to: ParcelTarget[]): Promise<ParcelTarget[]> =>
  Promise.all(to.map(async (target) => { try { return { ...target, root: b64url(await identity.pairRoot(fromB64url(target.key))) }; } catch { return target; } }));

/** Writes down whom this PC still has to tell. */
function sendLater(input: LeavingInput, dir: string | undefined, leave: Parting, to: ParcelTarget[]): void {
  const parcel = dir && parcelFor(input, leave, to);
  if (!dir || !parcel) return;
  // A prior rejoin can still owe a withdrawal. Record this later leave by identity before
  // publishing it: neither a retry nor the final sweep may mistake it for the old one.
  if (!isGone(leave)) {
    const kv = new KvRepo(input.s.db);
    if (kv.has('company', 'withdrawing') || kv.has('company', 'joining')) {
      const newer = new Set(kv.get<string[]>('company', 'after-rejoin'));
      newer.add(parcelName(leave));
      kv.set('company', 'after-rejoin', [...newer], Date.now());
    }
  }
  writeParcel(dir, ...parcel);
}

/** Stopping an add decides this company's removal here, in one step with the goodbye it still owes (host/stop-mark.ts). Throws with nothing decided. */
function decideHere(input: LeavingInput, stop: string, gone: Gone | undefined, to: ParcelTarget[]): void {
  const { s } = input;
  const own = s.host.app.dataDir;
  if (stopDecided(own, stop)) return;
  let ready: boolean;
  try {
    const parcel = gone && parcelFor(input, gone, to);
    if (gone && !parcel && relayAddress(input.relay() ?? '')) throw new Error('this device is not in its own list');
    ready = prepareStop(own, stop, gone && parcel ? { name: parcelName(gone), parcel: makeParcel(...parcel) } : undefined);
  } catch (error) {
    s.log.warn('a stop was not written', { error: String((error as Error)?.message ?? error) });
    throw new WorkforceError('unavailable', 'This company is busy. Please try again in a moment.');
  }
  if (!ready || !commitStop(own, stop)) throw new WorkforceError('conflict', 'This company is no longer being added.');
}

/** What a leave does on this PC (leaving.ts), started: a kept one that names this PC goes a little after the start. */
export function createLeaving(input: LeavingInput): Leaving {
  const { s, company, mesh } = input;
  const repo = new DevicesRepo(s.db);
  const dir = parcelsDir(s.host.app);
  const leaving = new Leaving({
    company, numbers: () => s.numbers, mesh, log: s.log, now: () => s.clock.now(),
    parcels: {
      ways: (to) => withRoots(input.identity, to),
      write: (leave, to) => sendLater(input, dir, leave, to), withdraw: (leave) => { if (dir) dropParcel(dir, leave); },
      decide: (stop, gone, to) => decideHere(input, stop, gone, to), heard: (stop) => goodbyeHeard(s.host.app.dataDir, stop),
    },
    rows: () => repo.list().filter((record) => !record.self).map((record) => ({ id: record.id, kind: record.kind, ...(record.publicKey ? { key: record.publicKey } : {}) })),
    lists: input.lists,
    removed: () => removedHere(s.db) !== undefined,
    tellPhones: input.tellPhones,
    removeHere: () => removeThisCompany(s),
    givenAt: (device) => givenAt(s.db, deviceKey(device)),
    inPhone: () => repo.list().some((record) => record.self && record.caps.onPhone !== undefined),
    revoke: (ref) => {
      const person = s.people?.get(ref);
      if (person && !person.owner && person.status !== 'revoked') s.people!.revoke(ref, ref);
    },
    notify: (note) => s.notifications.notify({ kind: 'important', ...note }),
    name: () => explicitCompanyName(s.settings.get().profile?.company) || 'this company',
  });
  // this device said goodbye and the company runs: it was put back, so nobody hears that goodbye from here any more
  if (dir) for (const { leave } of readParcels(dir, 0)) if (isGone(leave) && leave.key === company.selfKey) dropParcel(dir, leave);
  leaving.start();
  return leaving;
}
