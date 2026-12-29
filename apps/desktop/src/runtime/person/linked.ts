// Devices that a company already links come to one My ID by themselves (28.12.2026). One of the person's PCs begins it (alone.ts);
// every other device asks over the line of the company they share and joins there, without digits. That line proved both device
// keys. What is left to show is that the entry behind a key is this person's own doing, because whoever is in a My ID gets all
// companies of that person:
// - In a company that never had another human user, only this person ever let a device in: that is enough, and both sides check it.
// - Where other people are or were, another CEO can write an entry for this person (company/rules.ts), so an entry proves nothing.
//   There a device says at most that it has a My ID, and the person types its number as with any new device.
// The new device asks and the older one answers; nothing is kept in between, so either may be updated, switched on or cut off at any
// time. An older Autark does not know the method: its link stays, and it takes no part. A phone asks its PC (myId.linked) and is
// never asked. A device that left, was removed or has a My ID never joins this way: with two real ones the person decides.
// Owns: who may, the two messages, when to ask, and what this company says about it (beside.ts). Never: the steps of joining
// (join/run.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { MyIdLinked } from '../../shared/model/my-id.ts';
import { isKey } from '../../shared/person/index.ts';
import type { Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { DeviceMesh, Timers } from '../devices/mesh.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { Numbers } from '../numbers/types.ts';
import type { Before } from './alone.ts';
import type { AskWith } from './join/run.ts';
import { readLetIn } from './line-ticket.ts';
import { cardOf, plain, type Card } from './notes.ts';
import type { OwnDevices } from './own-devices.ts';
import type { MyIdService } from './service.ts';
import type { PersonStore } from './store.ts';

export const LINKED = 'myId.linked';
/** So long a PC that begins first hears whether one of its others has a My ID already. */
export const HEAR_MS = 20_000;
const ASK_MS = 60_000;
/** The other one begins any moment. */
const SOON_MS = 5_000;
const CALL_MS = 10_000;
/** The same word again gets the same list, so a call that broke is made again. */
const TRIES = 3;
const BETWEEN_MS = 2_000;

export interface LinkedDeps {
  db: Db;
  numbers(): Numbers | undefined;
  mesh?: Pick<DeviceMesh, 'call' | 'online'>;
  timers: Timers;
  log: Logger;
  look: PersonStore['look'];
  own: Pick<OwnDevices, 'letIn'>;
  myId: Pick<MyIdService, 'joinKnown'>;
  /** This PC takes a number by itself, now or once it has heard the others. */
  begins(): boolean;
  /** The keys of this person's companies here: a phone goes only where all of its own are known. */
  companies(): string[];
  card(): Card;
  /** What this company says is different now. */
  changed(): void;
}

/** What another own device said last. `root` only where both may join. */
interface Said { is: 'in' | 'none'; soon?: true; root?: string; by?: string; name?: string }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class Linked {
  readonly #deps: LinkedDeps;
  readonly #said = new Map<string, Said>();
  /** Asked, and no use to wait for: an older Autark, or a line that broke. */
  readonly #mute = new Set<string>();
  #heard = false;
  #busy = false;
  #again = false;
  #stopped = false;
  #timer: ReturnType<Timers['set']> | undefined;
  readonly #hearing: ReturnType<Timers['set']>;

  constructor(deps: LinkedDeps) {
    this.#deps = deps;
    this.#hearing = deps.timers.set(() => this.#settle(), HEAR_MS);
  }

  stop(): void {
    this.#stopped = true;
    this.#deps.timers.clear(this.#hearing);
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
  }

  /** What the company's list says, and what the devices themselves said since. */
  before(listed: Before | undefined): Before | undefined {
    if (!listed) return undefined;
    const { is, root } = this.#deps.look();
    const others = this.#others();
    const heard = others.flatMap(({ key }) => this.#said.get(key) ?? []);
    if (is === 'in') {
      const twin = heard.find((said) => said.is === 'in' && said.root !== undefined && said.root !== root);
      return { ...listed, ...(twin ? { twin: twin.name ?? 'Another device' } : {}) };
    }
    // One that is in counts wherever it stands in the list. With `there` only the person can go on.
    const has = heard.find((said) => said.is === 'in');
    if (has) return { ...listed, others: Math.max(1, listed.others), ...(has.name ? { from: has.name } : {}), ...(has.root && has.by ? {} : { there: true as const }) };
    const mine = this.#onlyMine();
    const asks = this.#heard ? {} : { asks: true as const };
    if (listed.others === 0) return { ...listed, ...(listed.after ? { ...(mine ? { leads: true as const } : {}), ...asks } : {}) };
    // Where an entry proves nothing, only one that begins any moment is worth waiting for (alone.ts).
    const self = this.#deps.numbers()?.self()?.device ?? 0;
    const unsure = !mine && !others.some(({ n, kind, key }) => kind === 'pc' && n < self && this.#said.get(key)?.soon);
    listed = { ...listed, ...(unsure ? { unsure: true as const, ...asks } : {}) };
    // The first one is there and will not begin by itself: then waiting for it says nothing.
    const first = others.find(({ kind }) => kind === 'pc');
    const said = first && this.#said.get(first.key);
    if (!said || said.soon) return listed;
    const { from: _, ...rest } = listed;
    return rest;
  }

  // ---------------------------------------------------------------- who is this person's own

  /** The other devices of this person in this company, the first one first. */
  #others(): Array<{ n: number; id?: string; key: string; kind: string }> {
    try {
      const numbers = this.#deps.numbers();
      const self = numbers?.self();
      if (!numbers || !self) return [];
      const ids = new Map(new DevicesRepo(this.#deps.db).list({ kinds: ['pc'] }).map(({ id, publicKey }) => [publicKey, id]));
      return numbers.devices().filter(({ n, user, key, kind }) => user === self.user && n !== self.device && key && kind !== 'web').sort((a, b) => a.n - b.n)
        .map(({ n, key, kind }) => { const id = ids.get(key); return { n, key: key!, kind, ...(id ? { id } : {}) }; });
    } catch { return []; }
  }

  /** No other human was ever a user here, so nobody else can have written an entry (see the header). */
  #onlyMine(): boolean {
    try {
      const numbers = this.#deps.numbers();
      const self = numbers?.self();
      const humans = numbers?.users().filter(({ kind }) => kind === 'human') ?? [];
      return self !== undefined && humans.length === 1 && humans[0]!.n === self.user;
    } catch { return false; }
  }

  // ---------------------------------------------------------------- the older device

  /** `key`: the device key the company's line proved. */
  async hear(key: string, given: unknown): Promise<MyIdLinked> {
    if (this.#stopped || !this.#others().some((other) => other.key === key)) throw new WorkforceError('forbidden', 'This is not a device of this person.');
    if (!isObject(given)) throw new WorkforceError('bad_request', 'Nothing was asked.');
    const known = this.#onlyMine();
    const { is, root, me } = this.#deps.look();
    if (given.what === 'join') {
      const word = readLetIn(given);
      if (!word || !known || is !== 'in' || word.root !== root) return { no: true };
      return await this.#deps.own.letIn(word) ?? { no: true };
    }
    const said = read(given, known, false);
    this.#note(key, said);
    if (said.is === 'in' && is === 'none') this.wake(); // it has just come in: now it lets this one in too
    const { name } = this.#deps.card();
    if (is !== 'in') return { is: 'none', name, ...(this.#deps.begins() ? { soon: true } : {}) };
    return { is, name, ...(known && root && me ? { root, by: me, companies: this.#deps.companies() } : {}) };
  }

  // ---------------------------------------------------------------- the new device

  /** A line of the company came up, its devices changed, or it is time. */
  wake(): void {
    if (this.#stopped) return;
    if (this.#busy) { this.#again = true; return; }
    if (this.#timer !== undefined) this.#deps.timers.clear(this.#timer);
    this.#timer = undefined;
    this.#busy = true;
    void this.#round()
      .catch((error: unknown) => this.#deps.log.warn('My ID: a linked device was not asked', { error: error instanceof Error ? error.message : 'unknown' }))
      .finally(() => {
        this.#busy = false;
        if (this.#stopped) return;
        if (this.#again) { this.#again = false; this.wake(); return; }
        let is: string | undefined;
        try { is = this.#deps.look().is; } catch { /* the next time */ }
        if (is === 'in' || !this.#others().some(({ kind }) => kind === 'pc')) return; // it told the others; a line that comes up wakes it
        const soon = this.#deps.begins() || [...this.#said.values()].some((said) => said.soon);
        this.#timer = this.#deps.timers.set(() => this.wake(), soon ? SOON_MS : ASK_MS);
      });
  }

  async #round(): Promise<void> {
    const { mesh, look, myId, card } = this.#deps;
    const { is, root } = look();
    const known = this.#onlyMine();
    const me = { what: 'look', is: is === 'in' ? 'in' : 'none', name: card().name, ...(is === 'in' && known ? { root } : {}) };
    const pcs = this.#others().flatMap(({ id, key, kind }) => (kind === 'pc' && id !== undefined ? [{ id, key }] : []));
    await Promise.all(pcs.map(async ({ id, key }) => {
      if (!mesh?.online(id)) return;
      try { this.#note(key, read(await mesh.call(id, LINKED, me, undefined, CALL_MS), known, true)); }
      catch { this.#said.delete(key); this.#mute.add(key); }
    }));
    if (this.#stopped) return;
    if (this.#others().every(({ key }) => this.#said.has(key) || this.#mute.has(key))) this.#settle();
    const now = look();
    if (now.is !== 'none' || now.joining?.by) return;
    for (const { id, key } of pcs) {
      const said = this.#said.get(key);
      if (said?.is !== 'in' || !said.root || !said.by) continue;
      await myId.joinKnown({ root: said.root, by: said.by }, this.#asker(id, said.root));
      return;
    }
  }

  #asker(id: string, root: string): AskWith {
    return async (word) => {
      for (let left = TRIES; left > 0 && !this.#stopped; left--) {
        try {
          const given = await this.#deps.mesh!.call(id, LINKED, { what: 'join', root, ...word }, undefined, CALL_MS);
          if (!isObject(given)) return undefined;
          if (given.no === true) return 'no';
          const card = cardOf(given.card);
          return { list: given.list, ...(card ? { card } : {}) };
        } catch { await new Promise<void>((resolve) => { this.#deps.timers.set(resolve, BETWEEN_MS); }); }
      }
      return undefined; // nobody knows whether it arrived: the run goes on asking for the list
    };
  }

  #note(key: string, said: Said): void {
    const before = JSON.stringify(this.#said.get(key));
    this.#mute.delete(key);
    this.#said.set(key, said);
    if (JSON.stringify(said) !== before) this.#deps.changed();
  }

  #settle(): void {
    if (this.#heard) return;
    this.#heard = true;
    this.#deps.timers.clear(this.#hearing);
    if (!this.#stopped) this.#deps.changed();
  }
}

/** `known`: only then its My ID may be named here. `answers`: it can let this one in, which a phone that asks cannot. */
function read(given: unknown, known: boolean, answers: boolean): Said {
  const { is, soon, root, by, name } = isObject(given) ? given : {};
  const called = plain(name);
  return {
    is: is === 'in' ? 'in' : 'none', ...(soon === true ? { soon } : {}), ...(called ? { name: called } : {}),
    ...(is === 'in' && known && isKey(root) ? { root, ...(answers && isKey(by) ? { by } : {}) } : {}),
  };
}
