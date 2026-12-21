// The joining side of a pairing request (identity-sync §3.4, P5 30.11.2026): "Enter a code" – a Company ID or My ID, typed
// or the QR's link. Finds a device of that company (remote/find.ts: this network, then the meeting server), asks it
// (remote1 with the code), checks that the device's certificate proves the code (the company key signed it; the code is
// that key's Company ID or the Personal ID of the user it answered for), runs the exchange of shared/link/sas.ts, shows the
// 4-digit code here while a person on a device of the company decides, and holds one long remote3 request at a time
// (≤ 55 s, sent again while open). Accepted: the grant opens with the session key only (shared/company/proofs.ts) and
// grant.ts applies it – this device holds the company key, its certificate and row, the lists – and dials the company's
// devices. A network failure is retried on the link pace until the request expired on both sides; giving up tells the
// other device (remoteCancel). A Company ID join names whom this device joins as (CEO 17.12.2026): the profile's name
// first, then one of the company's people (remote1's `people`) or a new name (`joinAs`) – sent as remoteName, MAC'd; the
// accepting side only accepts or declines.
// An agent's request (devices.connect) stops at 'confirm' until the person here says yes (`confirm`) or cancels.
// Several devices found are asked in order until one answers (a stale entry does not end the search).
// CEO 21.12.2026: a company already in another company folder on this PC (already-here.ts) is refused once the devices
// found prove its key – before anything is sent to them.
// A join code (2.1.87, 21.12.2026 – shared/company/invite.ts): its Company ID finds the devices, only those whose company
// key the code's bind names are asked, remote1 names the code by its public id, and after remote2 the secret goes sealed
// under the session key (remoteInvite). Nothing shows: the device that made the code accepts at once, and the wait
// collects the grant as always. The secret stays in memory for that one step and in no view or log.
// Owns: the outgoing request and its waiting chain. Never: applies a grant that did not open with the session key, or
// waits without a request in flight (no timer polling).

import { randomBytes } from 'node:crypto';
import type { JoinKind, RemoteOutgoing } from '../../shared/model/remote.ts';
import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import {
  GRANT_MAX, bindsTo, certOk, companyIdOf, inviteIdOf, isInvite, openGrant, personalIdOf, readAddress, readCode, readInvite, sealInvite, type InviteCode,
} from '../../shared/company/index.ts';
import { b64url, fingerprintOf, fromB64url } from '../devices/keys.ts';
import { parseJoiner, workingFirst, type JoinerInfo } from '../devices/pair-proof.ts';
import { notFoundText, refuseHeld, type Proven } from './find.ts';
import { COMMIT_TTL_MS, DELIVERY_GRACE_MS, GRANT_PART, IDENTITY_FAILED, PAIR_PROTOCOL, REQUEST_TTL_MS, WAIT_MAX_MS, roleText, type Meaning, type Timers } from './requests.ts';
import { sas } from '../../shared/link/index.ts';

const STEP_TIMEOUT_MS = 15_000;
/** A long grant comes in pieces (requests.ts GRANT_PART), up to what openGrant takes. */
const PARTS_MAX = Math.ceil(GRANT_MAX / GRANT_PART);
/** One piece is asked for this often; past its burst the meeting server lets one request through every 2 s. */
const PART_TRIES = 4;
const PART_PAUSE_MS = 2_500;
const KNOWN_CODES: ReadonlySet<string> = new Set(['bad_request', 'not_found', 'conflict', 'forbidden', 'rate_limited', 'unavailable']);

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
  /** Applies the opened grant from the device that accepted (grant.ts) and dials the company; throws to fail. */
  joined(grant: unknown, holder: JoinerInfo, name?: string): Promise<void>;
  changed(): void;
  log: { info(message: string, data?: Record<string, unknown>): void; warn(message: string, data?: Record<string, unknown>): void };
}

/**
 * `code`: a Company ID, My ID, the QR's link or a join code (AJ1-…); `name`: the name I propose for my person (a Company
 * ID join – a join code names it itself); `agent`: an agent asked – the person says yes first.
 */
export interface ConnectInput { code: string; name?: string; agent?: boolean }

interface Outgoing {
  view: RemoteOutgoing; address: string; session: string; key: Uint8Array; t: Uint8Array; info: JoinerInfo;
  ephA: Uint8Array; ephB: Uint8Array; commit: string; abort: AbortController; release?: () => void; yes?: unknown;
  /** A name on its way (rename): resolves once it is settled. */
  naming?: Promise<void>;
  /** A join code's secret, until it went (remoteInvite). */
  invite?: InviteCode;
}

export const NO_INVITE_DEVICE ='No device of the company that made this join code is online. Start that device, or check that this one reaches the meeting server.';

/** How long a person's yes may take: within the other device's time for remote2, with a margin for the way. */
export const CONFIRM_MS = COMMIT_TTL_MS - 10_000;
/** Refusals after which the next device found is asked (a stale or wrong entry); a busy device or an open request stops the search. */
const NEXT_ON: ReadonlySet<string> = new Set(['unavailable', 'not_found', 'forbidden', 'bad_request']);

const NAME_UNKNOWN = 'The other device did not confirm the name. Ask again.';
/** A clear no to a name (taken, or the request is over): the company did not take it. */
const refused = (error: unknown) => error instanceof WorkforceError && (error.code === 'conflict' || error.code === 'not_found');

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const labelOf = (name: string) => plainLabel(name) || 'Device';

/** True when `cert` (checked for `pub`) proves `code` with this meaning. */
async function provesCode(cert: unknown, pub: string, code: string, meaning: Meaning): Promise<string | undefined> {
  const proof = await certOk(cert, pub);
  if (!proof) return undefined;
  const ok = meaning.kind === 'company' ? (await companyIdOf(proof.company)) === code : meaning.user !== undefined && (await personalIdOf(proof.company, meaning.user)) === code;
  return ok ? proof.company : undefined;
}

export class RemoteJoiner {
  private readonly deps: JoinDeps;
  private current?: Outgoing;
  private last?: RemoteOutgoing;
  private starting = false;

  constructor(deps: JoinDeps) { this.deps = deps; }

  /** The request this device made (open or its last outcome), for the Devices page. */
  outgoing(): RemoteOutgoing | undefined { return this.current?.view ?? this.last; }

  async connect(input: ConnectInput): Promise<RemoteOutgoing> {
    if (this.starting) throw new WorkforceError('conflict', 'A request is starting already. Try again in a moment.');
    this.starting = true;
    try { return await this.start(input); } finally { this.starting = false; }
  }

  /** Cancels the open request (the other device's row closes) or closes the last outcome. */
  cancel(): void { void this.withdraw(); }

  private async start(input: ConnectInput): Promise<RemoteOutgoing> {
    let code: string;
    let invite: InviteCode | undefined;
    try {
      if (isInvite(input.code)) code = (invite = readInvite(input.code)).companyId;
      else code = readCode(input.code);
    } catch (error) { throw new WorkforceError('bad_request', errorText(error)); }
    const refusal = this.deps.refusal?.();
    if (refusal) throw new WorkforceError('conflict', refusal);
    const at = invite ? undefined : readAddress(input.code);
    let found = await this.deps.find(code, at);
    if (invite) found = await bound(found, invite); // a key ground to the same Company ID is not asked
    if (!found.length) throw new WorkforceError('not_found', invite ? NO_INVITE_DEVICE : notFoundText());
    refuseHeld(found, (company) => this.deps.alreadyHere?.(company)); // a company already on this PC: its devices are not asked at all
    await this.withdraw(); // one request at a time: the other device hears of the old one's end first
    this.last = undefined;
    const release = await this.deps.holdListener();
    try {
      const out = await this.askFirst(found, code, invite ? undefined : input.name, invite);
      out.release = release;
      if (input.agent) return this.holdForYes(out);
      await this.reveal(out);
      return await this.begin(out);
    } catch (error) {
      release?.();
      throw error;
    }
  }

  /** The person's yes to an agent's request – it goes on (remote2) and shows its code. */
  async confirm(): Promise<RemoteOutgoing> {
    const out = this.current;
    if (!out || out.view.status !== 'confirm') throw new WorkforceError('not_found', 'No request of this device waits for your yes.');
    if (this.starting) throw new WorkforceError('conflict', 'A request is starting already. Try again in a moment.');
    this.starting = true;
    try {
      this.deps.timers.clear(out.yes);
      await this.reveal(out);
    } catch (error) {
      this.end(out, 'failed', error instanceof WorkforceError ? error.message : 'The other device is not reachable.');
      void this.tellCancel(out);
      throw error;
    } finally {
      this.starting = false;
    }
    if (this.current !== out) throw new WorkforceError('not_found', 'This request was cancelled.');
    return this.begin(out);
  }

  private holdForYes(out: Outgoing): RemoteOutgoing {
    out.view = { ...out.view, status: 'confirm', expiresAt: this.deps.now() + CONFIRM_MS };
    this.current = out;
    out.yes = this.deps.timers.set(() => {
      if (this.current !== out || out.view.status !== 'confirm') return;
      this.end(out, 'expired', 'Nobody said yes in time.');
      void this.tellCancel(out);
    }, CONFIRM_MS);
    this.deps.changed();
    return out.view;
  }

  private async begin(out: Outgoing): Promise<RemoteOutgoing> {
    this.current = out;
    this.deps.changed();
    if (out.view.myName) await this.firstName(out, out.view.myName);
    if (this.current === out) void this.wait(out);
    return out.view;
  }

  /** The name given with the code. Any failure ends the request: refused, this device would join as a new person; unanswered, under a name it cannot know. */
  private async firstName(out: Outgoing, name: string): Promise<void> {
    try { await this.rename(out, name); } catch (error) { this.endUnnamed(out, errorText(error)); }
  }

  /**
   * Tells the company a name, one at a time. Refused: the name it has stays. No clear answer: the request ends. An
   * acceptance that arrives meanwhile waits for this (accepted), so it is never applied under a name nobody confirmed.
   */
  private rename(out: Outgoing, name: string): Promise<void> {
    const sent = (out.naming ?? Promise.resolve()).then(async () => {
      if (this.current !== out) throw new WorkforceError('not_found', 'This request is no longer open.');
      try { await this.sendName(out, name); } catch (error) {
        if (refused(error)) throw error;
        this.nameUnknown(out, error);
        throw new WorkforceError('unavailable', NAME_UNKNOWN);
      }
      if (this.current === out) out.view = { ...out.view, myName: name };
    });
    const settled: Promise<void> = sent.catch(() => undefined).then(() => { if (out.naming === settled) out.naming = undefined; });
    out.naming = settled;
    return sent;
  }

  /** No clear answer to a name: the company may hold it or the one before, so nobody should accept this request. */
  private nameUnknown(out: Outgoing, error: unknown): void {
    this.deps.log.warn('name not confirmed', { error: errorText(error) });
    this.endUnnamed(out, NAME_UNKNOWN);
  }

  private endUnnamed(out: Outgoing, reason: string): void {
    if (this.current !== out) return; // decided or withdrawn meanwhile
    this.end(out, 'failed', reason);
    void this.tellCancel(out);
  }

  private async withdraw(): Promise<void> {
    const open = this.current;
    const had = Boolean(open ?? this.last);
    if (open) this.finish(open, 'cancelled');
    this.last = undefined;
    if (had) this.deps.changed();
    if (open) await this.tellCancel(open);
  }

  private async tellCancel(out: Outgoing): Promise<unknown> {
    const body = { kind: 'remoteCancel', session: out.session, mac: await sas.mac(out.key, 'remote-cancel', out.session) };
    return this.deps.post(out.address, body, { timeoutMs: 3_000 }).catch(() => undefined);
  }

  /** Whom this device joins as (a Company ID request): one of the company's people, or a new person's name. */
  async joinAs(name: string): Promise<RemoteOutgoing> {
    const out = this.current;
    const label = plainLabel(name, 80);
    if (!out || out.view.kind !== 'company' || !label) throw new WorkforceError('not_found', 'No request of this device asks a company by its Company ID.');
    if (out.view.invite) throw new WorkforceError('conflict', 'A join code names whom this device joins as.');
    if (out.view.status === 'waiting') await this.rename(out, label);
    else out.view = { ...out.view, myName: label };
    this.deps.changed();
    return out.view;
  }

  private async sendName(out: Outgoing, name: string): Promise<void> {
    await this.call(out.address, { kind: 'remoteName', session: out.session, name, mac: await sas.mac(out.key, 'remote-name', out.session, name) }, STEP_TIMEOUT_MS);
  }

  // ---------------------------------------------------------------- the exchange

  private async askFirst(found: readonly Proven[], code: string, name: string | undefined, invite?: InviteCode): Promise<Outgoing> {
    let first: unknown;
    for (const candidate of found) {
      try { return await this.ask(candidate, code, name, invite); } catch (error) {
        if (!(error instanceof WorkforceError) || !NEXT_ON.has(error.code)) throw error;
        first ??= error;
        this.deps.log.warn('pairing request: next device found', { deviceId: candidate.deviceId, error: errorText(error) });
      }
    }
    throw first;
  }

  /** remote1: the other device's identity, its commitment, what the code means there and its certificate proving it. */
  private async ask(candidate: Proven, code: string, name: string | undefined, invite?: InviteCode): Promise<Outgoing> {
    const mine = this.deps.self();
    const eph = await sas.newEphemeral();
    const named = invite ? { invite: await inviteIdOf(invite.secret) } : {};
    const first = await this.postAny(candidate.addresses, { kind: 'remote1', v: PAIR_PROTOCOL, device: mine, eph: b64url(eph.pub), code, ...named });
    const reply = first.reply;
    const info = parseJoiner(reply.device);
    const ephA = sas.bytesOf(reply.eph);
    const commit = typeof reply.commit === 'string' ? reply.commit : '';
    const session = typeof reply.session === 'string' ? reply.session : '';
    const kind: JoinKind | undefined = reply.kind === 'company' || reply.kind === 'personal' ? reply.kind : undefined;
    const meaning: Meaning | undefined = kind ? { kind, ...(kind === 'personal' && Number.isSafeInteger(reply.user) ? { user: reply.user as number } : {}) } : undefined;
    if (!info || !ephA || !commit || !session || !meaning || (kind === 'personal' && meaning.user === undefined)) throw new WorkforceError('bad_request', 'Update Autark on the other device.');
    const company = await provesCode(reply.cert, info.pub, code, meaning);
    if (info.id !== candidate.deviceId || info.pub !== candidate.pub || !company || company !== candidate.proof.company) {
      throw new WorkforceError('forbidden', 'A different device answered than the one found under this code.');
    }
    const t = await sas.transcript(info, mine, ephA, eph.pub, commit, roleText(meaning));
    const companyName = plainLabel(reply.company, 80);
    const person = kind === 'personal' ? plainLabel(reply.person, 80) : '';
    const myName = kind === 'company' ? plainLabel(name, 80) : '';
    const people = kind === 'company' && !invite && Array.isArray(reply.people) ? reply.people.map((entry) => plainLabel(entry, 80)).filter(Boolean).slice(0, 200) : [];
    const view: RemoteOutgoing = {
      id: `ro_${randomBytes(8).toString('hex')}`, typed: code, kind, ...(companyName ? { company: companyName } : {}), ...(person ? { person } : {}), ...(myName ? { myName } : {}), ...(people.length ? { people } : {}), ...(invite ? { invite: true } : {}),
      deviceId: info.id, name: labelOf(info.name), fingerprint: fingerprintOf(fromB64url(info.pub)), code: '', status: 'waiting', expiresAt: this.deps.now() + REQUEST_TTL_MS,
    };
    const out: Outgoing = {
      view, address: first.address, session, key: await sas.sessionKey(eph.privateKey, ephA, t), t,
      info: { ...info, addresses: directFirst(first.address, info.addresses) }, ephA, ephB: eph.pub, commit, abort: new AbortController(),
      ...(invite ? { invite } : {}),
    };
    if (invite && (reply.invite !== true || kind !== 'company')) { // an Autark before join codes: it would show the request – not this way
      void this.tellCancel(out);
      throw new WorkforceError('not_found', 'The device that answered does not know join codes. Update Autark on the device that made the code.');
    }
    return out;
  }

  /** remote2: both sides prove their keys and reveal their nonces – the code shows on both screens. */
  private async reveal(out: Outgoing): Promise<void> {
    const nb = sas.newNonce();
    const second = await this.call(out.address, { kind: 'remote2', session: out.session, nb: b64url(nb), sig: b64url(this.deps.signer.sign(sas.signedBytes('B', out.t))) }, STEP_TIMEOUT_MS);
    const na = sas.bytesOf(second.na, 16);
    if (!na || (await sas.commitment(out.ephA, out.ephB, na)) !== out.commit || !(await sas.verifySide(out.info.pub, 'A', out.t, second.sig))) {
      throw new WorkforceError('forbidden', IDENTITY_FAILED);
    }
    if (out.invite) return this.prove(out);
    out.view = { ...out.view, code: await sas.matchCode(out.t, na, nb), status: 'waiting', expiresAt: this.deps.now() + REQUEST_TTL_MS };
    this.deps.log.info('pairing request sent', { id: out.view.id, kind: out.view.kind });
  }

  /**
   * A join code's secret, sealed under this request's key – both keys are proven by now, so only the device that answered
   * opens it. Its answer: accepted (the wait collects the grant), or why not (used, expired, revoked, not valid).
   */
  private async prove(out: Outgoing): Promise<void> {
    const secret = out.invite!.secret;
    out.invite = undefined; // it goes once
    const reply = await this.call(out.address, { kind: 'remoteInvite', session: out.session, sealed: await sealInvite(out.key, out.t, secret) }, STEP_TIMEOUT_MS);
    if (reply.status !== 'accepted') throw new WorkforceError('bad_request', 'Update Autark on the device that made the join code.');
    out.view = { ...out.view, status: 'waiting', expiresAt: this.deps.now() + REQUEST_TTL_MS };
    this.deps.log.info('pairing request sent with a join code', { id: out.view.id });
  }

  /** One remote3 at a time until the other side decides or the request ends; network failures on the link pace. */
  private async wait(out: Outgoing): Promise<void> {
    const deadline = out.view.expiresAt + DELIVERY_GRACE_MS;
    let failures = 0;
    while (this.current === out && out.view.status === 'waiting') {
      const started = this.deps.now();
      let reply: Record<string, unknown>;
      try {
        reply = await this.call(out.address, { kind: 'remote3', session: out.session, parts: true, mac: await sas.mac(out.key, 'remote-wait', out.session) }, WAIT_MAX_MS + 15_000, out.abort.signal);
        failures = 0;
      } catch (error) {
        if (out.abort.signal.aborted || this.current !== out) return;
        this.deps.log.warn('pairing wait failed', { error: errorText(error) });
        if (this.deps.now() >= deadline) return this.giveUp(out);
        failures++;
        await this.pause(Math.min(againIn(failures, PACE.link), Math.max(0, deadline - this.deps.now())), out.abort.signal);
        continue;
      }
      if (this.current !== out) return;
      if (reply.status === 'accepted') return this.accepted(out, reply);
      if (reply.status === 'declined') return this.end(out, 'declined', typeof reply.reason === 'string' ? labelOfReason(reply.reason) : 'The other device declined.');
      if (reply.status !== 'pending') return this.end(out, 'expired', 'Nobody accepted it in time.');
      if (this.deps.now() - started < 1_000) await this.pause(3_000, out.abort.signal); // an early answer never spins
    }
  }

  private giveUp(out: Outgoing): void {
    this.end(out, 'failed', 'The other device is not reachable any more.');
    void this.tellCancel(out);
  }

  private async accepted(out: Outgoing, reply: Record<string, unknown>): Promise<void> {
    const info = parseJoiner(reply.device);
    if (!info || info.id !== out.info.id || info.pub !== out.info.pub || !sas.macOk(await sas.mac(out.key, 'remote-accept', reply.device, b64url(out.t)), reply.mac)) {
      return this.end(out, 'failed', 'The other device could not prove its identity.');
    }
    const sealed = reply.parts === undefined ? reply.grant : await this.collect(out, reply.parts);
    if (this.current !== out) return; // withdrawn while the pieces came
    if (sealed === undefined) return this.end(out, 'failed', 'The other device accepted, but its answer did not arrive completely. Ask again.');
    const grant = await openGrant(out.key, out.t, sealed);
    if (grant === undefined) return this.end(out, 'failed', 'The answer did not open with this request\'s key – update Autark on both devices.');
    while (out.naming) await out.naming;
    if (this.current !== out) return; // withdrawn while the answer was checked, or its name stayed unconfirmed
    try {
      await this.deps.joined(grant, { ...out.info, name: labelOf(info.name) }, out.view.myName || undefined);
    } catch (error) {
      this.deps.log.warn('company answer not applied', { error: errorText(error), stack: (error as Error)?.stack?.slice(0, 600) });
      return this.end(out, 'failed', `This device could not take the company's answer: ${errorText(error)}`);
    }
    this.end(out, 'accepted');
  }

  /** The sealed grant from its pieces, undefined when one does not come; only the whole opens. */
  private async collect(out: Outgoing, parts: unknown): Promise<string | undefined> {
    if (!Number.isSafeInteger(parts) || (parts as number) < 1 || (parts as number) > PARTS_MAX) return undefined;
    let sealed = '';
    for (let part = 0, tries = 0; part < (parts as number);) {
      try {
        const body = { kind: 'remote3', session: out.session, part, mac: await sas.mac(out.key, 'remote-part', out.session, part) };
        const reply = await this.call(out.address, body, STEP_TIMEOUT_MS, out.abort.signal);
        if (reply.status !== 'part' || reply.part !== part || typeof reply.grant !== 'string') return undefined; // the request ended there
        sealed += reply.grant;
        part++;
        tries = 0;
      } catch (error) {
        if (out.abort.signal.aborted) return undefined;
        this.deps.log.warn('pairing answer: a piece did not come', { part, of: parts, error: errorText(error) });
        if (++tries >= PART_TRIES) return undefined;
        await this.pause(PART_PAUSE_MS, out.abort.signal);
      }
    }
    return sealed;
  }

  private end(out: Outgoing, status: RemoteOutgoing['status'], reason?: string): void {
    if (this.current !== out) return;
    this.finish(out, status, reason);
    this.last = out.view;
    this.deps.changed();
  }

  private finish(out: Outgoing, status: RemoteOutgoing['status'], reason?: string): void {
    out.view = { ...out.view, status, ...(reason ? { reason } : {}) };
    this.deps.timers.clear(out.yes);
    out.abort.abort();
    out.release?.();
    out.release = undefined;
    if (this.current === out) this.current = undefined;
    this.deps.log.info('pairing request ended', { id: out.view.id, status });
  }

  private pause(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const done = () => { signal.removeEventListener('abort', done); this.deps.timers.clear(handle); resolve(); };
      const handle = this.deps.timers.set(done, ms);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  // ---------------------------------------------------------------- transport

  private async call(address: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const reply = (await this.deps.post(address, body, { timeoutMs, signal })) as { ok?: unknown; error?: { code?: string; message?: string } } & Record<string, unknown>;
    if (reply?.ok === true) return reply;
    const code = (KNOWN_CODES.has(String(reply?.error?.code)) ? reply.error!.code : 'forbidden') as ErrorCode;
    throw new WorkforceError(code, typeof reply?.error?.message === 'string' ? reply.error.message.slice(0, 300) : 'The other device refused the request.');
  }

  /** remote1 to the first address that answers; an answer (even a refusal) ends the search. */
  private async postAny(addresses: string[], body: unknown): Promise<{ reply: Record<string, unknown>; address: string }> {
    let last: unknown;
    for (const address of addresses) {
      try { return { reply: await this.call(address, body, STEP_TIMEOUT_MS), address }; } catch (error) {
        if (error instanceof WorkforceError) throw error;
        last = error;
      }
    }
    this.deps.log.warn('pairing request: no address answered', { error: errorText(last) });
    throw new WorkforceError('unavailable', 'The other device is not reachable.');
  }
}

/** The devices found whose company key the join code's bind names. */
async function bound(found: readonly Proven[], invite: InviteCode): Promise<Proven[]> {
  const ok = await Promise.all(found.map((candidate) => bindsTo(invite, candidate.proof.company)));
  return found.filter((_, index) => ok[index]);
}

function labelOfReason(reason: string): string {
  return reason.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'The other device declined.';
}

/** The http(s) address that answered first, then the other device's own list (a meeting-server route is no address to store). */
function directFirst(address: string, reported: readonly string[]): string[] {
  return /^https?:\/\//.test(address) ? workingFirst(address, reported) : [...reported].slice(0, 8);
}
