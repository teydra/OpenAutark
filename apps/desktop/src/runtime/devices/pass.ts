// Two devices that found no direct way to each other meet at a PC of the company that passes their sealed packets on. This
// asks the company's PCs for a room there with two logins, one for each side, and renews it while the link stands.
// The PC is the meeting relay's (calls/relay/relay-host.ts): it sees who sends how much, never what, and a login reaches
// only its own room. Whoever asked for a passage ends it when the link is over; without that the room ends ten minutes
// after this PC is gone.
// A phone that found no direct way to another phone asks its PC the same (PhonePasses, the method phone.pass).
// Owns: the room, its two logins and their renewal. Never: a port, which side takes which login, or a word to the other side.

import { randomBytes } from 'node:crypto';
import type { Logger } from '../contracts.ts';
import type { PhonePass, PhonePassAsk } from '../../shared/api/methods-phone.ts';
import type { Pass } from '../../shared/link/find/messages.ts';
import { HOLD_MS, bestPcs, newWord, placeOf, type DeskDeps } from '../calls/relay/relay-desk.ts';
import { LINK_LEASE_MS, type RelayPlace } from '../calls/relay/relay-host.ts';
import type { Word } from '../calls/relay/turn.ts';

/** Twice before a room's lease ends, so that one lost question ends no link. */
const RENEW_MS = LINK_LEASE_MS / 2 - 60_000;

export interface PassDeps {
  log: () => Logger;
  now: () => number;
  self: () => string | undefined;
  /** The company's PCs that can be asked now, and how one is asked (relay-wiring.ts). */
  pcs: () => readonly string[];
  ask: DeskDeps['ask'];
}
/** `logins`: the first is for this side, the second for the other. */
export interface Passage { logins: readonly [Pass, Pass]; end(): void }

export class PassDesk {
  private readonly deps: PassDeps;
  private readonly open = new Set<Passage>();

  constructor(deps: PassDeps) { this.deps = deps; }

  /** A room at the best PC that has one free; undefined: none passes on now. `guest`: the other side is nobody of the company, so
   *  it learns no address at home. `mine`: the first login is for this PC itself, not for a phone that asked it. */
  async get(guest = false, mine = true): Promise<Passage | undefined> {
    const room = randomBytes(16).toString('hex');
    const words = [newWord(), newWord()] as const;
    const hold = async (pc: string) => placeOf(await this.deps.ask(pc, 'hold', { meeting: room, words, link: true }, HOLD_MS).catch(() => undefined));
    for (const pc of await bestPcs(this.deps.pcs(), this.deps.ask)) {
      const place = await hold(pc);
      if (!place) continue;
      const timer = setInterval(() => { void hold(pc); }, RENEW_MS);
      timer.unref?.();
      const passage: Passage = {
        logins: this.logins(place, words, mine && pc === this.deps.self(), guest),
        end: () => {
          if (!this.open.delete(passage)) return;
          clearInterval(timer);
          void this.deps.ask(pc, 'end', { meeting: room }, HOLD_MS).catch(() => undefined); // away: its lease ends by itself
        },
      };
      this.open.add(passage);
      this.deps.log().info('a PC of the company passes a link on', { proven: place.proven });
      return passage;
    }
    return undefined;
  }

  stop(): void { for (const passage of [...this.open]) passage.end(); }

  /** `here`: this very PC passes on and takes the first login, and its own outside address often leads nowhere from inside. */
  private logins(place: RelayPlace, words: readonly [Word, Word], here: boolean, guest: boolean): readonly [Pass, Pass] {
    const until = Math.floor((this.deps.now() + LINK_LEASE_MS) / 1000);
    const all = [...new Set([...place.outside, ...place.inside])];
    const pass = ({ name, word }: Word, urls: string[]): Pass => ({ urls, user: name, word, until });
    return [pass(words[0], here && place.inside.length ? place.inside : all), pass(words[1], guest ? place.outside : all)];
  }
}

/** A phone has at most so many at once: each is a link of its to another phone that finds no direct way. */
const PER_PHONE = 4;

/** The passages phones asked this PC for. A phone names its passage every few minutes; one that is silent for a room's lease has gone. */
export class PhonePasses {
  private readonly get: () => Promise<Passage | undefined>;
  private readonly held = new Map<string, { phone: string; passage: Passage; gone: ReturnType<typeof setTimeout> }>();

  constructor(get: () => Promise<Passage | undefined>) { this.get = get; }

  /** Without `id` a new one; with it the phone's own one goes on, or ends. {}: there is none. */
  async ask(phone: string, { id, end }: PhonePassAsk): Promise<PhonePass> {
    if (id === undefined) {
      if ([...this.held.values()].filter((one) => one.phone === phone).length >= PER_PHONE) return {};
      const passage = await this.get();
      if (!passage) return {};
      const name = randomBytes(8).toString('hex');
      this.held.set(name, { phone, passage, gone: this.wait(name) });
      return { id: name, logins: passage.logins };
    }
    const one = this.held.get(id);
    if (one?.phone !== phone) return {};
    if (end) { this.end(id); return {}; }
    clearTimeout(one.gone);
    one.gone = this.wait(id);
    return { id };
  }

  stop(): void { for (const id of [...this.held.keys()]) this.end(id); }

  private wait(id: string): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.end(id), LINK_LEASE_MS);
    timer.unref?.();
    return timer;
  }
  private end(id: string): void {
    const one = this.held.get(id);
    if (!one) return;
    this.held.delete(id);
    clearTimeout(one.gone);
    one.passage.end();
  }
}
