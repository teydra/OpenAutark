// The encrypted line between a meeting's host and the guests who open its link in a browser (openautark.com/meet).
// Only the URL fragment carries the invitation (guest-code.ts), the service sees only fresh identities and introductions, and every
// guest has a channel of its own to the host (guest-endpoint.ts). The host's side decides who is in: before that a guest
// learns nothing but "wait". Once in, a guest gets the names of who is in the call, their WebRTC signals (people-audio.ts
// carries the sound and the pictures from person to person) and the live chat.
//
// { ice: servers, pcRelay: true }, host → guest: the login at the media relay, for two who have no direct way to each other
// (shared/model/media-relay.ts). Only those let in get one: their own at a PC of the company (`relays`), which ends when
// they are out and is told anew when another PC relays. Ignore older unmarked logins: they could be hosted.
// An older page passes over it, an older host sends none: then only direct ways work.
//
// Protocol 2 (0.3.68). Guest → host: { text } · { signal, to }. Host → guest: { wait, v } while it asks · { welcome, v, you }
// when let in · { people } · { signal, from } · { from, name, text, guest? } · { gone: why } before it closes.
// C38: { recording: name } while somebody records the meeting and { recording: '' } when it ended.
// Both short and long links need a findable host that accepts direct introductions. No old tunnel fallback.
// Owns: the session, admission and what may cross it. Never: media, RPC, company data, history or persistence.
import { b64url, fromB64url, random, same, utf8 } from '../../shared/bytes.ts';
import { fingerprint } from '../../shared/link/crypto.ts';
import { fromSender, openJson, sealJson, toBox } from '../../shared/link/seal.ts';
import type { GuestWire } from './guest-direct.ts';
import { callSignal, type CallSignal } from '../../shared/model/call.ts';
import { mediaRelays, type GuestRelays, type MediaRelay, type MediaRelayLogin } from '../../shared/model/media-relay.ts';
import { DEFAULT_RELAY } from '../../shared/model/relay.ts';
import { guestCode, guestInvitation, guestNumber, hostOf, newToken } from './guest-code.ts';
import { endpoint, identity, MAX_GUESTS, type Json } from './guest-endpoint.ts';

export const GUEST_PROTOCOL = 2;
export { MAX_GUESTS };
export const MAX_GUEST_TEXT = 1000;
const KEY = /^[\w-]{43}$/;
const ID = /^[\w-]{6,40}$/;
const MAX_PEOPLE = 60;
/** A closing frame is sealed asynchronously; the channel stays this long so that it still leaves. */
const LAST_WORD_MS = 250;
/** How long admission waits for a company PC's login. */
const RELAY_ANSWER_MS = 1_500;
/** While guests are there: how often the company's relay is looked at (another PC may have taken over), and for one at all. */
const COMPANY_MS = 15_000;
const NO_COMPANY_MS = 60_000;
/** The host is not found: it may be on its way back, or too many look at once from one place. Then the guest looks again. */
const LOOK_AGAIN_MS = [1_500, 5_000];

/** Somebody in the call as a guest sees them. `media`: sends and takes sound and pictures. */
export interface GuestPerson { id: string; name: string; agent?: true; guest?: true; media?: true; speaking?: true }
/** One line of the live chat with guests. `from`: the sender's id in this session. */
export interface GuestLine { from: string; name: string; text: string; guest?: true }
/** Why a guest is out. `lost`: the connection went away; `refused`: the link is wrong, used up or full. */
export type GuestGone = 'declined' | 'removed' | 'ended' | 'off' | 'lost' | 'refused' | 'oldServer' | 'oldHost';
const GONE: readonly GuestGone[] = ['declined', 'removed', 'ended', 'off'];
/** A guest on the host's side. */
export interface HostedGuest { id: string; name: string; state: 'asking' | 'in' }

const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
export const cleanGuestName = (value: unknown): string => typeof value === 'string' ? value.replace(HIDDEN, '').trim().slice(0, 40) : '';
const cleanText = (value: unknown): string => typeof value === 'string' && value.length <= MAX_GUEST_TEXT ? value.trim() : '';
/** A name for one session: says nothing about the person or their PC. */
export const guestId = (): string => b64url(random(9));

/** What somebody in the call list is, read from an untrusted frame. */
export function guestPeople(value: unknown): GuestPerson[] {
  if (!Array.isArray(value)) return [];
  const people = new Map<string, GuestPerson>();
  for (const one of value.slice(0, MAX_PEOPLE) as Array<Record<string, unknown> | null>) {
    const name = cleanGuestName(one?.name);
    if (!one || !name || typeof one.id !== 'string' || !ID.test(one.id)) continue;
    const flag = (key: 'agent' | 'guest' | 'media' | 'speaking') => (one[key] === true ? { [key]: true as const } : {});
    people.set(one.id, { id: one.id, name, ...flag('agent'), ...flag('guest'), ...flag('media'), ...flag('speaking') });
  }
  return [...people.values()];
}

/** At most `max` in ten seconds: one guest cannot flood the host or the others. */
function budget(max: number): () => boolean {
  let from = 0;
  let spent = 0;
  return () => {
    const now = Date.now();
    if (now - from > 10_000) { from = now; spent = 0; }
    return ++spent <= max;
  };
}

// ------------------------------------------------------------------ the host

export interface HostEvents {
  ready(link: string): void;
  /** Who waits and who is in, on every change. */
  guests(guests: readonly HostedGuest[]): void;
  /** A signal of a guest who is in for somebody who is no guest. */
  signal(from: string, to: string, signal: CallSignal): void;
  line(line: GuestLine): void;
  /** The login its guests have at the media relay, for the host's own connections with them. */
  relay(login: MediaRelayLogin): void;
  /** Asks for a relay at a PC of the company (`guests`: everybody let in); undefined: there is none now. */
  relays?(guests: readonly string[]): Promise<GuestRelays | undefined>;
  ended(): void;
}

interface Peer extends HostedGuest { wire: GuestWire; gone?: true; coming?: true; ice?: MediaRelay[]; mayWrite(): boolean; maySignal(): boolean }

/** Opens a meeting to guests. Nobody is let in before `direct(true)` or `admit`. */
export async function hostGuests(events: HostEvents, relay = DEFAULT_RELAY) {
  const token = newToken();
  const tries = budget(20); // whoever tries out tokens gets nowhere: 2^48 of them, two a second
  const peers = new Map<string, Peer>(); // by relay identity, which stays here
  const used = new Set<string>();
  const out = new Set<string>(); // declined or removed: this identity stays out
  let people: readonly GuestPerson[] = [];
  let direct = false;
  let over = false;
  let recorder = ''; // who records the meeting

  const tell = (peer: Peer, frame: object) => { if (!peer.gone) peer.wire.send(JSON.stringify(frame)); };
  const inside = () => [...peers.values()].filter((peer) => peer.state === 'in' && !peer.gone);
  const find = (id: string) => [...peers.values()].find((peer) => peer.id === id && !peer.gone);
  const changed = () => {
    if (over) return;
    events.guests([...peers.values()].filter((peer) => !peer.gone).map(({ id, name, state }) => ({ id, name, state })));
  };
  function roster(): void {
    const guests = inside();
    const all: GuestPerson[] = [...people, ...guests.map(({ id, name }) => ({ id, name, guest: true as const, media: true as const }))];
    for (const peer of guests) tell(peer, { people: all.filter((one) => one.id !== peer.id).slice(0, MAX_PEOPLE) });
  }
  function admit(id: string): void {
    const peer = find(id);
    if (!peer || over || peer.state === 'in' || peer.coming) return;
    if (!events.relays) return letIn(peer);
    peer.coming = true; // their login first, so that their first connections have it
    void Promise.race([askCompany(), new Promise((resolve) => { setTimeout(resolve, RELAY_ANSWER_MS); })]).then(() => letIn(peer));
  }
  function letIn(peer: Peer): void {
    peer.coming = undefined;
    if (over || find(peer.id) !== peer) return;
    peer.state = 'in';
    tell(peer, { welcome: true, v: GUEST_PROTOCOL, you: peer.id });
    if (recorder) tell(peer, { recording: recorder });
    handRelay(peer);
    changed();
    roster();
  }
  let own = '';
  let companyAsked: Promise<unknown> = Promise.resolve();
  let companyTimer: ReturnType<typeof setTimeout> | undefined;
  /** A login at a PC of the company for each guest who is in or coming in; whoever is not named here loses theirs. One ask after the other. */
  function askCompany(): Promise<unknown> {
    companyAsked = companyAsked.then(async () => {
      clearTimeout(companyTimer);
      if (over || !peers.size || !events.relays) return;
      const got = await events.relays([...peers.values()].filter((peer) => !peer.gone && (peer.coming || peer.state === 'in')).map(({ id }) => id)).catch(() => undefined);
      if (over) return;
      companyTimer = setTimeout(askCompany, got ? COMPANY_MS : NO_COMPANY_MS);
      for (const peer of peers.values()) {
        const ice = got?.guests.get(peer.id);
        if (JSON.stringify(ice) === JSON.stringify(peer.ice)) continue;
        peer.ice = ice;
        if (peer.state === 'in') handRelay(peer);
      }
      const mine = got ? JSON.stringify(got.own.servers) : '';
      if (got && mine !== own) events.relay(got.own);
      own = mine;
    });
    return companyAsked;
  }
  function handRelay(peer: Peer): void {
    if (peer.ice) tell(peer, { ice: peer.ice, pcRelay: true });
  }
  /** Says why and closes; nothing else of the meeting reaches this guest from here on. */
  function putOut(peer: Peer, why: GuestGone): void {
    if (peer.gone) return;
    tell(peer, { gone: why });
    peer.gone = true;
    setTimeout(() => peer.wire.close(), LAST_WORD_MS);
  }
  function dismiss(id: string, why: 'declined' | 'removed'): void {
    for (const [fp, peer] of peers) {
      if (peer.id !== id || peer.gone) continue;
      out.add(fp);
      putOut(peer, why);
      if (why === 'removed') direct = false; // whoever was removed does not simply walk in again under a new name
      void askCompany(); // their login ends
      changed();
      roster();
    }
  }
  function say(line: GuestLine): void {
    for (const peer of inside()) tell(peer, line);
    events.line(line);
  }
  function got(peer: Peer, frame: Json): void {
    if (over || peer.gone || peer.state !== 'in') return; // before Let in a guest's words go nowhere
    const text = cleanText(frame.text);
    if (text && peer.mayWrite()) say({ from: peer.id, name: peer.name, text, guest: true });
    const signal = callSignal(frame.signal);
    if (!signal || typeof frame.to !== 'string' || !peer.maySignal()) return;
    const other = find(frame.to);
    if (!other) events.signal(peer.id, frame.to, signal);
    else if (other !== peer && other.state === 'in') tell(other, { signal, from: peer.id });
  }
  function forget(fp: string): void {
    if (!peers.delete(fp) || over) return;
    void askCompany();
    changed();
    roster();
  }

  // The link names this identity, so it stays the same when the connection drops (a phone put aside, a change of network):
  // the host comes back under it, and the guests join again with the link they have.
  const self = await identity();
  let linked = false;
  let drops = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const code = await guestCode(self.device.pub, token);
  const connect = (): ReturnType<typeof endpoint> => endpoint(relay, self, {
    ready() {
      net.live();
      drops = 0;
      if (linked) return;
      linked = true;
      events.ready(`https://openautark.com/meet/#${code}`);
    },
    down() {
      if (over) return;
      peers.clear();
      if (!linked) { over = true; return events.ended(); }
      changed();
      retry = setTimeout(() => { net = connect(); }, Math.min(10_000, 500 * 2 ** drops++));
    },
    left: forget,
    allow: (from) => !over && !out.has(from) && used.size < 1024 && tries(),
    offer(from, wire) {
      wire.listen(async ({ e, c }) => {
        if (typeof e !== 'string' || !KEY.test(e) || used.has(e) || b64url(fromB64url(e)) !== e) return wire.close();
        const cipher = await fromSender(self.box, e, wire.context());
        if (!cipher) return wire.close();
        const request = await openJson(cipher, c) as { token?: unknown; name?: unknown; fp?: unknown; v?: unknown } | undefined;
        const name = cleanGuestName(request?.name);
        if (over || wire.closed || peers.size >= MAX_GUESTS || used.size >= 1024 || used.has(e) || !name ||
            request?.fp !== from || typeof request.v !== 'number' || request.v < GUEST_PROTOCOL ||
            typeof request.token !== 'string' || !same(utf8(request.token), utf8(token))) return wire.close();
        used.add(e);
        const peer: Peer = { id: guestId(), name, state: 'asking', wire, mayWrite: budget(20), maySignal: budget(150) };
        peers.set(from, peer);
        wire.onMessage(cipher, (frame) => got(peer, frame));
        if (direct) return admit(peer.id);
        if (events.relays) void askCompany();
        tell(peer, { wait: true, v: GUEST_PROTOCOL });
        changed();
      });
    },
  });
  let net = connect();

  return {
    /** true: whoever has the link comes in at once, also those who wait now; false: they ask. */
    direct(on: boolean): void {
      direct = on;
      if (on) for (const peer of [...peers.values()]) if (peer.state === 'asking') admit(peer.id);
    },
    admit,
    decline: (id: string) => dismiss(id, 'declined'),
    remove: (id: string) => dismiss(id, 'removed'),
    /** The others in the call, as guests may see them. */
    people(next: readonly GuestPerson[]): void { if (JSON.stringify(next) !== JSON.stringify(people)) { people = next; roster(); } },
    /** Who records the meeting ('': nobody). */
    recording(name: string): void { if (name !== recorder) { recorder = name; for (const peer of inside()) tell(peer, { recording: name }); } },
    /** Somebody's signal for a guest. */
    signal(from: string, to: string, signal: CallSignal): boolean {
      const peer = find(to);
      if (!peer || peer.state !== 'in') return false;
      tell(peer, { signal, from });
      return true;
    },
    say(from: string, name: string, text: string): boolean {
      const clean = cleanText(text);
      if (over || !clean) return false;
      say({ from, name, text: clean });
      return true;
    },
    close(why: 'ended' | 'off' = 'ended'): void {
      if (over) return;
      for (const peer of peers.values()) putOut(peer, why);
      over = true;
      if (peers.size) void events.relays?.([]).catch(() => undefined); // their logins end now, not with the call
      clearTimeout(retry);
      clearTimeout(companyTimer);
      events.ended();
      setTimeout(() => net.close(), peers.size ? LAST_WORD_MS + 50 : 0);
    },
  };
}
export type GuestHost = Awaited<ReturnType<typeof hostGuests>>;

// ------------------------------------------------------------------ the guest

export interface GuestEvents {
  /** The host was told and decides. */
  waiting(): void;
  /** Let in. `legacy`: the host's app is older – chat only. */
  inside(session: { you: string; legacy: boolean }): void;
  people(people: GuestPerson[]): void;
  /** Who records the meeting ('': nobody any more). */
  recording(name: string): void;
  /** The media relay this guest may use, and later its next login. */
  relay(servers: MediaRelay[]): void;
  signal(from: string, signal: CallSignal): void;
  line(line: GuestLine): void;
  ended(why: GuestGone): void;
}

export { guestInvitation };

/** Asks to join the meeting of a link. Throws when the link or the name cannot be one. */
export async function joinAsGuest(events: GuestEvents, invite: { fragment: string; name: string }, relay = DEFAULT_RELAY) {
  const invitation = guestInvitation(invite.fragment);
  const name = cleanGuestName(invite.name);
  if (!name || !invitation) throw new Error('Invalid invitation');
  const number = await guestNumber(invitation);
  let looking = true;
  let looks = 0;
  let state: 'new' | 'waiting' | 'in' | 'over' = 'new';
  let legacy = false;
  let why: GuestGone = 'refused';
  let wire: GuestWire | undefined;

  function got(frame: Json): void {
    if (state === 'over') return;
    if (GONE.includes(frame.gone as GuestGone)) { why = frame.gone as GuestGone; net.close(); return; }
    if (state !== 'in') {
      if (frame.wait === true && state === 'new') { state = 'waiting'; why = 'lost'; net.live(); events.waiting(); return; }
      if (frame.welcome !== true) return net.close();
      const you = typeof frame.you === 'string' && ID.test(frame.you) ? frame.you : '';
      legacy = !you || typeof frame.v !== 'number' || frame.v < GUEST_PROTOCOL;
      state = 'in';
      why = 'lost';
      net.live();
      events.inside({ you, legacy });
      return;
    }
    if (frame.people !== undefined && !legacy) events.people(guestPeople(frame.people));
    if (typeof frame.recording === 'string' && !legacy) events.recording(cleanGuestName(frame.recording) || (frame.recording ? 'Somebody' : ''));
    if (frame.pcRelay === true && frame.ice !== undefined && !legacy) events.relay(mediaRelays(frame.ice));
    const signal = callSignal(frame.signal);
    if (signal && !legacy && typeof frame.from === 'string' && ID.test(frame.from)) events.signal(frame.from, signal);
    const text = cleanText(frame.text);
    const author = cleanGuestName(frame.name);
    if (text && author) events.line({ from: typeof frame.from === 'string' ? frame.from : '', name: author, text, ...(frame.guest === true ? { guest: true } : {}) });
  }

  const look = () => net.find(number);
  const net = endpoint(relay, await identity(), {
    ready: look,
    down(reason) { if (state !== 'over') { state = 'over'; events.ended(reason ?? why); } },
    async found(entries) {
      if (!looking) return;
      looking = false;
      const known = await hostOf(invitation, entries);
      if (!known) {
        if (looks < LOOK_AGAIN_MS.length) setTimeout(() => { looking = true; look(); }, LOOK_AGAIN_MS[looks++]);
        else net.close();
        return;
      }
      await net.introduce(await fingerprint(known.pub), async (direct) => {
        const { e, cipher } = await toBox(known.box, direct.context());
        const c = await sealJson(cipher, { token: invitation.token, name, fp: net.me, v: GUEST_PROTOCOL, signs: true });
        wire = direct;
        wire.onMessage(cipher, got);
        return { e, c };
      });
    },
  });
  const tell = (frame: object) => {
    if (state !== 'in' || !wire) return false;
    wire.send(JSON.stringify(frame));
    return true;
  };
  return {
    say: (text: string): boolean => { const clean = cleanText(text); return !!clean && tell({ text: clean }); },
    signal: (to: string, signal: CallSignal): boolean => !legacy && tell({ signal, to }),
    /** Leaves; `ended` is not called for it. */
    close(): void { state = 'over'; net.close(); },
  };
}
export type GuestSession = Awaited<ReturnType<typeof joinAsGuest>>;
