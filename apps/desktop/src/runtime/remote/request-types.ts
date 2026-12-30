// The accepting side's shapes (requests.ts, split off 21.12.2026 to stay under the size limit): a request's stages and
// what it holds in memory, what an Accept carries (Naming, Accepted) and what requests.ts needs from the runtime
// (TargetDeps – the company, the people, the join codes, storing an accepted device).
// Owns: these types. Never: logic.

import type { JoinKind, NewPerson, RemoteIncoming } from '../../shared/model/remote.ts';
import type { Twin } from '../devices/typed-twins.ts';
import type { About, Back, Cert } from '../../shared/company/index.ts';
import type { Redeemed, Refusal } from './invites.ts';
import type { JoinerInfo, Reply } from '../devices/pair-proof.ts';
import type { Key } from '../../shared/link/index.ts';

/** 'proving': a join code's request after remote2, until its sealed secret comes (it never shows). */
export type Stage = 'committed' | 'proving' | 'shown' | 'accepted' | 'declined' | 'expired' | 'cancelled';

/** Accept's options (remote.decide). The company side only accepts or declines: the joining side names its person. */
export type AccountLink = (info: JoinerInfo, wanted?: () => boolean, about?: About) => Promise<unknown[]>;
export interface Naming {
  /** The code the new device shows, as it was typed for this Accept (typed-code.ts). */
  code?: string;
  accountLink?: AccountLink;
  /** A phone that pairs again: end its older rows (main 9b75c069). */
  replace?: boolean;
  /** The row's `as` the person saw when they accepted: another name since then is refused. Absent from a device before 0.3.67. */
  as?: string;
  /** The person here says whose device it is, where the device named nobody (typed-requests.ts). */
  name?: string;
  localPhone?: true; // a person typed the phone's code in the holder's own window, never sent between PCs
  byHand?: true; // this PC's person themselves, here (rpc/own-word.ts); never sent between PCs
  byAgent?: boolean; // an agent's Accept (devices.decide, here or from a linked PC): taken only in Trust AI mode here (2.1.82); absent: a person's
}
/** What the code typed means here. */
export interface Meaning { kind: JoinKind; user?: number }
/**
 * What `link` gets: the new device, what the code meant and the person's answer. `room`: the longest sealed grant the
 * device takes (absent: GRANT_MAX) – `link` refuses a longer one before it stores anything. `wanted`: false once the
 * request ended (cancelled, expired) – asked after every wait, right before something is stored. `about`: what a phone
 * says about itself (the companies it holds, its device mark); absent from an app before 22.12.2026. `byHand`: the person
 * pressed Accept on this device itself or on a phone it has proven (rpc/own-word.ts), or tapped the device here where another
 * company of theirs has proven it (service.ts linkPc, linkPhone) – no other device, no agent and no join code did.
 * `short`: a grant longer than `room` goes shortened (typed-grant.ts); only one that is too long even then is refused.
 */
export interface Accepted { room?: number; short?: true; localPhone?: true; byHand?: true; wanted?: () => boolean; accountLink?: AccountLink; info: JoinerInfo; kind: JoinKind; user?: number; newPerson?: NewPerson; replace?: boolean; about?: About }

/** An answer to a request, once it is given; 'accept': the digits were right, and the Accept itself is still to come. */
export type Decided = void | Promise<'accept' | void>;

/** One request in memory on the accepting side (requests.ts). */
export interface PairRequest {
  id: string; session: string; meaning: Meaning; info: JoinerInfo; address: string; label: string;
  /** This device's info as sent in the answer to remote1 (the transcript covers exactly that). */
  mine: JoinerInfo;
  eph: Key; ephA: Uint8Array; ephB: Uint8Array; na: Uint8Array; commit: string; t?: Uint8Array; key?: Uint8Array; code?: string;
  /** The new device shows eight digits. */
  digits?: 8;
  /** Wrong codes typed for it so far. */
  wrong?: number;
  /** The last four typed at the Accept, and whether the new device has found them right (typed-code.ts). */
  lastTyped?: string; proved?: boolean;
  /** How often last fours were typed for it so far: the number of the try the new device gets its answer for. */
  tries?: number;
  /** It has asked for the answer (remote3); until then it ends 60 s after remote2. */
  waits?: boolean;
  stage: Stage; expiresAt: number; timer?: unknown; reason?: string; accepted?: Omit<Accepted, 'info' | 'kind'>; delivered?: boolean;
  /** The sealed grant, repeated to a requester that asks again. */
  grant?: string;
  acceptedAt?: number;
  /** The pieces of it collected so far: only a new one keeps the answer longer. */
  collected?: Set<number>;
  /** A phone's My ID join that may cover this person's account here: its `accountPhone` (profile-phone.ts). */
  account?: boolean;
  /** What the phone's wait said about itself (requests.ts onWait); empty when it did not open. */
  about?: About;
  /** The phone says it brings a goodbye of its own (About.back). */
  back?: boolean;
  /** Such a request that shows nowhere: its goodbye lets it in, or it ends – it never turns into one to accept. */
  quiet?: boolean;
  /** It ended that way: the phone may ask once more, with a new request (the answer says `again`). */
  again?: boolean;
  /** That look, once for all its waits. */
  lettingBack?: Promise<void>;
  proposedName?: string;
  /** The same device's request without the server (typed-twins.ts); it proves nothing, it only hides this one. */
  both?: string;
  /** A person here heard of it. */
  told?: boolean;
  /** The joining phone made a new account: it never joins as someone who is here. */
  newAccount?: boolean;
  linking?: Promise<Reply | undefined>;
  /** The join code's public id this request proves (invites.ts). */
  invite?: string;
  waiters: Set<() => void>;
}

export interface Timers { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void } // one-shot; tests pass fakes

export interface TargetDeps {
  now(): number;
  timers: Timers;
  /** Is this device accepting requests now (settings.devices.findable, the company exists, the key is here)? */
  findable(): boolean;
  self(): JoinerInfo;
  signer: { sign(data: Uint8Array): Uint8Array };
  /** What `code` means on this device (its Company ID, a Personal ID it answers for), else undefined. */
  meaning(code: string): Promise<Meaning | undefined>;
  /** This device's certificate (the requester checks it proves the code). */
  cert(): Cert | undefined;
  /** The company's name and – a My ID join – that person's name, told in the answer to remote1. */
  company(): string;
  person(user: number): string;
  /** The company's people (humans) a Company ID join may join as; their names go to the joining side in the answer to remote1. */
  people(): Array<{ n: number; name: string }>;
  /** The user whose device the key `pub` already is here (a join whose answer got lost), else undefined. */
  listedUser(pub: string): number | undefined;
  /** May the device with key `decider` (undefined: this one) accept for `forUser`? `own`: only that user's devices (My ID). `agent`: an agent's Accept (Naming.byAgent), which this device takes only in Trust AI mode (2.1.82). A refusal text, else undefined. */
  mayAccept(decider: string | undefined, forUser: number | 'new', own?: boolean, agent?: boolean): string | undefined;
  /** The same for a decline (company/rules.ts mayDecline). */
  mayDecline(decider: string | undefined, forUser: number | 'new', own?: boolean): string | undefined;
  /** Stores the accepted device, makes the numbers and returns the grant to hand over (remote/accept.ts). Throws to refuse. */
  link(accepted: Accepted): Promise<unknown>;
  /** The user as whom this phone comes in with no Accept, because it deleted the company itself (service.ts back); else undefined. */
  back(back: Back, info: JoinerInfo, mark?: string): Promise<number | undefined>;
  /** An accepted device could not be added: tell the person here once, with the reason the device gets. */
  notLinked(note: { title: string; body: string }): void;
  /** A request is shown: tell the person once (a notification). */
  shown(view: RemoteIncoming): void;
  changed(): void;
  log: { info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void };
  /** How it stands with the request without the server that an old one says it is as well (typed-requests.ts). */
  twin?(both: string): Twin;
  /** The join codes made here (invites.ts); absent: a request that names one is refused. */
  invites?: {
    known(id: unknown, pub: string): Refusal | undefined;
    redeem(id: string, secret: Uint8Array, pub: string): Promise<Redeemed | Refusal>;
  };
}
