// The joining side's shapes and pure checks (join.ts, split off 21.12.2026 to stay under the size limit): what join.ts
// needs from the runtime (JoinDeps), what a request in flight holds (Outgoing), whether a certificate proves the code
// typed, which devices a join code's bind names, and the plain-text helpers for what the other device says.
// Owns: these types and functions. Never: network, timers or state.

import type { JoinKind, RemoteOutgoing } from '../../shared/model/remote.ts';
import { bindsTo, certOk, companyIdOf, personalIdOf, type InviteCode } from '../../shared/company/index.ts';
import { workingFirst, type JoinerInfo } from '../devices/pair-proof.ts';
import type { Proven } from './find.ts';
import type { Meaning, Timers } from './requests.ts';

export interface JoinDeps {
  now(): number;
  timers: Timers;
  self(): JoinerInfo;
  signer: { sign(data: Uint8Array): Uint8Array };
  /** Devices of the company `code` names (remote/find.ts findCode); none: rejects not_found. */
  find(code: string, at?: string): Promise<Proven[]>;
  /** Why this device may not join (it is in another company with linked devices), else undefined. */
  refusal?(): string | undefined;
  /** Why this device may not join the company with this key: another company folder on this PC holds it (already-here.ts). */
  alreadyHere?(company: string): string | undefined;
  /** Keeps the peer listener open while the request runs (the other device dials the addresses sent). */
  holdListener(): Promise<(() => void) | undefined>;
  /** POST JSON to `<address>/peer/pair` (or `relay:<fp>`); plain Error on network failure or timeout. */
  post(address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown>;
  /** Applies the opened grant from the device that accepted (grant.ts) and dials the company; throws to fail. `kind`: what the code was. */
  joined(grant: unknown, holder: JoinerInfo, name?: string, kind?: JoinKind): Promise<void>;
  changed(): void;
  log: { info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void };
}

/**
 * `code`: a Company ID, My ID, the QR's link or a join code (AJ1-…); `name`: the name I propose for my person (a Company
 * ID join – a join code names it itself); `agent`: an agent asked that is not trusted to – the person says yes first.
 */
export interface ConnectInput { code: string; name?: string; agent?: boolean }

export interface Outgoing {
  view: RemoteOutgoing; address: string; session: string; key: Uint8Array; t: Uint8Array; info: JoinerInfo;
  ephA: Uint8Array; ephB: Uint8Array; commit: string; abort: AbortController; release?: () => void; yes?: unknown;
  /** A name on its way (rename): resolves once it is settled. */
  naming?: Promise<void>;
  /** A join code's secret, until it went (remoteInvite). */
  invite?: InviteCode;
}

export const NO_INVITE_DEVICE = 'No device of the company that made this join code is online. Start that device, or check that this one reaches the meeting server.';

/** The company key when `cert` (checked for `pub`) proves `code` with this meaning, else undefined. */
export async function provesCode(cert: unknown, pub: string, code: string, meaning: Meaning): Promise<string | undefined> {
  const proof = await certOk(cert, pub);
  if (!proof) return undefined;
  const ok = meaning.kind === 'company' ? (await companyIdOf(proof.company)) === code : meaning.user !== undefined && (await personalIdOf(proof.company, meaning.user)) === code;
  return ok ? proof.company : undefined;
}

/** The device found whose company key and own key the join code's bind names – the one that made it (ask() checks the answer is that key). */
export async function bound(found: readonly Proven[], invite: InviteCode): Promise<Proven[]> {
  const ok = await Promise.all(found.map((candidate) => bindsTo(invite, candidate.proof.company, candidate.pub)));
  return found.filter((_, index) => ok[index]);
}

export function labelOfReason(reason: string): string {
  return reason.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'The other device declined.';
}

/** The http(s) address that answered first, then the other device's own list (a meeting-server route is no address to store). */
export function directFirst(address: string, reported: readonly string[]): string[] {
  return /^https?:\/\//.test(address) ? workingFirst(address, reported) : [...reported].slice(0, 8);
}
