// The joining side's shapes and pure checks (join.ts, split off 21.12.2026 to stay under the size limit): what join.ts
// needs from the runtime (JoinDeps), what a request in flight holds (Outgoing), what the text given names (readTarget),
// whether a certificate proves its digits, and what this device says when the other one refuses or declines. After nine typed
// digits nothing proves the other device before `proved`: until then its names stay out of the view while the code shows, and
// every sentence is this device's own, picked by the error's code.
// Owns: these types and functions. Never: network, state or a timer of its own, or a sentence of a device that is not proven.

import type { RemoteOutgoing } from '../../shared/model/remote.ts';
import { b64url } from '../../shared/bytes.ts';
import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import { maskedDigits } from '../../shared/text/device-label.ts';
import { certOk, companyIdMatches, isInvite, personalIdOf, readInvite, readPairCode, type InviteCode } from '../../shared/company/index.ts';
import { workingFirst, type JoinerInfo } from '../devices/pair-proof.ts';
import type { FindBy, Proven } from './find.ts';
import type { Meaning, Timers } from './requests.ts';

export interface JoinDeps {
  now(): number;
  timers: Timers;
  self(): JoinerInfo;
  signer: { sign(data: Uint8Array): Uint8Array };
  /** Devices of the company `code` and `by` name (remote/find.ts findCode); none: rejects not_found. */
  find(code: string, by: FindBy, at?: string): Promise<Proven[]>;
  /** Why this device may not join (it is in another company with linked devices), else undefined. */
  refusal?(): string | undefined;
  /** Why this device may not join the company with this key: another company folder on this PC holds it (already-here.ts). */
  alreadyHere?(company: string): string | undefined;
  /** Keeps the peer listener open while the request runs (the other device dials the addresses sent). */
  holdListener(): Promise<(() => void) | undefined>;
  /** POST JSON to `<address>/peer/pair` (or `relay:<fp>`); plain Error on network failure or timeout. */
  post(address: string, body: unknown, options: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown>;
  /** Applies the opened grant from the device that accepted (grant.ts) and dials the company; throws to fail. `company`: the key of the company asked. */
  joined(grant: unknown, holder: JoinerInfo, name: string | undefined, company: string): Promise<void>;
  changed(): void;
  log: { info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void };
}

/**
 * `code`: a Company ID, My ID, the QR's link (with the company's key) or a join code (AJ1-…); `name`: the name I propose
 * for my person (a Company ID join – a join code names it itself); `agent`: an agent asked that is not trusted to – the
 * person says yes first.
 */
export interface ConnectInput { code: string; name?: string; agent?: boolean }

export interface Outgoing {
  view: RemoteOutgoing; address: string; session: string; key: Uint8Array; t: Uint8Array; info: JoinerInfo;
  ephA: Uint8Array; ephB: Uint8Array; commit: string; abort: AbortController; release?: () => void; yes?: unknown;
  /** The company asked: the key that signed the answering device's certificate. Its answer has to be of this one. */
  company: string;
  /** Asked with nine digits alone, so this device does not know the company's key yet. */
  typed?: boolean;
  /** The other device takes the code this one shows. An older one does not: it shows a code too, and here it is typed (join.ts check). */
  types?: boolean;
  /** The four digits this device made itself, the last ones of the eight it shows. They go to no other device. */
  mine?: string;
  /** Wrong answers over those four so far, by this device's own count (typed-code.ts judgeTyped). */
  wrong?: number;
  /** The other device showed that its person typed those four: only now an answer is taken. */
  proved?: boolean;
  /** What the other side calls itself, kept out of the view while eight digits show. */
  names?: Partial<Pick<RemoteOutgoing, 'company' | 'person' | 'name' | 'people'>>;
  /** An older device's code, until it was typed here: in no view, tool answer or log. */
  expected?: string;
  /** The wait for the answer runs. */
  waiting?: boolean;
  /** A name on its way (rename): resolves once it is settled. */
  naming?: Promise<void>;
  /** A join code's secret, until it went (remoteInvite). */
  invite?: InviteCode;
  beside?: Beside;
}

/** The way without the server that runs beside a request (join-lanes.ts). */
export interface Beside {
  /** The last four of the eight digits, the same ones that stand on the screen for the other way. */
  digits: string;
  /** Names the other way's request to a device that hears both (devices/typed-twins.ts); '' when there is none. */
  ask2: string;
  /** Asked right before this way brings the device in (or gives a join code's secret away). False: the other one did. */
  claim(): boolean;
  /** How it ended, unless it was cancelled here. `final`: declined or answered wrong, which ends the other way too. */
  ended(view: RemoteOutgoing, final: boolean): void;
}

/** What the text given names: the digits to look for, what narrows the search, a join code whole. Throws bad_request. */
export function readTarget(text: string): { code: string; by: FindBy; invite?: InviteCode } {
  try {
    if (isInvite(text)) { const invite = readInvite(text); return { code: invite.companyId, by: { bind: b64url(invite.bind) }, invite }; }
    const { digits, company } = readPairCode(text);
    return { code: digits, by: company ? { company } : {} };
  } catch (error) { throw new WorkforceError('bad_request', error instanceof Error ? error.message : String(error)); }
}

/** The company key when `cert` (checked for `pub`) proves `code` with this meaning, else undefined. */
export async function provesCode(cert: unknown, pub: string, code: string, meaning: Meaning): Promise<string | undefined> {
  const proof = await certOk(cert, pub);
  if (!proof) return undefined;
  const ok = meaning.kind === 'company' ? await companyIdMatches(proof.company, code) : meaning.user !== undefined && (await personalIdOf(proof.company, meaning.user)) === code;
  return ok ? proof.company : undefined;
}

/** The view while eight digits show, and the names it goes without until the other device is proven, those of `people` too. */
export function withoutNames({ company, person, name, people, ...view }: RemoteOutgoing): Pick<Outgoing, 'view' | 'names'> {
  return { view, names: { ...(company ? { company } : {}), ...(person ? { person } : {}), ...(name ? { name } : {}), ...(people ? { people } : {}) } };
}

/** The device a request goes to, and what is known about it. */
export type Asked = Pick<Outgoing, 'address' | 'typed' | 'proved'>;
const unproven = (to: Asked): boolean => to.typed === true && !to.proved;
const KNOWN_CODES: ReadonlySet<string> = new Set(['bad_request', 'not_found', 'conflict', 'forbidden', 'rate_limited', 'unavailable']);
export const NAME_OR_EARLIER = 'The name you join with may be taken there, or an earlier request of this device still waits. Try another name, wait a minute, or use the QR code.';
const OWN_TEXT: Readonly<Record<string, string>> = {
  conflict: NAME_OR_EARLIER,
  rate_limited: 'The other device takes no more requests right now. Try again in a few minutes.',
  unavailable: 'The other device is not reachable.',
};
export const NOT_TAKEN = 'The other device did not take the request. Look there for the reason, update Autark on both, or ask again with the QR code.';
export const NOT_ACCEPTED = 'The other device did not accept. Look there for the reason, or ask again with the QR code.';

/** What a proven device said, as one plain line. */
const oneLine = (text: unknown): string =>
  (typeof text === 'string' ? maskedDigits(text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 200) : '');

/** The error a refused step ends with. */
export function refusalOf(to: Asked, error: unknown): WorkforceError {
  const { code: said, message } = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown };
  const code = (KNOWN_CODES.has(String(said)) ? said : 'forbidden') as ErrorCode;
  return new WorkforceError(code, unproven(to) ? OWN_TEXT[code] ?? NOT_TAKEN : oneLine(message) || 'The other device refused the request.');
}

/** After a broken connection: a person there may have accepted without this device hearing of it. With four digits of its own (`mine`) only once they were typed there. */
export const mayBeListed = (out: Pick<Outgoing, 'mine' | 'proved'>): boolean => !out.mine || out.proved === true;
export const LOST = 'The connection to the other device was lost. If you accepted there, its Settings › Devices may list an unused PC: remove it, then ask again.';
/** Why a request ends whose connection does not come back; the phones say the same (RemotePair.java, RemotePair.swift). */
export const awayText = (out: Pick<Outgoing, 'mine' | 'proved'>): string =>
  (mayBeListed(out) ? LOST : 'The other device is not reachable any more. Check the internet on both devices, then try again.');

/** Why a request was declined. */
export const declinedText = (to: Asked, reason: unknown): string => (unproven(to) ? NOT_ACCEPTED : oneLine(reason) || 'The other device declined.');

/** The http(s) address that answered first, then the other device's own list (a meeting-server route is no address to store). */
export function directFirst(address: string, reported: readonly string[]): string[] {
  return /^https?:\/\//.test(address) ? workingFirst(address, reported) : [...reported].slice(0, 8);
}

/** Refusals after which the next device found is asked (a stale or wrong entry); a busy device or an open request stops the search. */
export const NEXT_ON: ReadonlySet<string> = new Set(['unavailable', 'not_found', 'forbidden', 'bad_request']);

/** A clear no to a name (taken, or the request is over): the company did not take it. */
export const refused = (error: unknown) => error instanceof WorkforceError && (error.code === 'conflict' || error.code === 'not_found');

/** Waits this long, or until the request ends. */
export function pause(timers: Timers, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => { signal.removeEventListener('abort', done); timers.clear(handle); resolve(); };
    const handle = timers.set(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}
