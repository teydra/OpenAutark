// Which PC passes a meeting's sound and pictures on, and the logins its people have there. The desk of a meeting is the PC
// that holds the call: it knows who is in, so nobody else can hand a login to a stranger or name another company's PC.
//
// It asks the company's PCs that are linked and online, this one among them, takes the one people outside reach best and
// gives it the meeting's logins: one for each device in the call and one for each guest who was let in. A login ends when
// its device leaves, its guest is put out or the meeting ends. When that PC drops out, the next login that is asked for
// comes from another one, and only when no other one relays from the first again; whoever is connected directly notices
// nothing. A PC nobody from outside has reached yet makes room for the next after a while, because a router may say yes
// and the network behind it no.
// Owns: that choice and the meeting's logins. Never: a relay's port (relay-host.ts), or a word about whose sound is heard.

import { randomBytes } from 'node:crypto';
import type { Logger } from '../../contracts.ts';
import { mediaRelays, type MediaRelay, type MediaRelayAnswer } from '../../../shared/model/media-relay.ts';
import { MAX_WORDS, type RelayNo, type RelayOffer, type RelayPlace } from './relay-host.ts';
import type { Word } from './turn.ts';

/** What the relaying PC is asked over the company's own link (relay-wiring.ts). */
export type RelayOp = 'offer' | 'hold' | 'end';
export const MAX_GUESTS_PER_LEG = 8;
const GUEST = /^[\w-]{6,40}$/;
/** What a window is told: the relay ends a login when its meeting ends, so this only has to outlast a long meeting. */
const TTL_S = 12 * 60 * 60;
/** The PC that relays is asked whether it still does at most this often. */
const FRESH_MS = 10_000;
/** Every meeting's lease is renewed on this beat (relay-host.ts ends one after five minutes without it). */
const BEAT_MS = 60_000;
const OFFER_MS = 4_000;
export const HOLD_MS = 12_000;
/** A PC that offered and then did not relay is left out of this meeting for so long. */
const NO_MS = 10 * 60_000;
/** One that relayed and dropped out comes last for so long: it may be back in a moment, and then be the only one. */
const AWAY_MS = 60_000;
/** Nobody relays now: asked again after this. */
const NONE_MS = 20_000;
const DOUBT_MS = 45_000;
const MAX_ASKED = 16;
const MAX_TRIED = 3;
/** The call's row on this PC learns of a device on another one by the sync; its login waits so long for it. */
const ROW_WAITS = [300, 700, 1_500, 2_500];

export interface DeskDeps {
  log: () => Logger;
  now: () => number;
  /** The company's PCs that can be asked now, this one first and the CEO's before an employee's. */
  pcs: () => readonly string[];
  /** Asks one of them; a rejection: it is away, or its app does not know the question. */
  ask: (pc: string, op: RelayOp, params: object, ms: number) => Promise<unknown>;
  /** The devices in the running call; undefined: it does not run here. */
  legs: (conversationId: string, callId: string) => readonly string[] | undefined;
  wait?: (ms: number) => Promise<void>;
}
export interface LoginAsk { conversationId: string; callId: string; leg: string; guests?: readonly string[] }

interface Meeting {
  conversationId: string;
  callId: string;
  words: Map<string, Word>;
  pc?: string;
  place?: RelayPlace;
  since: number;
  heldAt: number;
  askedAt: number;
  noneUntil: number;
  no: Map<string, number>;
  last: Promise<unknown>;
  over?: true;
}

const pcOf = (leg: string): string => leg.slice(0, leg.indexOf('/'));
const guestKey = (leg: string, guest: string): string => `${leg}\n${guest}`;
export const newWord = (): Word => ({ name: randomBytes(12).toString('base64url'), word: randomBytes(18).toString('base64url') });

/** A linked PC's answer, read as one from outside. */
export function placeOf(answer: unknown): RelayPlace | undefined {
  const place = answer as Partial<RelayPlace> | undefined;
  const urls = (list: unknown) => mediaRelays([{ urls: list, username: 'x', credential: 'x' }])[0]?.urls ?? [];
  const outside = urls(place?.outside);
  return outside.length ? { outside, inside: urls(place?.inside), proven: place?.proven === true } : undefined;
}

/** The PCs of these that would relay now, the best first: people outside reached it before, its router lets it be reached, the order given. */
export async function bestPcs(pcs: readonly string[], ask: DeskDeps['ask']): Promise<string[]> {
  const offers = await Promise.all(pcs.slice(0, MAX_ASKED).map(async (pc, order) => {
    const offer = await ask(pc, 'offer', {}, OFFER_MS).catch(() => undefined) as RelayOffer | { no: RelayNo } | undefined;
    return offer && !('no' in offer) ? { pc, rank: (offer.proven ? 200 : 0) + (offer.mapped ? 100 : 0) - order } : undefined;
  }));
  return offers.filter((offer) => offer !== undefined).sort((a, b) => b.rank - a.rank).slice(0, MAX_TRIED).map(({ pc }) => pc);
}

export class RelayDesk {
  private readonly deps: DeskDeps;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly meetings = new Map<string, Meeting>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(deps: DeskDeps) {
    this.deps = deps;
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => { (setTimeout(resolve, ms) as { unref?: () => void }).unref?.(); }));
  }

  /** The logins of one device in a call here, and of the guests it let in (`guests`: all of them; none named: they stay). undefined: no PC of the company relays now. */
  async login(ask: LoginAsk): Promise<MediaRelayAnswer | undefined> {
    if (!await this.inCall(ask)) return undefined;
    let meeting = this.meetings.get(ask.callId);
    if (!meeting) {
      meeting = { conversationId: ask.conversationId, callId: ask.callId, words: new Map(), since: 0, heldAt: 0, askedAt: 0, noneUntil: 0, no: new Map(), last: Promise.resolve() };
      this.meetings.set(ask.callId, meeting);
      this.timer ??= setInterval(() => this.beat(), BEAT_MS);
      this.timer.unref?.();
    }
    const found = meeting;
    return this.inTurn(found, async () => {
      if (found.over) return undefined;
      found.askedAt = this.deps.now();
      const guests = ask.guests?.filter((guest) => GUEST.test(guest)).slice(0, MAX_GUESTS_PER_LEG);
      const changed = this.name(found, ask.leg, guests);
      return await this.held(found, changed) ? this.answer(found, ask.leg, guests) : undefined;
    });
  }

  /** The call is over: its logins end with it. */
  end(callId: string): Promise<void> {
    const meeting = this.meetings.get(callId);
    if (!meeting) return Promise.resolve();
    meeting.over = true;
    this.meetings.delete(callId);
    if (!this.meetings.size) { clearInterval(this.timer); this.timer = undefined; }
    return this.inTurn(meeting, () => this.leave(meeting));
  }

  /** The PC that relays a call now (tests). */
  relayOf(callId: string): string | undefined { return this.meetings.get(callId)?.pc; }

  stop(): void { clearInterval(this.timer); this.timer = undefined; this.meetings.clear(); }

  private inTurn<T>(meeting: Meeting, step: () => Promise<T>): Promise<T> {
    const next = meeting.last.then(step);
    meeting.last = next.catch(() => undefined);
    return next;
  }

  private async inCall({ conversationId, callId, leg }: LoginAsk): Promise<boolean> {
    for (const wait of [0, ...ROW_WAITS]) {
      if (wait) await this.wait(wait);
      const legs = this.deps.legs(conversationId, callId);
      if (!legs) return false;
      if (legs.includes(leg)) return true;
    }
    return false;
  }

  /** Brings the logins in step with who is there; true: they changed. */
  private name(meeting: Meeting, leg?: string, guests?: readonly string[]): boolean {
    const legs = new Set(this.deps.legs(meeting.conversationId, meeting.callId) ?? []);
    let changed = false;
    for (const key of [...meeting.words.keys()]) {
      const [of, guest] = key.split('\n');
      if (legs.has(of) && !(guest !== undefined && of === leg && guests && !guests.includes(guest))) continue;
      meeting.words.delete(key);
      changed = true;
    }
    for (const key of leg ? [leg, ...(guests ?? []).map((guest) => guestKey(leg, guest))] : []) {
      if (meeting.words.has(key) || meeting.words.size >= MAX_WORDS) continue;
      meeting.words.set(key, newWord());
      changed = true;
    }
    return changed;
  }

  /** A PC relays this meeting with the logins it has now. */
  private async held(meeting: Meeting, changed: boolean): Promise<boolean> {
    const now = this.deps.now();
    if (meeting.pc && this.doubtful(meeting, now)) return await this.choose(meeting, meeting.pc) || await this.hold(meeting, meeting.pc);
    if (meeting.pc && !changed && now - meeting.heldAt < FRESH_MS) return true;
    if (meeting.pc) {
      if (await this.hold(meeting, meeting.pc)) return true;
      const gone = meeting.pc;
      this.deps.log().info('meeting relay: the PC that passed the sound on is away, another one is looked for');
      meeting.no.set(`${gone} away`, this.deps.now() + AWAY_MS);
      await this.leave(meeting);
      meeting.noneUntil = 0;
      return this.choose(meeting, undefined, gone);
    }
    return this.choose(meeting);
  }

  /** The router let it open, but nobody from outside ever came in. */
  private doubtful(meeting: Meeting, now: number): boolean {
    return !!meeting.place && !meeting.place.proven && now - meeting.since > DOUBT_MS && !meeting.no.has(`${meeting.pc} doubt`);
  }

  /** `instead`: a better one than this, which goes on until then. `gone`: it failed just now. */
  private async choose(meeting: Meeting, instead?: string, gone?: string): Promise<boolean> {
    const now = this.deps.now();
    if (instead) meeting.no.set(`${instead} doubt`, now); // once: without a better one it stays
    else if (now < meeting.noneUntil) return false;
    const pcs = this.deps.pcs().filter((pc) => pc !== instead && pc !== gone && (meeting.no.get(pc) ?? 0) <= now);
    const away = (pc: string) => (meeting.no.get(`${pc} away`) ?? 0) > now;
    if (await this.take(meeting, pcs.filter((pc) => !away(pc)), instead)) return true;
    if (instead) return false;
    if (await this.take(meeting, pcs.filter(away))) return true; // a round of its own: one that is still off costs OFFER_MS
    meeting.noneUntil = this.deps.now() + NONE_MS;
    return false;
  }

  /** The best of these PCs relays from now on. */
  private async take(meeting: Meeting, all: readonly string[], instead?: string): Promise<boolean> {
    const before = instead && { pc: instead };
    for (const pc of await bestPcs(all, this.deps.ask)) {
      if (await this.hold(meeting, pc)) {
        if (before) await this.deps.ask(before.pc, 'end', { meeting: meeting.callId }, HOLD_MS).catch(() => undefined);
        meeting.since = this.deps.now();
        this.deps.log().info('meeting relay: a PC of the company passes sound and pictures on', { asked: Math.min(all.length, MAX_ASKED), proven: meeting.place?.proven });
        return true;
      }
      meeting.no.set(pc, this.deps.now() + NO_MS);
    }
    return false;
  }

  /** The PC has the meeting's logins and says where it is; false: it does not relay (any more). */
  private async hold(meeting: Meeting, pc: string): Promise<boolean> {
    const answer = await this.deps.ask(pc, 'hold', { meeting: meeting.callId, words: [...meeting.words.values()] }, HOLD_MS).catch(() => undefined);
    const place = placeOf(answer);
    if (!place) return false;
    meeting.pc = pc;
    meeting.place = place;
    meeting.heldAt = this.deps.now();
    return true;
  }

  private async leave(meeting: Meeting): Promise<void> {
    const { pc } = meeting;
    meeting.pc = undefined;
    meeting.place = undefined;
    if (pc) await this.deps.ask(pc, 'end', { meeting: meeting.callId }, HOLD_MS).catch(() => undefined); // away: its lease ends by itself
  }

  /** The people of the company get the relay's own network address too: from inside that network the router's outside one often leads nowhere. Guests never see it. */
  private answer(meeting: Meeting, leg: string, guests?: readonly string[]): MediaRelayAnswer | undefined {
    const { place, pc, words } = meeting;
    const own = words.get(leg);
    if (!place || !own) return undefined;
    const entry = (urls: string[], { name, word }: Word): MediaRelay[] => (urls.length ? [{ urls, username: name, credential: word }] : []);
    const here = pcOf(leg) === pc && place.inside.length > 0; // the relay is this very PC
    return {
      pcRelay: true,
      servers: here ? entry(place.inside, own) : [...entry(place.outside, own), ...entry(place.inside, own)],
      ttl: TTL_S,
      ...(guests ? { guests: Object.fromEntries(guests.flatMap((guest) => { const word = words.get(guestKey(leg, guest)); return word ? [[guest, entry(place.outside, word)]] : []; })) } : {}),
    };
  }

  /** Renews what goes on and ends what does not: a call that is over, or one device alone with nobody at the door. */
  private beat(): void {
    for (const meeting of [...this.meetings.values()]) {
      const legs = this.deps.legs(meeting.conversationId, meeting.callId);
      const alone = (legs?.length ?? 0) < 2 && ![...meeting.words.keys()].some((key) => key.includes('\n')) && this.deps.now() - meeting.askedAt > BEAT_MS;
      if (!legs || alone) { void this.end(meeting.callId); continue; }
      void this.inTurn(meeting, async () => { if (!meeting.over && meeting.pc) { this.name(meeting); await this.held(meeting, true); } });
    }
  }
}
