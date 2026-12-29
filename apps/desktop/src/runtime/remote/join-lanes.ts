// This device asks to join a company two ways at once (29.12.2026): without the server (devices/typed.ts, over public relays
// and in the home network) and, for companies whose devices are older, the way with it (join.ts). The person sees one request:
// four digits for a Company ID, nothing to compare for a QR code or a join code. A way that finds nobody never ends the other
// one. One device is brought in once: `#claim` is the only place that says which way does it – the new one with the first
// right proof, the old one right before it would store – and the other is stopped before anything is kept.
// It ends for both when somebody there let it in, declined, or answered wrong three times (the old way: once), or when the
// person here cancels. The old request names the new one (`ask2`), so a device that hears both shows one.
// What still goes the old way alone: a link of an older version, which names the company's key.
// Owns: the request the screen shows, which way brings it in, when both are out. Never: digits, proofs or words of either way.
// The server's half, cut in one go with PR 13: `#old` and what it calls (join.ts, join-wire.ts, typed-code.ts, find.ts' meeting
// part, devices/typed-twins.ts), and `older` and `check` of the view.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { openGrant, readAddress, type InviteCode } from '../../shared/company/index.ts';
import { readQr, type Qr } from '../../shared/link/find/links.ts';
import { REQUEST_FOR } from '../../shared/link/typed/rules.ts';
import type { AskerEnd } from '../../shared/link/typed/asker.ts';
import type { RemoteOutgoing } from '../../shared/model/remote.ts';
import { plainLabel, shownLabel } from '../../shared/text/device-label.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import { newDigits, type Asking, type Pairing, type To } from '../devices/typed.ts';
import { bothOf } from '../devices/typed-twins.ts';
import { NO_INVITE_DEVICE, type FindBy } from './find.ts';
import { CONFIRM_MS, RemoteJoiner } from './join.ts';
import { readTarget, type ConnectInput, type JoinDeps } from './join-parts.ts';

export interface LanesDeps extends JoinDeps {
  /** Absent: the old way alone (a test without relays). */
  pairing?: Pairing;
  sign(text: string): string;
  /** Devices in this network that prove the code, as `ip:port` (find.ts placesNear). */
  places(code: string, by: FindBy, at?: string): Promise<string[]>;
}

const PLACES_MS = 5_000;
/** The old way looks again after it found nobody. */
const AGAIN_MS = 30_000;
/** Nobody has to do anything for a QR code or a join code to be answered: this long without an answer, and nobody is there. */
const NOBODY_MS = 60_000;

const NOTHING = 'Nothing answered. Ask someone in the company to open Autark and check the number.';
const NO_QR_DEVICE = 'Nothing answered. Check the internet on both devices, then use the QR code that is on the screen there now.';
const NOT_IN_TIME = 'Nobody accepted it in time.';
const CANCELLED = 'This request was cancelled.';
const WRONG = 'The numbers typed there were wrong three times. Ask again, or use the QR code.';
const NOT_TAKEN = 'The company could not let this device in. Look there for the reason, then ask again.';
const BUSY = 'The other device takes no more requests right now. Try again in a few minutes.';
const CODE_OVER = 'This code has ended. Ask for a new one.';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const notYet = (error: unknown) => error instanceof WorkforceError && (error.code === 'not_found' || error.code === 'unavailable');

/** What both ways ask for. */
interface Target { code: string; by: FindBy; invite?: InviteCode; qr?: Qr; at?: string; text: string }

interface Run {
  readonly id: string; readonly target: Target; readonly digits: string; readonly about: { name?: string; dev: JoinerInfo & Record<string, unknown> };
  status: 'confirm' | 'waiting'; until: number;
  /** The way without the server: its request, and whether that is out (`undefined` and not out: about to ask). */
  asking?: Asking; newOut?: boolean;
  old?: RemoteJoiner;
  claimed?: 'new' | 'old';
  /** The company's answer is being stored: nothing takes it back from here. */
  keeping?: boolean;
  /** Who let it in, and what could not be stored of the answer. */
  holder?: JoinerInfo; broke?: string;
  /** Another folder here holds the company. */
  held?: string;
  /** How the old way ended, when that is worth saying. */
  met?: { status: RemoteOutgoing['status']; reason: string };
  over?: boolean; release?: () => void; timers: Set<unknown>;
}

export class JoinLanes {
  readonly #deps: LanesDeps;
  /** The old way alone. */
  readonly #plain: RemoteJoiner;
  #run?: Run;
  #last?: RemoteOutgoing;

  constructor(deps: LanesDeps) {
    this.#deps = deps;
    this.#plain = new RemoteJoiner(deps);
  }

  outgoing(): RemoteOutgoing | undefined { return this.#run ? this.#view(this.#run) : this.#last ?? this.#plain.outgoing(); }
  joining(): boolean { return this.#run !== undefined || this.#plain.joining(); }
  looking(): boolean { return !this.#run && this.#plain.looking(); }

  async connect(input: ConnectInput): Promise<RemoteOutgoing> {
    const target = targetOf(input.code);
    if (this.#run?.keeping) throw new WorkforceError('conflict', 'This device is joining already. Try again in a moment.');
    this.cancel();
    if (!this.#deps.pairing || target.by.company) return this.#plain.connect(input);
    const refusal = this.#deps.refusal?.();
    if (refusal) throw new WorkforceError('conflict', refusal);
    const name = target.invite ? '' : plainLabel(input.name, 80);
    const run: Run = {
      id: `ro_${randomBytes(8).toString('hex')}`, target, digits: target.invite || target.qr ? '' : newDigits(),
      about: { ...(name ? { name } : {}), dev: { ...this.#deps.self() } }, status: 'waiting', until: this.#deps.now() + REQUEST_FOR, timers: new Set(),
    };
    this.#run = run;
    if (input.agent) {
      Object.assign(run, { status: 'confirm', until: this.#deps.now() + CONFIRM_MS });
      this.#in(run, CONFIRM_MS, () => { if (run.status === 'confirm') this.#end(run, 'expired', 'Nobody said yes in time.'); });
      this.#deps.changed();
    } else await this.#begin(run);
    return this.#seen(run);
  }

  /** The person's yes to an agent's request: only now anybody is asked. */
  async confirm(): Promise<RemoteOutgoing> {
    const run = this.#run;
    if (!run) return this.#plain.confirm();
    if (run.status !== 'confirm') throw new WorkforceError('not_found', 'No request of this device waits for your yes.');
    await this.#begin(run);
    return this.#seen(run);
  }

  /** The four digits an older device shows, typed here. */
  check(typed: string): RemoteOutgoing {
    const run = this.#run;
    if (!run) return this.#plain.check(typed);
    if (!run.old) throw new WorkforceError('not_found', 'No request of this device waits for a code.');
    run.old.check(typed);
    return this.#seen(run);
  }

  /** Whom this device joins as. The company hears it with the proof, so it can change until then. */
  async joinAs(name: string): Promise<RemoteOutgoing> {
    const run = this.#run, label = plainLabel(name, 80);
    if (!run) return this.#plain.joinAs(name);
    if (!label) throw new WorkforceError('bad_request', 'Type a name.');
    if (run.target.invite) throw new WorkforceError('conflict', 'A join code names whom this device joins as.');
    if (run.claimed === 'new') throw new WorkforceError('conflict', 'The company has this request already. Whoever accepts it can still change the name.');
    if (run.old?.outgoing()?.status === 'waiting') await run.old.joinAs(label);
    run.about.name = label;
    if (run.met && !run.old) { run.met = undefined; void this.#old(run); } // the old way may have ended over the name
    this.#deps.changed();
    return this.#seen(run);
  }

  /** Cancels the open request (the other device's row closes) or closes the last outcome. */
  cancel(): void {
    if (this.#run?.keeping) return;
    if (this.#run) this.#close(this.#run);
    const had = Boolean(this.#run ?? this.#last);
    this.#run = this.#last = undefined;
    this.#plain.cancel();
    if (had) this.#deps.changed();
  }

  stop(): void { if (this.#run) this.#close(this.#run); }

  // ---------------------------------------------------------------- both ways

  async #begin(run: Run): Promise<void> {
    run.status = 'waiting';
    run.until = this.#deps.now() + REQUEST_FOR;
    this.#deps.changed();
    const release = await this.#deps.holdListener();
    if (run.over) { release?.(); return; }
    run.release = release;
    await this.#new(run);
    if (run.over) return;
    if (run.target.invite || run.target.qr) this.#in(run, NOBODY_MS, () => { if (!run.claimed) this.#newOver(run); });
    if (!run.target.qr) void this.#old(run);
    this.#deps.changed();
  }

  /** The one place that decides which way brings this device in. */
  #claim(run: Run, way: 'new' | 'old'): boolean {
    if (run.over || (run.claimed && run.claimed !== way)) return false;
    if (run.claimed) return true;
    run.claimed = way;
    if (way === 'old') run.asking?.stop();
    else { const { old } = run; run.old = undefined; old?.cancel(); }
    return true;
  }

  /** Both ways are out: nobody is left who could still answer. */
  #quiet(run: Run): void {
    if (run.over || run.claimed || !run.newOut || run.old) return;
    const { invite, qr } = run.target;
    this.#end(run, run.met?.status ?? 'failed', run.met?.reason ?? (invite ? NO_INVITE_DEVICE : qr ? NO_QR_DEVICE : NOTHING));
  }

  // ---------------------------------------------------------------- without the server

  async #new(run: Run): Promise<void> {
    const { pairing, sign, log } = this.#deps;
    const { target: { code, invite, qr }, about } = run;
    const to: To = qr ? { qr: qr.value, fingerprint: qr.fingerprint } : invite ? { code: run.target.text.slice(-43) } : { number: code, digits: run.digits };
    let asking: Asking;
    try {
      asking = await pairing!.ask({
        to, places: qr?.at ?? [], want: 'company', kind: about.dev.kind === 'phone' ? 'phone' : 'pc', me: { key: about.dev.pub, sign }, about,
        found: ({ id }) => {
          if (!this.#claim(run, 'new')) return void run.asking?.stop();
          const held = this.#deps.alreadyHere?.(id);
          if (held) return this.#end(run, 'failed', held);
          run.until = this.#deps.now() + REQUEST_FOR;
          this.#deps.changed();
        },
        keep: async (done, { taker, session, q }) => {
          if (run.over || run.claimed !== 'new') throw new Error(CANCELLED);
          run.keeping = true;
          try {
            const holder = parseJoiner(done.dev);
            if (!holder || holder.pub !== taker.key) throw new Error('The other device could not prove its identity.');
            const grant = await openGrant(session.session, q, done.grant as string);
            if (grant === undefined) throw new Error('The answer did not open. Update Autark on both devices.');
            run.holder = { ...holder, name: plainLabel(done.name || holder.name) || 'Device' };
            await this.#deps.joined(grant, run.holder, about.name, taker.id);
          } catch (error) {
            run.broke = errorText(error);
            log.warn('company answer not applied', { error: run.broke });
            throw error;
          } finally { run.keeping = false; }
        },
      });
    } catch (error) {
      log.warn('no request without the server', { error: errorText(error) });
      run.newOut = true;
      return;
    }
    if (run.over || run.claimed === 'old') return asking.stop();
    run.asking = asking;
    void asking.end.then((end) => this.#newEnd(run, end));
    log.info('pairing request sent', { id: run.id, by: invite ? 'code' : qr ? 'qr' : 'number' });
    if (!qr) void this.#places(run);
  }

  /** Devices in this network are asked there, too; one that comes later is found later. */
  async #places(run: Run): Promise<void> {
    if (run.over || run.claimed || run.newOut) return;
    const { code, by, at } = run.target;
    for (const place of await this.#deps.places(code, by, at)) if (!run.over && !run.claimed) run.asking?.at(place);
    if (!run.over) this.#in(run, PLACES_MS, () => void this.#places(run));
  }

  #newEnd(run: Run, end: AskerEnd): void {
    if (run.over || run.claimed === 'old') return;
    if (end.ok) return this.#end(run, 'accepted');
    const { why } = end;
    if (why === 'declined') return this.#end(run, 'declined', 'The other device declined.');
    if (why === 'wrong') return this.#end(run, 'failed', WRONG);
    if (why === 'broken') return this.#end(run, 'failed', run.broke ? `This device could not take the company's answer: ${run.broke}` : NOT_TAKEN);
    if (why === 'busy') run.met ??= { status: 'failed', reason: BUSY };
    if (why === 'ended') return this.#end(run, 'failed', run.target.invite || run.target.qr ? CODE_OVER : NOT_TAKEN);
    if (run.claimed) return this.#end(run, 'expired', NOT_IN_TIME); // somebody typed the digits, and then nobody accepted
    this.#newOver(run);
  }

  #newOver(run: Run): void {
    run.newOut = true;
    run.asking?.stop();
    this.#quiet(run);
  }

  // ---------------------------------------------------------------- with the server

  async #old(run: Run): Promise<void> {
    if (run.over || run.claimed === 'new') return;
    const { target } = run;
    const old: RemoteJoiner = new RemoteJoiner({
      ...this.#deps,
      refusal: undefined,
      holdListener: () => Promise.resolve(undefined), // this run holds it
      alreadyHere: (company) => (run.held = this.#deps.alreadyHere?.(company)),
      find: async (...asked) => {
        const found = await this.#deps.find(...asked);
        if (run.old !== old) throw new WorkforceError('not_found', CANCELLED);
        return found;
      },
      changed: () => { if (run.old === old) this.#deps.changed(); },
    });
    run.old = old;
    try {
      await old.connect({ code: target.text, name: run.about.name }, {
        digits: run.digits, ask2: run.asking ? bothOf(run.asking) : '',
        claim: () => run.old === old && this.#claim(run, 'old'),
        ended: (view, final) => {
          if (run.over || run.old !== old) return;
          if (final || run.claimed === 'old') return this.#end(run, view.status, view.reason, view);
          run.met = { status: view.status, reason: view.reason ?? NOT_IN_TIME };
          run.old = undefined;
          this.#quiet(run);
          if (!run.over) this.#deps.changed();
        },
      });
      if (run.old !== old) old.cancel(); // it went on alone while it was still asking
    } catch (error) {
      if (run.over || run.old !== old) return;
      run.old = undefined;
      this.#deps.log.info('nobody there with the server', { id: run.id, error: errorText(error) });
      if (run.held) return this.#end(run, 'failed', run.held);
      if (target.invite && !notYet(error)) return this.#end(run, 'failed', errorText(error)); // used, over or revoked
      if (!notYet(error)) run.met = { status: 'failed', reason: errorText(error) };
      else if (!run.newOut || run.claimed) this.#in(run, AGAIN_MS, () => void this.#old(run));
      if (run.claimed === 'old' && this.#deps.now() >= run.until) return this.#end(run, 'failed', errorText(error));
      this.#quiet(run);
    }
  }

  // ---------------------------------------------------------------- what is seen, and the end

  #seen(run: Run): RemoteOutgoing { return run.over ? this.#last ?? { ...this.#view(run), status: 'cancelled' } : this.#view(run); }

  #view(run: Run): RemoteOutgoing {
    const old = run.old?.outgoing(), { target, holder } = run;
    if (old && (run.claimed === 'old' || old.kind === 'personal')) return { ...old, id: run.id };
    const { name } = run.about;
    return {
      id: run.id, typed: target.code, kind: 'company',
      ...(old?.company ? { company: old.company } : {}), ...(old?.people ? { people: old.people } : {}), ...(name ? { myName: name } : {}),
      ...(target.invite ? { invite: true } : {}), ...(target.qr ? { qr: true as const } : {}), ...(run.claimed === 'new' ? { right: true as const } : {}),
      deviceId: holder?.id ?? '', ...(holder ? { name: shownLabel(holder.name) } : {}), fingerprint: holder ? fingerprintOf(fromB64url(holder.pub)) : '',
      code: run.status === 'confirm' ? '' : run.digits, ...(run.digits ? { types: true as const } : {}),
      ...(old?.status === 'waiting' && old.types && old.code ? { older: old.code } : {}), ...(old?.check ? { check: old.check } : {}),
      status: run.status, ...(run.met?.status === 'failed' ? { reason: run.met.reason } : {}), expiresAt: run.until,
    };
  }

  #end(run: Run, status: RemoteOutgoing['status'], reason?: string, view?: RemoteOutgoing): void {
    if (run.over) return;
    const { check: _check, older: _older, ...shown } = view ? { ...view, id: run.id } : this.#view(run);
    this.#close(run);
    this.#last = { ...shown, status, ...(reason ? { reason } : {}) };
    if (this.#run === run) this.#run = undefined;
    this.#deps.log.info('joining ended', { id: run.id, status, by: run.claimed ?? 'none' });
    this.#deps.changed();
  }

  #close(run: Run): void {
    run.over = true;
    for (const timer of run.timers) this.#deps.timers.clear(timer);
    run.timers.clear();
    const { old } = run;
    run.old = undefined;
    run.asking?.stop();
    old?.cancel();
    run.release?.();
  }

  #in(run: Run, ms: number, then: () => void): void {
    const timer = this.#deps.timers.set(() => { run.timers.delete(timer); if (!run.over) then(); }, ms);
    run.timers.add(timer);
  }
}

/** What was typed, scanned or pasted. */
function targetOf(typed: string): Target {
  const text = typed.replace(/\s+/g, '');
  const qr = readQr(text);
  if (qr && qr.want !== 'company') throw new WorkforceError('bad_request', 'This QR code adds a device or a friend. For a company, use the one under Settings › Team, “Add a person” there.');
  if (qr) return { code: '', by: {}, qr, text };
  const target = readTarget(typed);
  const at = target.invite ? undefined : readAddress(typed);
  return { ...target, ...(at ? { at } : {}), text: target.invite ? text : typed };
}
