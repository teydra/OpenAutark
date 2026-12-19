// The encrypted line between a meeting's host and the guests who open its link in a browser (openautark.com/meet).
// A disposable endpoint, never a company device: only the URL fragment carries the invitation, the relay sees fresh
// identities and ciphertext, and every guest has a channel of its own to the host. The host's side decides who is in:
// before that a guest learns nothing but "wait". Once in, a guest gets the names of who is in the call, their WebRTC
// signals (people-audio.ts carries the sound and the pictures, directly from person to person) and the live chat.
//
// Protocol 2 (0.3.68). Guest → host: { text } · { signal, to }. Host → guest: { wait, v } while it asks · { welcome, v, you }
// when let in · { people } · { signal, from } · { from, name, text, guest? } · { gone: why } before it closes.
// C38: { recording: name } while somebody records the meeting and { recording: '' } when it ended. A page that shows it says so
// when it asks (`signs`); any other is told in a line of its chat, so no guest is recorded unseen.
// Protocol 1 (0.3.65–0.3.67): the host's first frame is { welcome, voice }, then { name, text } both ways and sound with
// the host alone. An old page with this host and this page with an old host chat; they have no sound or picture. An old
// page gives up 25 s after it opened unless it was welcomed, and shows no wait of its own: it is welcomed at once and told
// in a line that it still waits, and once let in, that it only chats.
// Owns: the session, admission and what may cross it. Never: media, RPC, company data, history or persistence.
import { b64url, fromB64url, fromUtf8, random, readU32, same, utf8 } from '../../shared/bytes.ts';
import { fingerprint, newDeviceKey, sign } from '../../shared/link/crypto.ts';
import { boxText, fromSender, helloText, newBox, openJson, sealJson, toBox, type CounterCipher } from '../../shared/link/seal.ts';
import { Tunnel } from '../../shared/link/tunnel.ts';
import { callSignal, recordingNotice, type CallSignal } from '../../shared/model/call.ts';
import { DEFAULT_RELAY, RELAY_WATCHDOG_MS } from '../../shared/model/relay.ts';

const INFO = 'autark-guest-v1';
export const GUEST_PROTOCOL = 2;
export const MAX_GUESTS = 8;
export const MAX_GUEST_TEXT = 1000;
const KEY = /^[\w-]{43}$/;
const FP = /^[a-f0-9]{64}$/;
const ID = /^[\w-]{6,40}$/;
const MAX_PEOPLE = 60;
/** A closing frame is sealed asynchronously; the channel stays this long so that it still leaves. */
const LAST_WORD_MS = 250;
/** What an old page reads in its chat, the one place where it shows words of ours. */
const oldPageLine = (text: string) => ({ name: 'Autark', text });
const RECORDING_ENDED = 'The recording has ended.';
const OLD_WAITS = oldPageLine('The host sees that you are here. Nobody reads what you write until they let you in.');
const OLD_CHATS = oldPageLine('You are in. This page can only chat: nobody hears you, whatever its microphone button says. For sound and video, open the invitation link again.');

/** Somebody in the call as a guest sees them. `media`: sends and takes sound and pictures. */
export interface GuestPerson { id: string; name: string; agent?: true; guest?: true; media?: true; speaking?: true }
/** One line of the live chat with guests. `from`: the sender's id in this session. */
export interface GuestLine { from: string; name: string; text: string; guest?: true }
/** Why a guest is out. `lost`: the connection went away; `refused`: the link is wrong, used up or full. */
export type GuestGone = 'declined' | 'removed' | 'ended' | 'off' | 'lost' | 'refused';
const GONE: readonly GuestGone[] = ['declined', 'removed', 'ended', 'off'];
/** A guest on the host's side. `media`: false for an old page, which only chats. */
export interface HostedGuest { id: string; name: string; state: 'asking' | 'in'; media: boolean }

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

// ------------------------------------------------------------------ the relay, the same for both sides

type Json = Record<string, unknown>;
interface EndpointHooks {
  /** The relay knows this endpoint. */
  ready(): void | Promise<void>;
  frame(frame: Json): void | Promise<void>;
  /** The connection is gone (once). */
  down(): void;
}

async function identity() {
  const device = await newDeviceKey();
  return { device, me: await fingerprint(device.pub), box: await newBox() };
}

function endpoint(relay: string, { device, me, box }: Awaited<ReturnType<typeof identity>>, seeks: string | undefined, on: EndpointHooks) {
  const channels = new Map<number, Tunnel>();
  const ws = new WebSocket(relay);
  ws.binaryType = 'arraybuffer';
  let closed = false;
  let greeted = false;
  let live = false;
  const send = (frame: object) => { if (!closed && ws.readyState === 1) ws.send(JSON.stringify(frame)); };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    for (const wire of [...channels.values()]) wire.ended();
    channels.clear();
    ws.close();
    on.down();
  };
  let watchdog = setTimeout(close, 25_000);
  const beat = () => { clearTimeout(watchdog); if (!closed) watchdog = setTimeout(close, RELAY_WATCHDOG_MS); };

  async function receive(data: string | ArrayBuffer) {
    if (closed) return;
    if (live) beat();
    if (data instanceof ArrayBuffer) {
      const bytes = new Uint8Array(data);
      // Only a single sealed text frame, never raw tunnel binary.
      if (bytes[4] === 1) channels.get(readU32(bytes))?.receive(bytes);
      return;
    }
    const f = JSON.parse(data) as Json;
    if (f.t === 'beat') return send({ t: 'beat' });
    if (f.t === 'challenge') {
      const signed = async (value: string) => b64url(await sign(device.privateKey, utf8(value)));
      return send({ t: 'hello', v: 1, pub: b64url(device.pub), sig: await signed(helloText(String(f.n))),
        box: box.pub, boxSig: await signed(boxText(box.pub)), findable: !seeks, peers: seeks ? [seeks] : [] });
    }
    if (f.t === 'ready') {
      if (f.fp !== me || greeted) return close();
      greeted = true;
      return on.ready();
    }
    if (f.t === 'closed') return channels.get(Number(f.tid))?.ended();
    return on.frame(f);
  }
  let queue = Promise.resolve();
  ws.onmessage = ({ data }) => { queue = queue.then(() => receive(data as string | ArrayBuffer)).catch(close); };
  ws.onclose = ws.onerror = close;

  return {
    me, box, send, close,
    /** Connected for good: from now on the relay's beat keeps it. */
    live() { live = true; beat(); },
    tunnel(tid: number, peer: string, cipher: CounterCipher, got: (frame: Json) => void, ended: () => void): Tunnel | undefined {
      if (closed || channels.has(tid)) return undefined;
      const wire: Tunnel = new Tunnel(tid, peer, {
        send(frame) { if (ws.bufferedAmount > 512_000) wire.close(); else ws.send(new Uint8Array(frame)); },
        close: () => send({ t: 'close', tid }),
      }, cipher);
      channels.set(tid, wire);
      wire.onClose(() => { channels.delete(tid); ended(); });
      wire.onMessage((bytes, text) => {
        if (!text || closed) return;
        let frame: unknown;
        try { frame = JSON.parse(fromUtf8(bytes)); } catch { return; }
        if (frame && typeof frame === 'object') got(frame as Json);
      });
      return wire;
    },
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
  ended(): void;
}

interface Peer extends HostedGuest { cipher: CounterCipher; wire?: Tunnel; gone?: true; /** Its page shows the recording sign. */ signs: boolean; mayWrite(): boolean; maySignal(): boolean }

/** Opens a meeting to guests. Nobody is let in before `direct(true)` or `admit`. */
export async function hostGuests(events: HostEvents, relay = DEFAULT_RELAY) {
  const secret = b64url(random(32));
  const peers = new Map<string, Peer>(); // by relay identity, which stays here
  const used = new Set<string>();
  const out = new Set<string>(); // declined or removed: this identity stays out
  let people: readonly GuestPerson[] = [];
  let direct = false;
  let over = false;
  let recorder = ''; // who records the meeting

  const tell = (peer: Peer, frame: object) => { if (!peer.gone) peer.wire?.send(JSON.stringify(frame)); };
  const inside = () => [...peers.values()].filter((peer) => peer.state === 'in' && !peer.gone && peer.wire);
  const find = (id: string) => [...peers.values()].find((peer) => peer.id === id && !peer.gone);
  const changed = () => {
    if (over) return;
    events.guests([...peers.values()].filter((peer) => peer.wire && !peer.gone).map(({ id, name, state, media }) => ({ id, name, state, media })));
  };
  function roster(): void {
    const guests = inside();
    const all: GuestPerson[] = [...people, ...guests.map(({ id, name, media }) => ({ id, name, guest: true as const, ...(media ? { media: true as const } : {}) }))];
    for (const peer of guests) if (peer.media) tell(peer, { people: all.filter((one) => one.id !== peer.id).slice(0, MAX_PEOPLE) });
  }
  /** Tells a guest that the meeting is recorded, or no longer is. */
  function sign(peer: Peer): void {
    const text = recorder ? `${recordingNotice(recorder)}.` : RECORDING_ENDED;
    tell(peer, peer.signs ? { recording: recorder } : peer.media ? { from: '', ...oldPageLine(text) } : oldPageLine(text));
  }
  function admit(id: string): void {
    const peer = find(id);
    if (!peer || over || peer.state === 'in' || !peer.wire) return;
    peer.state = 'in';
    tell(peer, peer.media ? { welcome: true, v: GUEST_PROTOCOL, you: peer.id } : OLD_CHATS);
    if (recorder) sign(peer);
    changed();
    roster();
  }
  /** Says why and closes; nothing else of the meeting reaches this guest from here on. */
  function putOut(peer: Peer, why: GuestGone): void {
    if (peer.gone) return;
    if (peer.media) tell(peer, { gone: why });
    peer.gone = true;
    setTimeout(() => peer.wire?.close(), LAST_WORD_MS);
  }
  function dismiss(id: string, why: 'declined' | 'removed'): void {
    for (const [fp, peer] of peers) {
      if (peer.id !== id || peer.gone) continue;
      out.add(fp);
      putOut(peer, why);
      if (why === 'removed') direct = false; // whoever was removed does not simply walk in again under a new name
      changed();
      roster();
    }
  }
  function say(line: GuestLine): void {
    for (const peer of inside()) tell(peer, peer.media ? line : { name: line.guest ? `Guest · ${line.name}` : line.name, text: line.text });
    events.line(line);
  }
  function got(peer: Peer, frame: Json): void {
    if (over || peer.gone || peer.state !== 'in') return; // before Let in a guest's words go nowhere
    const text = cleanText(frame.text);
    if (text && peer.mayWrite()) say({ from: peer.id, name: peer.name, text, guest: true });
    const signal = callSignal(frame.signal);
    if (!signal || !peer.media || typeof frame.to !== 'string' || !peer.maySignal()) return;
    const other = find(frame.to);
    if (!other) events.signal(peer.id, frame.to, signal);
    else if (other !== peer && other.state === 'in' && other.media) tell(other, { signal, from: peer.id });
  }
  function forget(fp: string): void {
    if (!peers.delete(fp) || over) return;
    net.send({ t: 'update', peers: [...peers.keys()] });
    changed();
    roster();
  }

  // The link names this identity, so it stays the same when the connection drops (a phone put aside, a change of network):
  // the host comes back under it, and the guests join again with the link they have.
  const self = await identity();
  let linked = false;
  let tries = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const connect = (): ReturnType<typeof endpoint> => endpoint(relay, self, undefined, {
    ready() {
      net.live();
      tries = 0;
      if (linked) return;
      linked = true;
      events.ready('https://openautark.com/meet/#' + [self.me, self.box.pub, secret].join('.'));
    },
    down() {
      if (over) return;
      peers.clear();
      if (!linked) { over = true; return events.ended(); }
      changed();
      retry = setTimeout(() => { net = connect(); }, Math.min(10_000, 500 * 2 ** tries++));
    },
    async frame(f) {
      if (f.t === 'presence') { if (!f.online) forget(String(f.fp)); return; }
      if (f.t === 'incoming') {
        const fp = String(f.from);
        const peer = peers.get(fp);
        if (!peer || peer.wire || over) return;
        peer.wire = net.tunnel(Number(f.tid), fp, peer.cipher, (frame) => got(peer, frame), () => forget(fp));
        if (!peer.wire) return;
        if (!peer.media) tell(peer, { welcome: true, voice: false }); // only stops its 25 s: it is not in (got, inside)
        if (direct) return admit(peer.id);
        tell(peer, peer.media ? { wait: true, v: GUEST_PROTOCOL } : OLD_WAITS);
        return changed();
      }
      if (f.t !== 'pair') return;
      const from = String(f.from);
      const e = String(f.e);
      const refuse = () => net.send({ t: 'pairReply', ref: f.ref, error: 'failed' });
      if (over || peers.size >= MAX_GUESTS || peers.has(from) || out.has(from) || !FP.test(from) || !KEY.test(e) || used.size >= 1024 || used.has(e)) return refuse();
      const cipher = await fromSender(net.box, e, INFO);
      if (!cipher || b64url(fromB64url(e)) !== e) return refuse();
      const request = await openJson(cipher, String(f.c)) as { token?: unknown; name?: unknown; fp?: unknown; v?: unknown; signs?: unknown } | undefined;
      const name = cleanGuestName(request?.name);
      if (!name || request?.fp !== from || typeof request.token !== 'string' || !same(utf8(request.token), utf8(secret))) return refuse();
      // One admission per ephemeral key: never restart the cipher's counters for a replay.
      used.add(e);
      const media = typeof request.v === 'number' && request.v >= GUEST_PROTOCOL;
      peers.set(from, { id: guestId(), name, state: 'asking', media, signs: media && request.signs === true, cipher, mayWrite: budget(20), maySignal: budget(150) });
      net.send({ t: 'update', peers: [...peers.keys()] });
      net.send({ t: 'pairReply', ref: f.ref, c: 'ok' });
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
    recording(name: string): void { if (name !== recorder) { recorder = name; for (const peer of inside()) sign(peer); } },
    /** Somebody's signal for a guest. */
    signal(from: string, to: string, signal: CallSignal): boolean {
      const peer = find(to);
      if (!peer || peer.state !== 'in' || !peer.media) return false;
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
      clearTimeout(retry);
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
  signal(from: string, signal: CallSignal): void;
  line(line: GuestLine): void;
  ended(why: GuestGone): void;
}

/** What a link's fragment carries; undefined when the link is not complete. */
export function guestInvitation(fragment: string): { host: string; boxKey: string; token: string } | undefined {
  const [host = '', boxKey = '', token = ''] = fragment.split('.');
  return FP.test(host) && KEY.test(boxKey) && KEY.test(token) ? { host, boxKey, token } : undefined;
}

/** Asks to join the meeting of a link. Throws when the link or the name cannot be one. */
export async function joinAsGuest(events: GuestEvents, invite: { fragment: string; name: string }, relay = DEFAULT_RELAY) {
  const invitation = guestInvitation(invite.fragment);
  const name = cleanGuestName(invite.name);
  if (!name || !invitation) throw new Error('Invalid invitation');
  const { host, boxKey, token } = invitation;
  let state: 'new' | 'waiting' | 'in' | 'over' = 'new';
  let legacy = false;
  let why: GuestGone = 'refused';
  let cipher: CounterCipher | undefined;
  let wire: Tunnel | undefined;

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
    const signal = callSignal(frame.signal);
    if (signal && !legacy && typeof frame.from === 'string' && ID.test(frame.from)) events.signal(frame.from, signal);
    const text = cleanText(frame.text);
    const author = cleanGuestName(frame.name);
    if (text && author) events.line({ from: typeof frame.from === 'string' ? frame.from : '', name: author, text, ...(frame.guest === true ? { guest: true } : {}) });
  }

  const net = endpoint(relay, await identity(), host, {
    async ready() {
      const sealed = await toBox(boxKey, INFO);
      cipher = sealed.cipher;
      net.send({ t: 'pair', ref: 1, to: host, e: sealed.e, c: await sealJson(cipher, { token, name, fp: net.me, v: GUEST_PROTOCOL, signs: true }) });
    },
    down() { if (state !== 'over') { state = 'over'; events.ended(why); } },
    frame(f) {
      if (f.t === 'pairReply') { if (f.c === 'ok') net.send({ t: 'open', ref: 2, to: host }); else net.close(); }
      else if (f.t === 'opened') { if (cipher && !wire) wire = net.tunnel(Number(f.tid), host, cipher, got, () => net.close()); }
      else if (f.t === 'error' || (f.t === 'presence' && !f.online && f.fp === host && wire)) net.close();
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
