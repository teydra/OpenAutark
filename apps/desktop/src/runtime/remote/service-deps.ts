// What the remote service needs from the runtime (service.ts, split off 21.12.2026 to stay under the size limit): the
// company, its numbers and devices, the peer listener and the meeting server, and the hooks a join or an Accept calls.
// Owns: this type. Never: logic.

import type { NewPerson, RemoteIncoming, RemoteState } from '../../shared/model/remote.ts';
import type { TermsRecord } from '../../shared/model/terms.ts';
import type { Device } from '../../shared/model/devices.ts';
import type { Bus } from '../bus.ts';
import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Candidate, HelloAnswer } from '../devices/discovery.ts';
import type { Finding } from '../devices/finding.ts';
import type { Pairing } from '../devices/typed.ts';
import type { DeviceIdentity } from '../devices/identity.ts';
import type { PeerInfo } from '../devices/pair-proof.ts';
import type { DeviceEntry, Numbers } from '../numbers/types.ts';
import type { Company } from '../company/index.ts';
import type { FindBy } from '../devices/rendezvous/relay-shapes.ts';
import type { Found } from './find.ts';
import type { InviteDeps } from './invites.ts';
import type { ShownMesh } from './shown.ts';
import type { Timers } from './requests.ts';

export interface RemoteDeps {
  db: Db;
  /** Ways to other devices over the public relays (devices/finding.ts). Absent: none, as in a test without relays. */
  finding?: Finding;
  /** Pairing over them and in the home network (devices/typed.ts). Absent: only the old way. */
  pairing?: Pairing;
  identity: Pick<DeviceIdentity, 'deviceId' | 'fingerprint' | 'sign'>;
  clock: Clock;
  bus: Bus;
  log: Logger;
  company: Company;
  numbers(): Numbers | undefined;
  /** The linked devices: this device's info, storing a proven PC and dialing it; with peer methods the requests show on other devices too. */
  mesh: { selfInfo(): PeerInfo; add(info: PeerInfo, options: { side: 'joiner' | 'inviter'; personId?: string; joinedAs?: 'employee' | 'colleague'; user?: number }): Device; list(): Device[]; linked(deviceId: string, side: 'joiner' | 'inviter'): void }
    & Partial<Pick<ShownMesh, 'register' | 'call'>>;
  /** Keeps the secret of an open join code (host encrypt): this device answers for it until it runs out, also after a restart. */
  seal?: InviteDeps['seal'];
  /** This company's name (its profile), told to a device that asks to join ("Joining Dojo"). */
  companyName(): string;
  /** The person's time zone here, for a further PC of theirs that joins (devices/join-zone.ts; undefined: none to hand over). */
  timezone?(): string | undefined;
  /** A company's name, the name proposed for my person and their time zone arrived with a grant: kept, and a first run finishes (devices/connect.ts). */
  joinedCompany?(company: string, person?: string, zone?: unknown): void;
  /** Makes the person Accept named (people.save) and returns their id. */
  createPerson?(input: NewPerson): string;
  joinedWith?(personId: string, device: { id: string; name: string }): void;
  /** Stores an accepted phone (pwa/service.ts pairPhone; P8: no token). */
  addPhone?(input: { id: string; name: string; publicKey: string; personId?: string; user?: number; replace?: boolean; after?: number }): { deviceId: string; old?: string[] };
  /** Ends the earlier rows of a phone that paired again, for the whole company (devices/removals.ts endEverywhere). */
  endPhones?(ids: string[]): void;
  /** The device marks (devices/marks.ts): the accepted device with this key said its own. */
  mark?(key: string, mark: string | undefined): void;
  /** Whether the device with this key said this mark (devices/marks.ts). */
  isDevice?(key: string, mark: string): boolean;
  /** Whether this removed row went because another one took its place (marks.ts mergedAway), not because a person took the device out. */
  mergedAway?(key: string): boolean;
  /** Whether this device of this company's own person, which is out, was taken out by nobody but them (company/own-removals.ts). Absent: nobody can say. */
  ownRemoval?(row: DeviceEntry): boolean;
  /** Older rows of a phone with this name that its pairing could replace (pwa/service.ts twinsOf; main 9b75c069). */
  twins?(name: string): NonNullable<RemoteIncoming['replaces']>;
  /** settings.devices.findable, the peer listener may open, the company exists. */
  findable(): boolean;
  /** A device on the person's own line needs no public listing. All other conditions stay. */
  forLoad?(): { connected: boolean; setup: boolean; gone: boolean };
  /** This PC is in Trust AI mode: an agent's Accept (devices.decide, here or from a linked PC) is taken here (2.1.82). Absent: never. */
  trustAi?(): boolean;
  /** POST JSON to `<address>/peer/pair` (or the meeting server's `relay:<fp>` route) with a timeout. */
  post(address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown>;
  responder?: { answer(answer: HelloAnswer | undefined): void };
  /** The peer listener is open (a hello answer names its addresses; closed: no UDP socket either). Absent: always. */
  lanOpen?(): boolean;
  /** The person looks at this device's codes: the linking window opens (http/peer-server.ts holdFor). */
  linkingWindow?(): void;
  /** The code this device's first run was made for (root/profiles.ts handedCode); `drop`: its request went out. */
  handed?: { code(): string | undefined; drop(): void };
  /** This folder is made for a company that is being added to it now; `byHand`: the person joins another one in it – why not now, else it is theirs (profile-pc.ts). */
  adding?(): boolean;
  /** This device was removed from the company: when, and the company's name (devices/removed-here.ts). */
  removed?(): RemoteState['removed'];
  byHand?(): string | undefined;
  /** Why this device may not join the company with this key: another company folder on this PC holds it (already-here.ts). */
  alreadyHere?(company: string): string | undefined;
  /** lso: addresses the hello probe goes to besides this network's broadcasts (a code typed with "@ <IPv4>"). */
  lan?(also?: string[]): Promise<Candidate[]>;
  meeting?(code: string, signal: AbortSignal, by?: FindBy): Promise<Found[]>;
  holdListener?(): Promise<(() => void) | undefined>;
  peerPort?(): number | undefined;
  /** A request is shown here: one notification for the person. */
  notify?(view: RemoteIncoming): void;
  /** A device is now in (here, or this device joined), or an accepted one could not be added: one important notification. */
  linked?(note: { title: string; body: string }): void;
  /** This device is in the company of `key` now: a leave of it still waiting on this PC may no longer go out (courier.ts withdrawOf). */
  rejoined?(key: string): void;
  /** Who accepted the terms (people/terms.ts): a person's record for the PC that joins as theirs, and the one my grant brought. */
  terms?: { of(ref: string): TermsRecord | undefined; take(ref: string, record: TermsRecord): void };
  timers?: Timers;
}
