// Devices that ask to join the company without the server, at this PC (29.12.2026). Three ways in, each with its own proof:
// - the Company ID: anybody can ask with it, so such a row says only that somebody wants to join. The four digits its screen
//   shows are typed here; only then is its name known, and Accept follows.
// - the QR code: it was seen on this screen or sent on, so nothing is typed. Accept stays.
// - a join code (invites.ts): the yes was given when it was made.
// Every PC of the company hears a request with the Company ID by itself. Once the digits were typed here, the row goes to the
// others too (shown.ts), so that somebody who may accept it can.
// Owns: the rows of these requests, what is typed for them, and that a yes stores the device once and seals its answer.
// Never: the proof (shared/link/typed), which ways are open (typed-doors.ts), requests through the server (requests.ts).

import { randomBytes } from 'node:crypto';
import type { NewPerson, RemoteIncoming } from '../../shared/model/remote.ts';
import { sealGrant } from '../../shared/company/index.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Asked, DeskSpec } from '../../shared/link/typed/desk.ts';
import { codeParts, digitsSecret } from '../../shared/link/typed/proof.ts';
import { CODE_FOR, isDigits, REQUEST_FOR } from '../../shared/link/typed/rules.ts';
import { maskedDigits, plainLabel, shownLabel } from '../../shared/text/device-label.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { parseJoiner, type JoinerInfo } from '../devices/pair-proof.ts';
import { bothOf, Twins, type Twin } from '../devices/typed-twins.ts';
import type { Pairing } from '../devices/typed.ts';
import { Doors, type At, type DoorsDeps } from './typed-doors.ts';
import { fitGrant, TYPED_ROOM } from './typed-grant.ts';
import type { Invites } from './invites.ts';
import { clashOf, peopleCalled } from './request-people.ts';
import type { Accepted, Naming, TargetDeps } from './request-types.ts';

export interface TypedDeps extends Pick<TargetDeps, 'now' | 'timers' | 'log' | 'self' | 'person' | 'people' | 'listedUser' | 'mayAccept' | 'mayDecline' | 'link' | 'notLinked' | 'shown' | 'changed'> {
  pairing: Pick<Pairing, 'listen'>;
  sign: DoorsDeps['me']['sign'];
  at(): At | undefined;
  invites: Pick<Invites, 'open' | 'redeem'>;
}

type Admit = DeskSpec['admit'];
type Said = Awaited<ReturnType<Admit>>;
type Proven = Parameters<Admit>[2];
type Whom = Pick<Accepted, 'user' | 'newPerson' | 'replace' | 'byHand'>;
/** Who asks, known once the proof was right. `say` answers it. */
interface Known { info: JoinerInfo; name?: string; say(said: Said): void; make(whom: Whom): Promise<Said> }
/** `elsewhere`: another PC of the company has its digits, so it is that one's to answer. */
interface Row { id: string; asked: Asked; until: number; known?: Known; answered?: true; elsewhere?: true }

const QUIET_AFTER = 3;
const QUIET_FOR = 60 * 60_000;
const GONE = 'This request is no longer open: it was answered or has ended.';
const BY_QR = 'Use the QR code instead: Settings › Team, “Add a person”.';

export class TypedRequests {
  readonly #deps: TypedDeps;
  readonly #doors: Doors;
  readonly #twins: Twins;
  readonly #rows = new Map<string, Row>();
  /** Requests in a row that ended with nobody let in: after a few, new ones no longer ring. */
  #misses = 0;
  #lastMiss = 0;
  #stopped = false;

  constructor(deps: TypedDeps) {
    this.#deps = deps;
    this.#twins = new Twins(deps.timers as ConstructorParameters<typeof Twins>[0], () => { if (!this.#stopped) deps.changed(); });
    const over: DeskSpec['over'] = (asked, end) => this.#over(asked, end.ok, end.ok || (end.why !== 'gone' && end.why !== 'late'));
    this.#doors = new Doors({
      pairing: deps.pairing, timers: deps.timers, log: deps.log, me: { key: deps.self().pub, sign: deps.sign },
      at: () => deps.at(), addresses: () => deps.self().addresses, codes: () => deps.invites.open(), changed: () => deps.changed(),
      on: {
        number: { admit: (...given) => this.#ask(...given), came: (asked) => this.#came(asked), over },
        qr: { admit: (...given) => this.#ask(...given), came: () => {}, over },
        code: ({ id, last }) => ({ admit: (asked, mine, on) => this.#invited(id, last, asked, mine, on), came: () => {}, over: () => {} }),
      },
    });
  }

  /** The company, its settings or its join codes changed. */
  sync(): Promise<void> { return this.#doors.sync(); }

  /** The QR code's text for a screen here. */
  qr(): Promise<string | undefined> {
    this.#misses = 0; // somebody is here
    return this.#doors.qr();
  }

  holds(id: string): boolean { return this.#row(id) !== undefined; }
  /** The request through the server that says it is one of these as well (typed-twins.ts). */
  twin(both: string): Twin { return this.#twins.of(both); }

  /** Rows that wait for their digits. `elsewhere`: what other PCs show, one of them may have the digits by now. */
  waiting(elsewhere: readonly RemoteIncoming[] = []): RemoteIncoming[] {
    const there = new Set(elsewhere.map((row) => row.ask));
    const now = new Map(this.#doors.desk?.list().map((asked) => [asked.q, asked]));
    for (const row of this.#rows.values()) if (there.has(bothOf(row.asked))) row.elsewhere = true;
    return [...this.#rows.values()].filter((row) => !row.known && !row.elsewhere).map((row) => {
      const { left } = now.get(row.asked.q) ?? row.asked;
      const kind = row.asked.kind;
      return {
        id: row.id, kind: 'company', deviceKind: kind, deviceId: '', name: kind === 'phone' ? 'A phone' : 'A PC', fingerprint: '', types: true, typed: 'digits',
        ...(left < 3 ? { left } : {}), ...(this.#doors.desk?.crowded ? { crowded: true as const } : {}), expiresAt: row.until,
      };
    });
  }

  /** Rows whose digits or QR code were right: they wait for Accept. */
  proven(): RemoteIncoming[] {
    return [...this.#rows.values()].flatMap((row) => {
      if (!row.known || row.answered) return [];
      const { info, name } = row.known, user = this.#userOf(row.known);
      return [{
        id: row.id, kind: 'company', deviceKind: info.kind, deviceId: info.id, name: labelOf(info), fingerprint: fingerprintOf(fromB64url(info.pub)), typed: 'accept',
        ask: bothOf(row.asked), expiresAt: row.until, as: this.#shownAs(row.known), ...(name ? { proposedName: maskedDigits(name) } : {}),
        ...(user !== undefined ? { user: { n: user, name: plainLabel(this.#deps.person(user), 80) || `Person ${user}` } } : {}),
      } satisfies RemoteIncoming];
    });
  }

  /** The name a phone gave itself, for its older rows here. */
  sentName(id: string): string | undefined { return this.#row(id)?.known?.info.name; }

  /**
   * A person's answer. A row that waits for its digits takes them first, and Accept is still to come then ('accept'): who asks
   * is known only now. Otherwise the device is in, or this throws and says why not.
   */
  async decide(id: string, accept: boolean, naming: Naming = {}, decider?: string): Promise<'accept' | undefined> {
    const row = this.#row(id);
    if (!row || row.answered) throw new WorkforceError('not_found', GONE);
    const { known } = row;
    if (!known) {
      if (!accept) { this.#doors.desk?.decline(row.asked.q); this.#leave(row); return undefined; }
      const no = naming.byAgent ? this.#deps.mayAccept(decider, 'new', false, true) : undefined;
      if (no) throw new WorkforceError('forbidden', no);
      return this.#enter(row, naming.code ?? '');
    }
    const name = known.name ?? (naming.name && !this.#userOf(known) ? plainLabel(naming.name, 80) : undefined);
    const user = this.#userOf({ ...known, name });
    const no = accept ? this.#deps.mayAccept(decider, user ?? 'new', false, naming.byAgent === true) : this.#deps.mayDecline(decider, user ?? 'new');
    if (no) throw new WorkforceError('forbidden', no);
    if (!accept) { row.answered = true; known.say('declined'); this.#leave(row); return undefined; }
    if (user === undefined && !name) throw new WorkforceError('conflict', `${labelOf(known.info)} did not say who joins. Name the person here, then accept.`);
    const clash = clashOf(this.#deps, known.info.pub, name);
    if (clash) throw new WorkforceError('conflict', clash);
    if (naming.as !== undefined && naming.as !== this.#shownAs(known)) {
      this.#deps.changed();
      throw new WorkforceError('conflict', 'Who joins has changed. Check the name and accept again.');
    }
    row.answered = true; // from here nobody else answers it
    this.#deps.changed();
    const here = decider === undefined && !naming.byAgent && naming.byHand;
    try {
      known.say(await known.make({ ...(user !== undefined ? { user } : { newPerson: { name: name! } }), ...(naming.replace ? { replace: true } : {}), ...(here ? { byHand: true as const } : {}) }));
    } catch (error) {
      known.say('busy');
      const reason = error instanceof WorkforceError ? error : new WorkforceError('internal', `${labelOf(known.info)} could not be added to the company.`);
      if (decider !== undefined) this.#deps.notLinked({ title: `${labelOf(known.info)} was not added`, body: reason.message });
      throw reason;
    } finally { this.#leave(row); }
    return undefined;
  }

  stop(): void {
    this.#stopped = true;
    for (const row of this.#rows.values()) row.known?.say('ended');
    this.#rows.clear();
    this.#doors.stop();
    this.#twins.stop();
  }

  // ---------------------------------------------------------------- what the ways in say

  #came(asked: Asked): void {
    const { now, shown } = this.#deps;
    const both = bothOf(asked), rang = this.#twins.rang(both);
    const alone = ![...this.#rows.values()].some((row) => !row.known && !row.elsewhere);
    const row = this.#add(asked);
    this.#twins.came(both);
    if (now() - this.#lastMiss > QUIET_FOR) this.#misses = 0;
    // Many can ask at once, and somebody can ask again and again: one sound for all that wait, and none after a few in vain.
    if (alone && !rang && this.#misses < QUIET_AFTER) shown(this.waiting().find(({ id }) => id === row.id)!);
  }

  #over(asked: Asked, ok: boolean, answered: boolean): void {
    if (this.#stopped) return;
    if (ok) this.#misses = 0; else { this.#misses += 1; this.#lastMiss = this.#deps.now(); }
    this.#twins.ended(bothOf(asked), answered);
    const row = this.#rows.get(asked.q);
    if (!row || row.answered) return; // the answer that is being made takes it away
    row.known?.say('ended');
    this.#leave(row);
  }

  #add(asked: Asked): Row {
    const row: Row = { id: `rr_${randomBytes(8).toString('hex')}`, asked, until: this.#deps.now() + REQUEST_FOR };
    this.#rows.set(asked.q, row);
    return row;
  }

  #leave(row: Row): void { if (this.#rows.get(row.asked.q) === row && this.#rows.delete(row.asked.q)) this.#deps.changed(); }

  async #enter(row: Row, code: string): Promise<'accept'> {
    const digits = code.replace(/\s/g, ''), { desk } = this.#doors;
    if (!isDigits(digits)) throw new WorkforceError('bad_request', 'Type the four digits the new device shows.');
    this.#misses = 0;
    const said = desk ? await desk.enter(row.asked.q, digitsSecret(digits)) : 'gone';
    if (said === 'right' && this.#rows.get(row.asked.q)?.known) return 'accept';
    this.#deps.changed();
    if (said === 'crowded') throw new WorkforceError('rate_limited', `Too many devices are asking right now. ${BY_QR}`);
    if (said === 'over') throw new WorkforceError('forbidden', `The digits were typed wrong three times. ${BY_QR}`);
    const left = said === 'wrong' ? desk?.list().find((one) => one.q === row.asked.q)?.left ?? 0 : 0;
    if (said === 'wrong') throw new WorkforceError('forbidden', left ? `These are not the digits the new device shows. ${left === 1 ? 'One try' : `${left} tries`} left.` : `The digits were typed wrong three times. ${BY_QR}`);
    throw new WorkforceError('not_found', GONE);
  }

  /** The proof was right: the row says who it is, and the answer comes when a person gives it. */
  #ask(asked: Asked, mine: Parameters<Admit>[1], on: Proven): Promise<Said> {
    const info = this.#joinerOf(asked, mine);
    if (!info || this.#stopped) return Promise.resolve('ended');
    const typed = this.#rows.get(asked.q), row = typed ?? this.#add(asked);
    const name = plainLabel(mine.name ?? '', 80);
    return new Promise((say) => {
      row.known = { info, ...(name ? { name } : {}), say, make: (whom) => this.#give(asked, on, { ...whom, info, kind: 'company' }) };
      this.#deps.changed();
      if (!typed) this.#deps.shown(this.proven().find(({ id }) => id === row.id)!);
    });
  }

  async #invited(id: string, last: string, asked: Asked, mine: Parameters<Admit>[1], on: Proven): Promise<Said> {
    const info = this.#joinerOf(asked, mine), secret = codeParts(last)?.secret;
    if (!info || !secret || this.#stopped) return 'ended';
    const said = await this.#deps.invites.redeem(id, secret, info.pub);
    if ('code' in said) return 'ended';
    const { user, newPerson, own } = said;
    const no = this.#deps.mayAccept(undefined, user ?? 'new', own) ?? (own ? undefined : clashOf(this.#deps, info.pub, newPerson?.name ?? this.#deps.person(user!)));
    if (no) return this.#failed(info, no);
    try {
      return await this.#give(asked, on, { info, kind: 'company', ...(user !== undefined ? { user } : { newPerson: newPerson as NewPerson }) });
    } catch (error) { return this.#failed(info, error instanceof WorkforceError ? error.message : `${labelOf(info)} could not be added to the company.`); }
  }

  #failed(info: JoinerInfo, body: string): 'busy' {
    this.#deps.notLinked({ title: `${labelOf(info)} was not added`, body });
    return 'busy';
  }

  // ---------------------------------------------------------------- who asks, and the yes

  /** The device as it describes itself, if that is the one whose key signed. */
  #joinerOf(asked: Asked, mine: Parameters<Admit>[1]): JoinerInfo | undefined {
    const info = parseJoiner(mine.dev);
    return info && info.pub === mine.key && info.kind === asked.kind && info.pub !== this.#deps.self().pub ? info : undefined;
  }

  /** Stored once, then sealed for this device alone. Asked again by the same device, it gets the same (shared/link/typed/taker.ts). */
  async #give(asked: Asked, { session, q }: Proven, accepted: Accepted): Promise<Said> {
    const until = this.#deps.now() + CODE_FOR;
    const grant = await this.#deps.link({ ...accepted, room: TYPED_ROOM, short: true, wanted: () => !this.#stopped && this.#deps.now() < until });
    this.#misses = 0;
    this.#deps.log.info('a device joined the company without the server', { lane: asked.lane, kind: accepted.info.kind });
    const self = this.#deps.self();
    return { name: self.name.slice(0, 80), dev: { ...self }, grant: await sealGrant(session.session, q, fitGrant(grant as Record<string, unknown>)) };
  }

  #row(id: string): Row | undefined { return [...this.#rows.values()].find((row) => row.id === id); }
  #userOf({ info, name }: Pick<Known, 'info' | 'name'>): number | undefined { return name ? peopleCalled(this.#deps, name)[0]?.n : this.#deps.listedUser(info.pub); }
  #shownAs(known: Known): string { return `${this.#userOf(known) ?? 'new'}:${known.name ?? ''}`; }
}

const labelOf = (info: JoinerInfo): string => shownLabel(info.name) || (info.kind === 'phone' ? 'Phone' : 'PC');
