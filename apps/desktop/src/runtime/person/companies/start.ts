// The PC half of the profile menu's company rows. Each window publishes its half tie. Only the process with
// the lines writes the book or sends anything; when the lock moves, the next holder reads the same book.
// Owns: that lifetime, the two-second round and the projection for this PC's own menu. Never: granting a company.

import type { MyCompany } from '../../../shared/model/my-id.ts';
import { standingOf } from '../../../shared/person/index.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { DeviceIdentity } from '../../devices/identity.ts';
import type { Timers } from '../../devices/mesh.ts';
import type { OwnDevice, OwnDevices } from '../own-devices.ts';
import type { MyIdService } from '../service.ts';
import type { PersonStore } from '../store.ts';
import { loadRows } from '../../remote/load-rows.ts';
import { Book } from './book.ts';
import { Exchange } from './exchange.ts';
import { adoptCard, cardHere } from './profile.ts';
import { belongs, companiesHere, companiesToOffer, currentHere, type App } from './rows.ts';
import { halfTie, tieOf, type Tie } from './ties.ts';

declare module '../../contracts.ts' {
  interface RuntimeServices { personCompanies?: PersonCompanies }
}

interface Deps {
  app: App;
  person: string;
  own: OwnDevices;
  loads?: import('./loads.ts').Loads;
  timers: Timers;
  store: PersonStore;
  myId: Pick<MyIdService, 'links' | 'sign'>;
  identity?: Pick<DeviceIdentity, 'deviceId' | 'publicKey' | 'sign'>;
}

export const ROUND_MS = 2_000;

export class PersonCompanies {
  readonly #deps: Deps;
  readonly #book: Book;
  readonly #exchange: Exchange;
  readonly #off: Array<() => void>;
  #timer: ReturnType<Timers['set']> | undefined;
  #stopped = false;
  readonly #withoutRows = new Map<string, number>();
  #writer: MyIdService['links'];

  constructor(deps: Deps) {
    this.#deps = deps;
    const { store, own, app, person, myId } = deps;
    this.#book = new Book(store.companies);
    const exchange = this.#exchange = new Exchange({
      ...(deps.loads ? { loads: deps.loads } : {}),
      book: this.#book, here: () => companiesToOffer(app, person), card: (pictures) => cardHere(app, person, pictures),
      adopt: (said, picture, gone) => adoptCard(app, person, said, picture, gone), keep: () => this.#keep(),
      wire: (key) => {
        if (this.#stopped || !myId.links || !own.trusts(key) || !belongs(app, person)) return undefined;
        // The first complete snapshot can arrive before the first timer, also after a change of speaker.
        if (myId.links !== this.#writer) { this.#book.open(); this.#keep(); this.#writer = myId.links; }
        return myId.links;
      },
    });
    this.#off = [
      own.on('companies', (message) => exchange.companies(message)),
      own.on('pictures', (message) => exchange.pictures(message)),
      own.on('ties', (message) => exchange.ties(message)),
      own.changed(() => {
        if (myId.links) { this.#book.open(); this.#keep(); } else exchange.clear();
      }),
    ];
    this.#soon();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    for (const off of this.#off) off();
    this.#exchange.clear();
  }

  /** The home has just become a company. Publish its half now, send only in the common round. */
  began(): void {
    const { app, person, identity, store } = this.#deps;
    if (this.#stopped || !identity) return;
    try {
      const { me, is } = store.look();
      if (!me || is !== 'in') return;
      const key = currentHere(app, person);
      if (key) this.#book.publish(identity, key, me);
    } catch { /* the next round tries again */ }
  }

  /** A company can start, stop, change its name or be deleted in a different process, without a line event. */
  #soon(): void {
    if (this.#stopped || this.#timer !== undefined) return;
    this.#timer = this.#deps.timers.set(() => {
      this.#timer = undefined;
      try { this.#round(); } catch { /* a missing binding, busy file or change of speaker: next round */ }
      this.#soon();
    }, ROUND_MS);
  }

  #keep(): void {
    const { myId, store } = this.#deps;
    if (!myId.links || this.#stopped) return;
    const { is, list, me } = store.look();
    if (me && list) this.#book.keep(me, is === 'in' ? new Set(standingOf(list).in) : new Set(),
      this.#deps.own.devices().filter((d) => d.online).map((d) => d.key));
  }

  #round(): void {
    const { myId, store, identity, app, person, own } = this.#deps;
    if (!belongs(app, person)) return;
    const { me, is } = store.look();
    if (myId.links) { this.#book.open(); this.#keep(); } else this.#exchange.clear();
    if (!me || is !== 'in') return;
    if (!myId.links) { this.began(); return; }
    const devices = own.devices();
    if (!devices.length && !identity) return;
    const here = companiesToOffer(app, person);
    if (identity && here.current) this.#book.publish(identity, here.current, me);
    if (!myId.links) return;
    for (const { key } of here.rows) this.#book.sign(key, me, (data) => myId.sign(data));
    this.#keep();
    for (const [key] of this.#withoutRows) if (!devices.some((d) => d.key === key && d.online)) this.#withoutRows.delete(key);
    for (const device of devices) {
      this.#exchange.tell(device.key, here);
      if (!device.online || this.theirs(device.key)) this.#withoutRows.delete(device.key);
      else this.#withoutRows.set(device.key, 1 + (this.#withoutRows.get(device.key) ?? 0));
    }
  }

  nonce(peer: string): string | undefined { return this.#exchange.nonce(peer); }
  theirs(peer: string): string | undefined { return this.#exchange.theirs(peer); }

  /** Also for a company's own process. An unreadable book is NOT a book with no ties. */
  ties(company: string): Tie[] {
    this.#book.open();
    return [...this.#book.ties.values()].filter((tie) => tie.company === company);
  }

  /** Before the company writes a place: later there must be room to remember whose it is. */
  reserve(tie: Tie): (() => void) | undefined {
    this.#book.open();
    return this.#book.reserve(tie);
  }

  remember(value: Tie): boolean {
    const { myId, own, app, person } = this.#deps;
    const tie = tieOf(value);
    if (!tie || this.#stopped || !myId.links || !belongs(app, person) || !own.trusts(tie.person)) return false;
    this.#book.open();
    if (!this.#book.add(tie)) return false;
    this.#keep();
    return true;
  }

  /** A folder can sign only its own half, even when it does not hold the person key. */
  half(company: string): object | undefined {
    const { app, person, identity, store } = this.#deps;
    const { is, me } = store.look();
    if (!this.#stopped && identity && me && is === 'in' && belongs(app, person)) return halfTie(identity, company, me, identity.deviceId);
    return undefined;
  }

  holders(company: string): OwnDevice[] {
    const { app, person, store, own } = this.#deps;
    const { is, me } = store.look();
    if (this.#stopped || !me || is !== 'in' || !belongs(app, person)) return [];
    this.#book.open();
    return own.devices().filter(({ key }) => own.trusts(key) &&
      this.#book.of(me, key).some((row) => row.key === company && row.state === 'here'));
  }

  active(): boolean {
    const { store, person, app } = this.#deps;
    return !this.#stopped && belongs(app, person) && store.look().is === 'in';
  }

  older(): string[] {
    const { own, myId } = this.#deps;
    if (!myId.links || !this.active()) return [];
    return own.devices().filter((d) => d.online && own.trusts(d.key) && !this.theirs(d.key) &&
      (this.#withoutRows.get(d.key) ?? 0) >= 3).map((d) => d.name || 'Another device');
  }

  menu(): MyCompany[] {
    const { app, person, store, own } = this.#deps;
    const { is, me } = store.look();
    if (this.#stopped || !me || is !== 'in' || !belongs(app, person)) return [];
    this.#book.open();
    const held = new Set(companiesHere(app, person).rows.filter((row) => row.state === 'here').map((row) => row.key));
    const companies = new Map<string, MyCompany>();
    const online = (device: OwnDevice) => (device.online ?? this.#book.online.has(device.key)) ? 0 : 1;
    for (const device of own.devices().sort((a, b) => online(a) - online(b))) {
      if (!own.trusts(device.key)) continue;
      for (const { key, name, digest, state, shifted } of this.#book.of(me, device.key)) {
        if (state !== 'here' || held.has(key)) continue;
        const old = companies.get(key);
        const on = device.name || 'Another device';
        if (old) { if (shifted) old.shifted = true; (old.also ??= []).push(on); continue; }
        const icon = digest && this.#book.picture(digest);
        companies.set(key, { key, name, on, ...(shifted && { shifted }), ...(icon ? { icon } : {}), ...(online(device) ? { off: true } : {}) });
      }
    }
    // The local mark still owns Stop when its issuer has gone away. A legacy add stays on its own path.
    for (const { key, load, adding, name } of loadRows(app, [])) {
      if (!load?.person) { companies.delete(key); continue; }
      if (held.has(key) && load.stage === 'asking') continue; // refused, then joined the ordinary way: it is here
      const row = companies.get(key) ?? { key, name, on: '', off: true as const };
      companies.set(key, { ...row, load, ...(adding !== undefined ? { adding } : {}) });
    }
    return [...companies.values()];
  }
}

/** At Start in a home becoming a company. Repeating the call joins the same round. */
export function companyBegins(s: Pick<RuntimeServices, 'personCompanies'>): void { s.personCompanies?.began(); }
