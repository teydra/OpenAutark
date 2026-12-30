// Guests in a meeting, on the app's side: the window that answers the meeting's guest link (the host) and the other members'
// windows in the same call. Runs from the shell (watchGuests, once per app start), so a guest stays in while the person
// looks at another page, and a link made once is answered whenever Autark is open, in the meeting's call or not.
//
// How sound and pictures go (decided 18.12.2026): everybody connects to everybody directly, like the members among
// themselves (chat/call/people-audio.ts) – the host's window only passes the signals on: to guests over the sealed guest
// link, to members over a text channel on the connection the two windows have anyway. Nothing is forwarded or encoded a
// second time, and the host's PC carries no more than the others. The price is upload, per person
// with a camera on (640×360, 0.6 Mbit/s, sound 0.04): 1.9 Mbit/s with 4 people in the call, 4.5 with 8, and with 2 up to
// 1.74, because one other PC gets 1280×720 at 1.7 (people-media.ts CAMERA_LARGE; a phone 0.64 as before); for a
// shared screen (1280 wide, 1.5 Mbit/s) 1.5, 4.5 and 10.5. Hence MAX_GUESTS 8. Two people whose networks let nothing
// through can use a linked PC's media relay, still encrypted between them. Each guest gets a separate login after admission
// (guest-link.ts). A member whose app is older than this has no such text channel: guests see the name, and neither hears the other.
//
// What a guest says reaches people only: an agent's live ear is its own person's microphone (chat/call/media-leg.ts), and
// the chat with guests is no room history and reaches no agent.
// Owns: when this window answers a link, who may come in, the guests' connections of this window, the live chat with them. Never: what may
// cross the link (guest-link.ts), negotiation (people-audio.ts), markup.

import { computed, effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { HUMAN_ID } from '../../shared/ids.ts';
import { callSignal, type CallMember, type CallSignal, type LiveCall } from '../../shared/model/call.ts';
import type { ConversationSummary, GuestAccess } from '../../shared/model/chat.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { liveInChat } from '../calls/call-live-store.ts';
import { guestRelays, keepMediaRelay, mediaRelayServers } from '../chat/call/media-relay.ts';
import { guestReadingSide } from '../chat/call/guest-reading.ts';
import { onMemberLines, peopleCalls, peopleCircle, type MemberLine } from '../chat/call/people-call.ts';
import { setGuests } from '../chat/chat-actions.ts';
import { rpc } from '../lib/rpc.ts';
import { selfIdentity } from '../lib/self-identity.ts';
import { session } from '../lib/session.ts';
import { conversationMap, settings } from '../lib/store.ts';
import { cleanGuestName, guestId, guestPeople, hostGuests, MAX_GUEST_TEXT, type GuestHost, type GuestLine, type GuestPerson, type HostedGuest } from './guest-link.ts';

export interface GuestChatLine extends GuestLine { key: string; own: boolean }
export interface GuestRoom {
  /** This window answers the link, or is making it. */
  hosting: boolean;
  link: string;
  busy: boolean;
  status: string;
  /** A guest was removed: on this link everybody asks, also while the meeting's setting lets them in directly. */
  asks: boolean;
  asking: readonly HostedGuest[];
  /** The guests in this call, `id` as their pictures and speaking carry it (guestKey). */
  inside: ReadonlyArray<{ id: string; name: string }>;
  lines: readonly GuestChatLine[];
  /** How many of the lines the person has seen. */
  seen: number;
}
const NONE: GuestRoom = { hosting: false, link: '', busy: false, status: '', asks: false, asking: [], inside: [], lines: [], seen: 0 };
const MAX_LINES = 200;
const GUEST_KEY = 'guest:';
export const guestKey = (id: string): string => `${GUEST_KEY}${id}`;

const rooms = signal<ReadonlyMap<string, GuestRoom>>(new Map());
export const guestRoom = (conversationId: string): GuestRoom => rooms.value.get(conversationId) ?? NONE;
/** Everybody who waits for an answer, in any meeting of this window. */
export const guestsAsking: ReadonlySignal<ReadonlyArray<HostedGuest & { conversationId: string }>> = computed(() =>
  [...rooms.value].flatMap(([conversationId, room]) => room.asking.map((guest) => ({ ...guest, conversationId }))));

function patch(conversationId: string, part: Partial<GuestRoom>): void {
  const next = new Map(rooms.peek());
  next.set(conversationId, { ...(next.get(conversationId) ?? NONE), ...part });
  rooms.value = next;
}

/** This window's connections with the guests of one host; closed while there is none, so the microphone opens only for them. */
class GuestCircle {
  private open: ReturnType<typeof peopleCircle> | undefined;
  /** There was a media relay when these connections were last looked at. */
  private relayed = false;
  private readonly names = new Map<string, string>();
  private readonly call: { conversationId: string; callId: string };
  private readonly send: (to: string, signal: CallSignal) => boolean;

  constructor(call: { conversationId: string; callId: string }, send: (to: string, signal: CallSignal) => boolean) {
    this.call = call;
    this.send = send;
  }

  update(me: string, guests: ReadonlyArray<{ id: string; name: string; media?: boolean }>): void {
    const peers = guests.filter((guest) => guest.media).map(({ id, name }) => ({ id, name }));
    if (!peers.length) return this.stop();
    for (const { id, name } of peers) this.names.set(id, name);
    const relayed = mediaRelayServers().length > 0;
    const late = !!this.open && relayed && !this.relayed; // it came after they began: they are offered again with it
    this.relayed = relayed;
    this.open ??= peopleCircle({ ...this.call, person: guestKey, name: (id) => this.names.get(id) ?? '', send: async (to, data) => this.send(to, data), side: guestReadingSide(this.call), guests: true });
    this.open.audio.update(me, peers, late);
  }

  receive(from: string, data: CallSignal): void { this.open?.audio.receive(from, data); }
  stop(): void { this.open?.stop(); this.open = undefined; }
}

/** The link this window has in a meeting. */
interface Own {
  conversationId: string;
  me: string;
  host?: GuestHost;
  /** Resolves once the link is there or this window no longer answers. */
  found: Promise<void>;
  /** This window no longer answers. */
  ended(status: string): void;
  guests: readonly HostedGuest[];
  /** Let in before this device was in the call: they come in as soon as it is. */
  wanted: Set<string>;
  /** The opaque ids guests know the call's people and agents by. */
  ids: Map<string, string>;
  mode: string;
  /** As the host was last told: whoever has the link comes in at once. */
  direct: boolean;
  callId?: string;
  circle?: GuestCircle;
}
/** The text line to another member's window. */
interface Wire {
  line: MemberLine;
  send(text: string): boolean;
  /** The id its person (or the agent whose picture it is) has for our guests. */
  seat: string;
  told?: string;
  /** The guests of that window's link. */
  theirs?: { you: string; guests: GuestPerson[]; circle: GuestCircle };
}
const owns = new Map<string, Own>();
/** The meetings whose link this window answers, also while the setting keeps guests out. */
const linked = new Set<string>();
/** The links just being let go: the next start waits for it. */
const closing = new Map<string, Promise<boolean>>();
const wires = new Map<string, Wire>();
const changed = signal(0);
const bump = () => { changed.value = changed.peek() + 1; };
let lineCount = 0;

const ownName = (): string => {
  const name = cleanGuestName(selfIdentity(settings.value?.profile).name);
  return name && name !== 'You' ? name : 'Host';
};
const wireKey = (line: MemberLine) => `${line.callId} ${line.peerId}`;
const wiresOf = (conversationId: string, callId: string | undefined) => [...wires.values()].filter((wire) => wire.line.conversationId === conversationId && wire.line.callId === callId);

function show(conversationId: string): void {
  const own = owns.get(conversationId);
  const mine = own?.callId ? own.guests.filter((guest) => guest.state === 'in') : [];
  const theirs = [...wires.values()].filter((wire) => wire.line.conversationId === conversationId).flatMap((wire) => wire.theirs?.guests ?? []);
  patch(conversationId, { inside: [...mine, ...theirs].map(({ id, name }) => ({ id: guestKey(id), name })), asking: own?.guests.filter((guest) => guest.state === 'asking' && !own.wanted.has(guest.id)) ?? [] });
}

function addLine(conversationId: string, line: GuestLine, own: boolean): void {
  const room = rooms.peek().get(conversationId) ?? NONE;
  const lines = [...room.lines, { ...line, own, key: String(++lineCount) }];
  const dropped = Math.max(0, lines.length - MAX_LINES);
  patch(conversationId, { lines: lines.slice(dropped), seen: Math.max(0, room.seen - dropped) + (own && room.seen === room.lines.length ? 1 : 0) });
}

// ------------------------------------------------------------------ the host

const UNREACHED = "Guests can't reach this PC right now. Autark keeps trying.";

/** Answers the meeting's guest link; resolves when it is there. Without `make` nothing shows until then, and nothing is made. */
export async function startGuests(conversationId: string, make = true): Promise<void> {
  if (typeof RTCPeerConnection === 'undefined' || access(conversationId) === 'off') return;
  const before = owns.get(conversationId);
  if (before) {
    const { hosting, link } = guestRoom(conversationId);
    if (!make || link) return;
    if (hosting) return before.found; // it is being made
    void shut(before);
  }
  let found = (): void => undefined;
  let link = '';
  const own: Own = {
    conversationId, me: guestId(), guests: [], wanted: new Set(), ids: new Map(), mode: '', direct: false,
    found: new Promise((done) => { found = done; }),
    ended(status) {
      if (owns.get(conversationId) !== own) return;
      owns.delete(conversationId);
      own.circle?.stop();
      for (const wire of wires.values()) if (wire.line.conversationId === conversationId && wire.told) { wire.told = undefined; wire.send('{"end":true}'); }
      patch(conversationId, { hosting: false, busy: false, link: '', status, asks: false });
      show(conversationId);
      found();
    },
  };
  owns.set(conversationId, own);
  if (make) patch(conversationId, { hosting: true, busy: true, link: '', status: '' });
  const failed = (): void => {
    if (owns.get(conversationId) !== own) return;
    if (link || !make) linked.delete(conversationId); // there is no link for this meeting any more
    own.ended(link ? 'The guest link has ended' : make ? 'Guest link unavailable, try again' : '');
    bump();
  };
  try {
    if (make) bump(); // watch the meeting even while the link is being made
    await closing.get(conversationId);
    const host = await hostGuests({
      ready(text) {
        if (owns.get(conversationId) !== own) return;
        link = text;
        linked.add(conversationId);
        patch(conversationId, { hosting: true, link, busy: false });
        found();
      },
      reach(on) {
        if (owns.get(conversationId) !== own) return;
        if (!on || guestRoom(conversationId).status === UNREACHED) patch(conversationId, { status: on ? '' : UNREACHED });
      },
      guests(guests) {
        own.guests = guests;
        for (const id of own.wanted) if (!guests.some((guest) => guest.id === id && guest.state === 'asking')) own.wanted.delete(id);
        show(conversationId);
        bump();
      },
      signal(from, to, data) {
        if (to === own.me) own.circle?.receive(from, data);
        else wiresOf(conversationId, own.callId).find((wire) => wire.seat === to)?.send(JSON.stringify({ signal: data, from }));
      },
      relay(login) { keepMediaRelay(login); bump(); },
      relays: (guests) => guestRelays(guests),
      line(line) {
        addLine(conversationId, line, line.from === own.me);
        for (const wire of wiresOf(conversationId, own.callId)) if (wire.told) wire.send(JSON.stringify({ line }));
      },
      ended: failed,
    }, rpc, { door: conversationId, make });
    if (owns.get(conversationId) !== own) return void host.close();
    own.host = host;
    bump();
  } catch { failed(); }
  await own.found;
}

/** This window stops answering the link; `end`: nobody comes in with it any more. False: the runtime did not hear it. */
function shut(own: Own, end = false): Promise<boolean> {
  own.ended('');
  const gone = own.host?.close(end) ?? Promise.resolve(true);
  closing.set(own.conversationId, gone);
  void gone.then(() => { if (closing.get(own.conversationId) === gone) closing.delete(own.conversationId); });
  return gone;
}

/** Ends the meeting's link for good: the next one is new. */
export async function endGuests(conversationId: string): Promise<void> {
  const own = owns.get(conversationId);
  if (!own) return;
  linked.delete(conversationId);
  if (await shut(own, true)) return;
  linked.add(conversationId); // answered again as before
  patch(conversationId, { status: 'The link still works: Autark on this PC did not answer. Try again.' });
  bump();
}

/** Lets a guest in; before this device is in the call, they come in together with it (the caller joins). */
export function admitGuest(conversationId: string, id: string): void {
  const own = owns.get(conversationId);
  if (!own?.host) return;
  if (own.callId) own.host.admit(id);
  else { own.wanted.add(id); show(conversationId); }
}
export function declineGuest(conversationId: string, id: string): void { owns.get(conversationId)?.host?.decline(id); }
/** Puts a guest out. The link alone would let them in again at once, so from here on guests ask. */
export function removeGuest(conversationId: string, key: string): void {
  const own = owns.get(conversationId);
  if (!own?.host) return;
  if (access(conversationId) === 'direct') patch(conversationId, { status: 'New guests now ask to join', asks: true });
  own.host.remove(key.slice(GUEST_KEY.length));
  bump();
}
/** The setting holds again on this link: the person chose who may come in. */
function trust(conversationId: string): void { if (rooms.peek().get(conversationId)?.asks) patch(conversationId, { status: '', asks: false }); }
export function hasGuest(conversationId: string, key: string): boolean {
  return !!owns.get(conversationId)?.guests.some((guest) => guestKey(guest.id) === key);
}

/** Says something in the live chat with the guests: the hosts pass it on, and back to this window. */
export function sayToGuests(conversationId: string, text: string): boolean {
  const said = text.trim().slice(0, MAX_GUEST_TEXT);
  if (!said) return false;
  const own = owns.get(conversationId);
  let sent = !!own?.host && own.host.say(own.me, ownName(), said);
  for (const wire of wires.values()) if (wire.line.conversationId === conversationId && wire.theirs?.you) sent = wire.send(JSON.stringify({ text: said })) || sent;
  return sent;
}
export function sawGuestLines(conversationId: string): void {
  const room = rooms.peek().get(conversationId);
  if (room && room.seen !== room.lines.length) patch(conversationId, { seen: room.lines.length });
}

/** The meeting's setting, as it is stored – a restricted meeting asks even where 'direct' stands: a link is no invitation. */
const access = (conversationId: string): GuestAccess => {
  const chat = conversationMap.value.get(conversationId);
  if (!chat || chat.archivedAt !== undefined || !isMeeting(chat.settings)) return 'off';
  const { guests } = chat.settings;
  if (isRestricted(chat.settings)) {
    // A person's summary maps self to human. Owner/device summaries are filtered by the runtime
    // (own-pair.ts): a later CEO may be invited by their own id, not the human row.
    const who = session.value;
    if (!who || (who.kind === 'person' && !chat.members.some((member) => member.memberId === HUMAN_ID && member.leftAt === undefined))) return 'off';
    if (guests === 'direct') return 'ask';
  }
  return guests ?? 'ask';
};
/** How guests come in now: the setting, or asking once somebody was removed, until the person chooses again or the call ends. */
export function guestAccess(conversationId: string): GuestAccess {
  const set = access(conversationId);
  return set === 'direct' && guestRoom(conversationId).asks ? 'ask' : set;
}
/** The person chooses how guests come in. The stored setting chosen again opens a link that only a removal had closed. */
export function chooseGuests(chat: ConversationSummary, value: GuestAccess): void {
  if (value !== access(chat.id)) { void setGuests(chat, value); return; }
  const own = owns.get(chat.id);
  if (own) { own.mode = ''; bump(); }
}

/** The opaque id guests know one of the call's people or agents by. */
const idOf = (own: Own, key: string): string => own.ids.get(key) ?? own.ids.set(key, guestId()).get(key)!;
const agentKey = (member: Pick<CallMember, 'id' | 'name'>): string => `agent:${member.id ?? member.name}`;

/** Who is in the call, as guests see it: opaque ids, names, and who can be heard or seen (`showing`: the agents' ids there). */
function roster(own: Own, call: LiveCall, seats: Map<string, Wire>, showing: ReadonlySet<string>): GuestPerson[] {
  const mine = selfIdentity(settings.value?.profile).name;
  const people: GuestPerson[] = [{ id: own.me, name: ownName(), media: true }];
  const named = new Set([mine]);
  const speaking = new Set(liveInChat(own.conversationId)?.agents.filter((agent) => agent.speaking).map((agent) => agent.agentId));
  for (const member of call.members ?? []) {
    const name = cleanGuestName(member.name) || 'Member';
    if (member.kind === 'agent') {
      const id = idOf(own, agentKey(member));
      people.push({ id, name, agent: true, ...(showing.has(id) ? { media: true as const } : {}), ...(speaking.has(member.id ?? '') ? { speaking: true as const } : {}) });
    } else if (!named.has(member.name)) {
      named.add(member.name);
      const seat = seats.get(member.name);
      people.push(seat ? { id: seat.seat, name, media: true } : { id: idOf(own, `person:${member.name}`), name });
    }
  }
  return people;
}

/** Brings one link in step with the call, the setting and the members' windows. */
function follow(own: Own, call: LiveCall | undefined): void {
  const host = own.host;
  const guests = access(own.conversationId);
  if (guests === 'off') return void shut(own); // the link stays the meeting's: once guests are allowed again it works again
  if (!host) return;
  if (own.callId && own.callId !== call?.callId) { // the call is over for this window; the link goes on
    own.callId = undefined;
    own.circle?.stop();
    own.circle = undefined;
    own.ids.clear();
    own.me = guestId();
    own.direct = false;
    untracked(() => host.callEnded());
  }
  const mode = `${guests} ${call?.callId ?? ''}`;
  if (own.mode !== mode) { // only on a change: removing a guest makes the next ones ask, and that holds
    own.mode = mode;
    if (call) { own.callId = call.callId; own.circle ??= new GuestCircle(call, (to, data) => host.signal(own.me, to, data)); }
    host.inCall(!!call);
    untracked(() => { trust(own.conversationId); show(own.conversationId); });
  }
  const direct = guests === 'direct' && !!call && !untracked(() => guestRoom(own.conversationId).asks);
  if (own.direct !== direct) { own.direct = direct; host.direct(direct); }
  if (!call) return;
  const open = wiresOf(own.conversationId, call.callId);
  const seats = new Map<string, Wire>(); // a person's devices are one person: the first one talks with the guests
  const mine = selfIdentity(settings.value?.profile).name;
  const showing = new Set<string>(); // an agent keeps its id for guests, with a picture or without
  for (const wire of open) {
    if (wire.line.agent) showing.add(wire.seat = idOf(own, `agent:${wire.line.agent}`));
    else if (wire.line.name && wire.line.name !== mine && !seats.has(wire.line.name)) seats.set(wire.line.name, wire);
  }
  host.people(roster(own, call, seats, showing));
  host.recording(cleanGuestName(call.recording?.name ?? '') || (call.recording ? 'Somebody' : ''));
  const inside = own.guests.filter((guest) => guest.state === 'in').map(({ id, name }) => ({ id, name, guest: true as const, media: true as const }));
  untracked(() => {
    own.circle?.update(own.me, inside);
    for (const wire of open) {
      const told = JSON.stringify({ people: inside, ...(wire.line.agent || seats.get(wire.line.name) === wire ? { you: wire.seat } : {}) });
      if ((inside.length || wire.told) && wire.told !== told && wire.send(told)) wire.told = told;
    }
    for (const id of [...own.wanted]) { own.wanted.delete(id); host.admit(id); }
  });
}

// ------------------------------------------------------------------ the other members' windows

/** A frame from another member's window: of its own guests, or for ours. */
function fromMember(wire: Wire, text: string): void {
  let frame: Record<string, unknown> | null;
  try { frame = JSON.parse(text) as Record<string, unknown> | null; } catch { return; }
  if (!frame || typeof frame !== 'object') return;
  const { conversationId, callId, name } = wire.line;
  const own = owns.get(conversationId);
  const data = frame.signal === undefined ? undefined : callSignal(frame.signal);

  if (typeof frame.to === 'string') { if (data && own?.callId === callId && wire.told) own.host?.signal(wire.seat, frame.to, data); return; }
  if (typeof frame.text === 'string') { if (own?.callId === callId && wire.told) own.host?.say(wire.seat, cleanGuestName(name) || 'Member', frame.text); return; }

  if (frame.end === true) { wire.theirs?.circle.stop(); wire.theirs = undefined; return show(conversationId); }
  if (frame.people !== undefined) {
    const you = typeof frame.you === 'string' && /^[\w-]{6,40}$/.test(frame.you) ? frame.you : '';
    const guests = guestPeople(frame.people).filter((person) => person.guest);
    wire.theirs ??= { you, guests, circle: new GuestCircle({ conversationId, callId }, (to, signal) => wire.send(JSON.stringify({ signal, to }))) };
    Object.assign(wire.theirs, { you, guests });
    wire.theirs.circle.update(you, you ? guests : []);
    return show(conversationId);
  }
  if (!wire.theirs) return;
  if (data && typeof frame.from === 'string') return wire.theirs.circle.receive(frame.from, data);
  const line = frame.line as Partial<GuestLine> | undefined;
  const from = cleanGuestName(line?.name);
  if (line && from && typeof line.text === 'string' && line.text.length <= MAX_GUEST_TEXT && typeof line.from === 'string') {
    const mine = line.from === wire.theirs.you;
    if (!mine || !own) addLine(conversationId, { from: line.from, name: from, text: line.text, ...(line.guest === true ? { guest: true } : {}) }, mine);
  }
}

/** Shell-level, once per app start. */
export function watchGuests(calls: ReadonlySignal<readonly LiveCall[]>, talking: (conversationId: string) => boolean): () => void {
  if (typeof RTCPeerConnection === 'undefined') return () => undefined;
  onMemberLines({
    open(line, send) {
      const key = wireKey(line);
      const before = wires.get(key);
      before?.theirs?.circle.stop();
      if (send) wires.set(key, { line, send, seat: guestId() }); else wires.delete(key);
      if (before?.theirs) show(line.conversationId);
      bump();
    },
    message(line, text) { const wire = wires.get(wireKey(line)); if (wire) fromMember(wire, text); },
  });
  let inCalls = new Set<string>();
  // The links this PC answers, from before this window opened. One made here is there already.
  void rpc.call('guests.links', {}).then(({ doors }) => { for (const id of doors) linked.add(id); bump(); }).catch(() => undefined);
  return effect(() => {
    void changed.value;
    const now = peopleCalls(calls.value, talking);
    // Entering a call, this window looks for its link: it may have been made in another one, and this one is nearer now.
    for (const { conversationId } of now) if (!inCalls.has(conversationId)) linked.add(conversationId);
    for (const id of linked) if (!owns.has(id) && access(id) !== 'off') untracked(() => void startGuests(id, false));
    for (const own of [...owns.values()]) follow(own, calls.value.find((call) => call.conversationId === own.conversationId && now.some((one) => one.callId === call.callId)));
    const next = new Set(now.map((call) => call.conversationId));
    untracked(() => { for (const id of inCalls) if (!next.has(id)) patch(id, { lines: [], seen: 0, inside: [] }); });
    inCalls = next;
  });
}
