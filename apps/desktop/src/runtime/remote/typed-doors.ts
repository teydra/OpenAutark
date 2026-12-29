// What this PC listens to for its company, without the server (29.12.2026): the Company ID whenever it takes requests, the QR
// code a screen shows, and each join code made here. All of them over the public relays and the own network at once
// (runtime/devices/typed.ts).
// Owns: which of them are open now, and the value of the QR code. Never: the proof (shared/link/typed), who gets in
// (typed-requests.ts), the join codes themselves (invites.ts).

import { randomBytes } from 'node:crypto';
import { own, type Bytes } from '../../shared/bytes.ts';
import type { Cert } from '../../shared/company/index.ts';
import { qrText } from '../../shared/link/find/links.ts';
import type { Desk, DeskSpec } from '../../shared/link/typed/desk.ts';
import { CODE_FOR, REQUEST_FOR } from '../../shared/link/typed/rules.ts';
import { fromB64url } from '../devices/keys.ts';
import type { Listening, Pairing, Root } from '../devices/typed.ts';
import { loopbackOnly } from '../root/test-network.ts';
import type { OpenCode } from './invites.ts';
import type { TargetDeps, Timers } from './request-types.ts';

/** This company as its devices are asked for it. */
export interface At { id: string; number: string; cert: Cert }
export type On = Pick<DeskSpec, 'admit' | 'came' | 'over'>;

export interface DoorsDeps {
  pairing: Pick<Pairing, 'listen'>;
  timers: Timers;
  me: DeskSpec['me'];
  /** Undefined: nobody may ask here now. */
  at(): At | undefined;
  /** This device's addresses, `http://ip:port`. */
  addresses(): readonly string[];
  codes(): Promise<OpenCode[]>;
  on: { number: On; qr: On; code(one: OpenCode): On };
  changed(): void;
  log: TargetDeps['log'];
}

interface Shown { value: Bytes; listening: Promise<Listening | undefined>; used?: string; until?: unknown }

const PLACES = 8;
const REACHED = /^https?:\/\/((?:\d{1,3}\.){3}\d{1,3}):(\d{4,5})\/?$/;

export class Doors {
  readonly #deps: DoorsDeps;
  readonly #open = new Set<Listening>();
  readonly #codes = new Map<string, Listening>();
  readonly #shown = new Set<Shown>();
  #number: Listening | undefined;
  #qr: Shown | undefined;
  #at: At | undefined;
  #turn: Promise<void> = Promise.resolve();
  #stopped = false;

  constructor(deps: DoorsDeps) { this.#deps = deps; }

  get desk(): Desk | undefined { return this.#number?.desk; }

  /** Opens and closes what changed. One after the other: the same number can be listened to once at a time. */
  sync(): Promise<void> {
    if (!this.#deps.at()) this.#closeAll(); // at once: requests were turned off
    this.#turn = this.#turn.then(() => this.#sync()).catch((error) => { this.#deps.log.warn('requests without the server cannot be heard', { error: String((error as Error)?.message ?? error) }); });
    return this.#turn;
  }

  /** The text of the QR code on a screen; the same one until a device came with it, or half an hour after it was last asked for. */
  async qr(): Promise<string | undefined> {
    await this.sync();
    const { at, timers, me, addresses } = this.#deps;
    if (this.#stopped || !at()) return undefined;
    const one = this.#qr ??= this.#show();
    timers.clear(one.until);
    one.until = timers.set(() => this.#drop(one), CODE_FOR);
    if (!(await one.listening)) { this.#drop(one); return undefined; }
    const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(fromB64url(me.key)));
    return qrText({ want: 'company', fingerprint: new Uint8Array(hash), value: one.value, at: placesOf(addresses()) });
  }

  stop(): void {
    this.#stopped = true;
    this.#closeAll();
  }

  async #sync(): Promise<void> {
    const { at: now, codes, on } = this.#deps;
    const at = this.#stopped ? undefined : now();
    if (at?.id !== this.#at?.id || at?.number !== this.#at?.number) { this.#closeAll(); this.#at = at; } // else the same object: what is opening right now belongs to it
    if (!at) return;
    this.#number ??= await this.#listen({ number: at.number, whose: 'company' }, on.number);
    const open = await codes();
    for (const [id, listening] of this.#codes) if (!open.some((one) => one.id === id)) { this.#codes.delete(id); this.#shut(listening); }
    for (const one of open) {
      if (this.#codes.has(one.id)) continue;
      const listening = await this.#listen({ code: one.last }, on.code(one));
      if (listening) this.#codes.set(one.id, listening);
    }
  }

  async #listen(root: Root, on: On): Promise<Listening | undefined> {
    const { pairing, me, at, changed } = this.#deps;
    const asked = this.#at!;
    const listening = await pairing.listen({
      root, takes: ['company'], places: PLACES, me,
      who: () => { const { id, cert } = at() ?? asked; return { id, chain: [{ ...cert }] }; },
      changed: () => { if (!this.#stopped) changed(); }, ...on,
    });
    if (this.#stopped || this.#at !== asked) { listening.close(); return undefined; }
    this.#open.add(listening);
    return listening;
  }

  /** The first device with a right proof ends it: the screen gets a fresh one, and this one goes when that request is over. */
  #show(): Shown {
    const value = own(randomBytes(16)), { on: { qr }, timers } = this.#deps;
    const one: Shown = {
      value,
      listening: this.#listen({ qr: value }, {
        ...qr,
        admit: async (asked, ...given) => {
          if (one.used) return 'ended';
          one.used = asked.q;
          if (this.#qr === one) this.#qr = undefined;
          this.#deps.changed();
          return qr.admit(asked, ...given);
        },
        over: (asked, end) => {
          qr.over(asked, end);
          if (one.used !== asked.q) return;
          timers.clear(one.until);
          one.until = timers.set(() => this.#drop(one, true), REQUEST_FOR); // its answer may have got lost
        },
      }).catch(() => undefined),
    };
    this.#shown.add(one);
    return one;
  }

  #drop(one: Shown, over = false): void {
    this.#deps.timers.clear(one.until);
    if (this.#qr === one) this.#qr = undefined;
    if (one.used && !over) return; // who came with it still waits for the answer
    this.#shown.delete(one);
    void one.listening.then((listening) => { if (listening) this.#shut(listening); });
  }

  #shut(listening: Listening): void { this.#open.delete(listening); listening.close(); }

  #closeAll(): void {
    this.#at = undefined;
    this.#number = undefined;
    this.#qr = undefined;
    this.#codes.clear();
    for (const one of this.#shown) this.#deps.timers.clear(one.until);
    this.#shown.clear();
    for (const listening of [...this.#open]) this.#shut(listening);
  }
}

/** The own network's places as a QR code carries them. This PC itself is one only for an isolated test profile. */
function placesOf(addresses: readonly string[]): string[] {
  return addresses.flatMap((address) => { const at = REACHED.exec(address); return at && Number(at[2]) >= 1024 && (loopbackOnly() || !at[1].startsWith('127.')) ? [`${at[1]}:${at[2]}`] : []; }).slice(0, 3);
}
