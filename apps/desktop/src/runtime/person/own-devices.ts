// The one door of the app to this person's other devices (My ID, 25.12.2026): who they are, whether one is trusted right now, news
// from them, and messages of further kinds. `ownDevices(services)` gives it, at any time. While My ID is off, or in no My ID, there is
// nobody: no file, no timer, no connection.
// - Every open company is a process of its own, and one of them holds the lines (service.ts). In the others `online` is undefined,
//   and what is sent goes through the one that speaks (line-ticket.ts); while that changes it can take CHANGE_MS. Messages arrive only
//   there, so a handler of `on` stands in every company and runs in the one that speaks.
// - The line asks `trusts` itself, right before a message leaves, when one is dealt with and before an answer leaves. Whoever sends
//   by another way asks it here right before each send, never once at the start.
// Owns: that door and who hears of a change. Never: who is in (shared/person), the lines (links.ts), what a kind means.

import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import type { FriendCallName } from '../../shared/model/friends.ts';
import type { LineGiven, LineWish, MyDeviceKind } from '../../shared/model/my-id.ts';
import { standingOf } from '../../shared/person/index.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Timers } from '../devices/mesh.ts';
import type { callCompany } from '../root/companies.ts';
import type { LetIn } from './joining.ts';
import { MAX_ASK_MS, wishAt, wishOf, type LineApp } from './line-ticket.ts';
import type { Links } from './links.ts';
import type { Look } from './look.ts';
import type { Card, Kept } from './notes.ts';
import type { MyIdService } from './service.ts';
import { checked, fits, Kinds, type Answered, type Handler, type News, type NoAnswer } from './talk.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Use `ownDevices(services)`, which makes it when it is not there yet. */
    ownDevices?: OwnDevices;
  }
}

export type { Answered, Handler, News, NoAnswer, Told } from './talk.ts';

/** `key`: its person key. `name` and `kind`: missing until it said them. `online`: undefined in a process that does not hold the lines. */
export interface OwnDevice { key: string; name?: string; kind?: MyDeviceKind; online?: boolean }

/** So long `fresh` waits for the devices. */
export const FRESH_MS = 5_000;
/** So long a message waits for a process that speaks, and how often it looks. */
const CHANGE_MS = 8_000;
const AGAIN_MS = 400;
/** What a friend's screen asks can wait for the other person's device, which answers over the public relays. */
const FRIEND_MS = 90_000;
const NO: ReadonlySet<unknown> = new Set<NoAnswer>(['away', 'busy', 'unknown', 'failed', 'silent']);

/** My ID as it runs in this process (start.ts). */
export interface Attached {
  app: LineApp;
  timers: Timers;
  /** Throws when the record cannot be read at the moment. */
  look(): Look;
  /** Whether a device that is out says this one is out too, and the person has not answered yet (companies/claims.ts). */
  blocks(key: string): boolean;
  kept(): Pick<Kept, 'cards' | 'company'>;
  /** Only in the process that speaks. */
  links(): Links | undefined;
  letIn?: MyIdService['letIn'];
  /** What a window asks about the person's friends (friends/index.ts), in the process that speaks. */
  friend?(call: FriendCallName, input: unknown): Promise<unknown>;
  call?: typeof callCompany;
}

export class OwnDevices {
  /** Who deals with which kind, for the lines of this process (deps.ts). */
  readonly kinds = new Kinds();
  readonly #changed = new Set<{ handler: () => unknown }>();
  #at: Attached | undefined;
  #devices: OwnDevice[] = [];
  /** What the handlers of `changed` know. */
  #known = '[]';
  #links: Links | undefined;
  #due = false;

  // ---------------------------------------------------------------- who they are

  /** The other devices that are in. When the record cannot be read at the moment, they are the ones of the last time. */
  devices(): OwnDevice[] {
    try { this.#devices = this.#read(); } catch { /* the last ones: they are names, and `trusts` is asked before anything is sent */ }
    return this.#devices.map((device) => ({ ...device }));
  }

  #read(): OwnDevice[] {
    const { is, me, list } = this.#at?.look() ?? {};
    if (is !== 'in' || !list) return [];
    const { cards } = this.#at!.kept();
    const links = this.#at!.links();
    return [...standingOf(list).in].filter((key) => key !== me).map((key) => {
      const { name, kind } = cards[key] ?? {};
      return { key, ...(name !== undefined ? { name } : {}), ...(kind ? { kind } : {}), ...(links ? { online: links.online(key) } : {}) };
    });
  }

  /** Whether that is another device of this person right now, read anew each time. Not known counts as no. */
  trusts(key: string): boolean {
    try {
      const { is, me, list } = this.#at?.look() ?? {};
      return is === 'in' && list !== undefined && key !== me && standingOf(list).in.has(key);
    } catch { return false; }
  }

  /** Trusted, and its removal is not in question: only such a device gets a sign-in. */
  sure(key: string): boolean { return this.trusts(key) && this.#at?.blocks(key) === false; }

  // ---------------------------------------------------------------- what goes over the lines

  /**
   * Asks the other devices for what they know of the list, `but` left out: the one on whose account it is asked. A device is heard only
   * when it said after that what it knows of it. The answer holds for a minute (talk.ts), so what is given here can be up to a minute old.
   */
  async fresh(but?: string): Promise<News> {
    const others = () => this.devices().map(({ key }) => key).filter((key) => key !== but);
    if (!others().length) return { heard: [], silent: [] };
    try {
      const given = await this.#line({ what: 'fresh', ...(but !== undefined ? { but } : {}) }, () => others().length > 0, FRESH_MS);
      if ('news' in given) return given.news;
    } catch { /* nobody was heard */ }
    return { heard: [], silent: others() };
  }

  /**
   * True: it went out, which is no word that it arrived. False: do not count on it; it may have gone all the same. Who sends it again
   * for that reason needs a handler that bears the same message twice. Throws for a word that is no further kind and for a body that is
   * too large.
   */
  async send(key: string, kind: string, body?: unknown): Promise<boolean> {
    const wish: LineWish = { what: 'send', key, kind: checked(kind), body: fits(body) };
    try {
      const given = await this.#line(wish, () => this.trusts(key), 0);
      return 'sent' in given && given.sent;
    } catch { return false; }
  }

  /** The answer of the other device's handler, or why there is none (talk.ts, NoAnswer). An older app gives none: 'silent'. */
  async ask(key: string, kind: string, body: unknown, ms: number): Promise<Answered> {
    const wish: LineWish = { what: 'ask', key, kind: checked(kind), body: fits(body), ms: Math.min(ms, MAX_ASK_MS) };
    try {
      const given = await this.#line(wish, () => this.trusts(key), wish.ms);
      if (!('answer' in given)) return { no: 'away' };
      const { no, body: answer } = given.answer;
      return no === undefined ? { body: answer } : { no: NO.has(no) ? no as NoAnswer : 'failed' };
    } catch (error) {
      return { no: error instanceof WorkforceError && error.code === 'forbidden' ? 'away' : 'silent' };
    }
  }

  /** A device that a company knows as this person's own comes in (linked.ts). Undefined: it did not, and its word is worth nothing.
   *  Throws when that is not known; the same word again gets the list again. */
  async letIn(word: LetIn): Promise<{ list: unknown; card?: Card } | undefined> {
    const given = await this.#line({ what: 'letIn', ...word }, () => this.#at?.look().root === word.root, FRESH_MS);
    return 'letIn' in given ? given.letIn ?? undefined : undefined;
  }

  /** For the friends of this person (friends/index.ts), from a window whose process does not speak. */
  async friend(call: FriendCallName, input: unknown): Promise<unknown> {
    const given = await this.#line({ what: 'friend', call, input }, () => this.#at?.look().is === 'in', FRIEND_MS);
    if ('friend' in given) return given.friend;
    if ('friendNo' in given) throw new WorkforceError(given.friendNo.code as ErrorCode, given.friendNo.message);
    throw new WorkforceError('unavailable', 'Friends are not ready on this PC yet. Try again in a moment.');
  }

  /** One handler for each kind; what this gives takes it away. For an ask, what the handler gives back is the answer. */
  on(kind: string, handler: Handler): () => void { return this.kinds.on(kind, handler); }

  /** Here when this process speaks, otherwise in the company that does. A wish that may have been done is never done again. */
  async #line(wish: LineWish, wanted: () => boolean, ms: number): Promise<LineGiven> {
    let over = false;
    let end: { timers: Timers; timer: ReturnType<Timers['set']> } | undefined;
    try {
      for (;;) {
        const at = this.#at;
        if (!at || !wanted()) return { not: true };
        const links = at.links();
        const given = links ? await done(at, links, wish) : await wishAt(at.app, at.kept().company, wish, wanted, ms, at.call);
        if (!('not' in given) || over) return given;
        const { timers } = at;
        end ??= { timers, timer: timers.set(() => { over = true; }, CHANGE_MS) };
        await new Promise<void>((resolve) => { timers.set(resolve, AGAIN_MS); });
      }
    } finally { if (end) end.timers.clear(end.timer); }
  }

  /** profiles.useLine: another company of this PC sends over the lines of this one. */
  async lend(ticket: string, folder: string): Promise<LineGiven> {
    const at = this.#at;
    if (!at?.links()) return { not: true };
    const wish = await wishOf(at.app, ticket, folder, at.call);
    const now = this.#at;
    const links = now?.links(); // it can have gone to another process while that company answered
    return now && links ? done(now, links, wish) : { not: true };
  }

  // ---------------------------------------------------------------- what is new

  /**
   * Called when a device is in, out, renamed, online or offline, and once this process has taken over the lines. It says nothing about
   * what changed and can come too often: read `devices()` and compare. What this gives ends it.
   */
  changed(handler: () => unknown): () => void {
    if (!this.#changed.size) this.#differs(); // from here on
    const one = { handler };
    this.#changed.add(one);
    return () => { this.#changed.delete(one); };
  }

  /** Something may be different (start.ts). */
  noted(): void {
    if (this.#due || !this.#changed.size) return;
    this.#due = true;
    queueMicrotask(() => {
      this.#due = false;
      if (this.#differs()) for (const one of [...this.#changed]) if (this.#changed.has(one)) void quietly(one.handler);
    });
  }

  #differs(): boolean {
    const known = JSON.stringify(this.devices());
    const links = this.#at?.links();
    const differs = known !== this.#known || (links !== undefined && links !== this.#links);
    this.#known = known;
    this.#links = links;
    return differs;
  }

  // ---------------------------------------------------------------- My ID begins and ends (start.ts)

  attach(at: Attached): void { this.#at = at; this.noted(); }
  detach(): void { this.#at = undefined; this.noted(); }
  /** The app ends: nobody hears of that. */
  close(): void { this.#changed.clear(); this.detach(); }
}

export const ownDevices = (services: Pick<RuntimeServices, 'ownDevices'>): OwnDevices => (services.ownDevices ??= new OwnDevices());

async function done(at: Attached, links: Links, wish: LineWish): Promise<LineGiven> {
  if (wish.what === 'letIn') return { letIn: at.letIn?.(wish) ?? null };
  if (wish.what === 'friend') {
    if (!at.friend) return { not: true };
    try { return { friend: await at.friend(wish.call, wish.input) }; } catch (error) {
      if (error instanceof WorkforceError) return { friendNo: { code: error.code, message: error.message } };
      throw error;
    }
  }
  if (wish.what === 'send') return { sent: links.send(wish.key, wish.kind, wish.body) };
  if (wish.what === 'ask') return { answer: await links.ask(wish.key, wish.kind, wish.body, wish.ms) };
  return { news: await links.refresh(FRESH_MS, wish.but) };
}

async function quietly(handler: () => unknown): Promise<void> {
  try { await handler(); } catch { /* its own matter: the others hear it all the same */ }
}
