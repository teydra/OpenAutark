// A phone app (apps/android, apps/ios) reaches this PC like a linked PC: by its key, with no VPN – directly on the peer
// listener's /peer/phone (http/peer.ts) whenever one of this PC's addresses answers, else on direct WebRTC after an introduction by the
// meeting server. It pairs with the one pairing flow (runtime/remote). Over either way the usual pinned-key handshake
// runs, then the channel carries the one frame set of every link (shared/link/frames.ts) through the phones island
// (devices/phones: one RPC connection per phone with the scope its row gives, no token).
// Only the key of an accepted phone (or one its signed row admits) whose row gives it a scope here gets a channel; any
// other key is refused in the handshake (4003). The key is checked again at auth; a removed phone's channels end after
// the drain (prune). A phone app below FRAMES_PROTOCOL hears {t:'floor', need, app} first, then its channel ends.
// {t:'enrol'}: a phone paired before asks for its company certificate and rows ({t:'enrolled', …} or with error).
// {t:'companies', offers: {mark}} (23.12.2026): a linked phone asks which companies its person has on their other devices
// ({t:'companies', companies: [], offers}, remote/company-offers.ts); an older app asks with `have` and hears of none, because it would
// take each by itself. {t:'add', company, device, mark, sig}: the person tapped one ({t:'added', company, grant | ask, code |
// off, on | error}). The first answer also names, in `left`, the leaves this PC still carries to that phone for companies that are gone from here
// (company/parcels.ts): a phone whose companies share one device key has no link of its own for them. {t:'carriedHeard',
// user, at, by} says that it has one.
// {t:'mark', mark} (22.12.2026): a linked phone says which device it is, once on each channel (shared/company/about.ts); an
// older app does not, and an older PC does not listen.
// {t:'left', left} (21.12.2026): a leave kept here names this phone (runtime/company/leave.ts) – its person left the company
// on all their devices. Its live channel hears it, answers {t:'leftHeard'} and ends (tellLeft); a named phone that links
// later is let through the handshake for this one frame, then refused (4003: an older phone app takes it as today's
// refusal). The phone app forgets the company only on this frame from a PC it pins, or on the signed `left` in it (from any
// PC of the company) – never on a close code.
// {t:'removed'} (23.12.2026): a linked phone's rights here ended – removed, its person's access ended, or given to somebody this
// PC does not serve. Its channels hear it before they close (phones/link.ts); the app lets the company's plan login go. Only
// with gone:true did the company let the phone go: then the app says so and offers adding it again (2.1.199). 28.12.2026: a
// phone that was off then hears it at its next link: its key is let through the handshake for this one frame, then refused (4003).
// The bytes per phone and path are counted (phone-traffic.ts; what they were: phone-kinds.ts) for Settings › Devices, the
// daily log line and one STATUS.md line when a phone goes over its daily share of the meeting server's tunnel budget.
// Owns: accepting a phone's channel on a tunnel or direct socket and the enrol answer. Never: gives a phone the owner
// token, a PC's sync, or serves anything but frames.

import type { Logger } from '../../contracts.ts';
import { REFUSED_CLOSE, acceptSecure, type CloseWhy, type SecureChannel, type SocketLike } from '../channel.ts';
import { FRAMES_PROTOCOL, type Signer } from '../../../shared/link/index.ts';
import { fingerprintOf, fromB64url } from '../keys.ts';
import { isMark, type Leave } from '../../../shared/company/index.ts';
import type { DeviceRecord } from '../repo.ts';
import type { PhoneLinks } from '../phones/link.ts';
import { PhoneTraffic, type PhoneCount, type PhonePath } from './phone-traffic.ts';
import { LEFT_HEARD } from './carry.ts';

export interface PhoneBridgeDeps {
  identity: Signer;
  log: Logger;
  /** The phones' links (devices/phones): where an accepted channel serves, and whether a phone's row gives it a scope (`may`). */
  links: Pick<PhoneLinks, 'add'> & Partial<Pick<PhoneLinks, 'may' | 'expect'>>;
  /** The device record behind a key's fingerprint: a direct socket names its phone only in the handshake. */
  phone?(fingerprint: string): DeviceRecord | undefined;
  now?: () => number;
  /** identity-sync P5: a phone unknown here that shows its row signed by a device of my list (runtime/company/trust.ts). */
  admit?(rows: unknown[], key: string, claimedId: string): Promise<boolean>;
  /** P5: a phone of the company app asks for its certificate and rows over its channel ({t:'enrol'}, enrol.ts). */
  enrol?(deviceId: string): Promise<unknown>;
  /** The companies the phone's person has on their other devices (remote/company-offers.ts forPhone), and one of them for the phone (addToPhone). */
  offers?(deviceId: string, mark: unknown): Promise<unknown[]>;
  add?(deviceId: string, tap: unknown): Promise<object>;
  /** The phone asks this PC for a new company of its person (remote/asked-company.ts); it asks again until it has the key. */
  create?(deviceId: string, ask: unknown): object;
  /** The phone says its device mark ({t:'mark'}, devices/marks.ts). */
  mark?(deviceId: string, mark: string): void;
  /** The leaves this PC still carries to the phone with this key (base64url), each with its company (company/parcels.ts parcelsFor). */
  carried?(key: string): Array<Leave & { company: string }>;
  /** That phone has the leave it names (parcels.ts phoneHeard). */
  carriedHeard?(key: string, said: { user?: unknown; at?: unknown; by?: unknown }): void;
  /** This PC's Autark version, named to a phone app below the floor. */
  version?(): string | undefined;
  /** The leave kept here that names the phone with this key (base64url; runtime/company/leave.ts naming). */
  left?(key: string): Leave | undefined;
  /** Whether the company let the phone with this key (base64url) go, which says it has this device id (devices/phones/scope.ts phoneRemoved). */
  removed?(key: string, claimedId: string): boolean;
}

/** How long a live phone has to answer that it heard the leave (an older app does not answer). */
const HEARD_MS = 3_000;

const keyOf = (pub: Uint8Array): string => Buffer.from(pub).toString('base64url');

/** The device id behind a key, when it is a phone that may link here. */
type Trust = (pub: Uint8Array, id: string, rows: unknown[]) => string | undefined | Promise<string | undefined>;

/** A relay phone: a phone record carrying the key it pairs with. */
export const relayPhone = (record: DeviceRecord | undefined): record is DeviceRecord =>
  Boolean(record && record.kind === 'phone' && !record.self && !record.revokedAt && record.status !== 'revoked' && record.publicKey);

/** True while a phone app is linked (the peer listener stays open for its direct socket). */
export const hasRelayPhone = (records: readonly DeviceRecord[]): boolean => records.some(relayPhone);

/** `socket` with every frame's bytes counted once (both ways), however many listeners it gets. */
function counted(socket: SocketLike, add: (bytes: number) => void): SocketLike {
  const listeners: Array<(data: Uint8Array, isText: boolean) => void> = [];
  return {
    send: (data) => { add(typeof data === 'string' ? Buffer.byteLength(data) : data.length); socket.send(data); },
    close: (code, reason) => socket.close(code, reason),
    onMessage: (listener) => {
      if (!listeners.length) socket.onMessage((data, isText) => { add(data.length); for (const each of [...listeners]) each(data, isText); });
      listeners.push(listener);
    },
    onClose: (listener) => socket.onClose(listener),
  };
}

export class PhoneBridge {
  private readonly deps: PhoneBridgeDeps;
  private readonly channels = new Set<SecureChannel>();
  private readonly changes = new Set<() => void>();
  private readonly traffic: PhoneTraffic;

  constructor(deps: PhoneBridgeDeps) {
    this.deps = deps;
    // a phone over its daily share of the tunnel budget (or a new day after one was): the state goes out again (relay.updated → STATUS.md)
    this.traffic = new PhoneTraffic(deps.log, deps.now, () => this.changed());
  }

  /** A tunnel a pinned phone opened: the handshake with exactly its key, then its frames. */
  async accept(tunnel: SocketLike, record: DeviceRecord): Promise<void> {
    const expected = fromB64url(record.publicKey!);
    await this.serve(tunnel, 'relay', (pub) => (Buffer.compare(pub, expected) === 0 && (this.deps.links.may?.(record.id) !== false || this.deps.left?.(record.publicKey!) !== undefined) ? record.id : undefined));
  }

  /**
   * F29: a phone's own socket to the peer listener – a channel only for the key of an accepted phone (P5: or one its row admits); its device id.
   * `only` (a door, http/door.ts) refuses every other key in the handshake itself: afterwards the channel would serve already.
   */
  async acceptDirect(socket: SocketLike, only?: (key: string) => boolean): Promise<string> {
    return (await this.serve(socket, 'direct', (pub, id, rows) => (only && !only(keyOf(pub)) ? undefined : this.acceptedOrRow(pub, id, rows)), only)).peerId;
  }

  /** P5: a tunnel of a phone unknown here – its row signed by a device of my list admits it, then the same channel. */
  async acceptUnknown(tunnel: SocketLike): Promise<void> {
    await this.serve(tunnel, 'relay', (pub, id, rows) => this.acceptedOrRow(pub, id, rows));
  }

  private async acceptedOrRow(pub: Uint8Array, id: string, rows: unknown[]): Promise<string | undefined> {
    return this.accepted(pub) ?? this.named(pub) ?? (rows.length && await this.deps.admit?.(rows, Buffer.from(pub).toString('base64url'), id) ? this.accepted(pub) : undefined) ?? this.gone(pub, id);
  }

  /** Bytes per phone and path today, the way each phone's channel runs now, and whether it is over its tunnel share. */
  counts(): PhoneCount[] { return this.traffic.list(); }

  /** Called when a phone channel opens or closes. */
  onChange(listener: () => void): () => void {
    this.changes.add(listener);
    return () => { this.changes.delete(listener); };
  }

  /** Channels of phones no longer accepted (removed, revoked, their person revoked) end – after the drain, so their sockets heard why. */
  prune(): void {
    if (!this.deps.phone) return;
    for (const channel of [...this.channels]) if (this.accepted(channel.peerPub) !== channel.peerId) channel.close();
  }

  /** These phones' live channels hear {t:'left', left}, then end: at the phone's {t:'leftHeard'}, or after HEARD_MS. The phones that answered. */
  async tellLeft(deviceIds: readonly string[], leave: Leave): Promise<string[]> {
    const heard = new Set<string>();
    await Promise.all([...this.channels].filter((channel) => deviceIds.includes(channel.peerId) && !channel.closed).map((channel) => new Promise<void>((resolve) => {
      const end = () => { clearTimeout(timer); channel.close(); resolve(); };
      const timer = setTimeout(end, HEARD_MS);
      channel.onMessage((value) => { if ((value as { t?: unknown } | null)?.t === LEFT_HEARD) { heard.add(channel.peerId); end(); } });
      channel.onClose(end);
      void channel.send({ t: 'left', left: leave }).catch(end);
    })));
    return [...heard];
  }

  /** The bridge stops: every phone channel ends, and the day's traffic line is written. */
  closeAll(): void {
    for (const channel of [...this.channels]) channel.close();
    this.traffic.flush();
  }

  /**
   * The device id of an accepted phone with this key – one whose row gives it a scope here (one company 02.12.2026: a phone
   * of a revoked person is refused in its handshake, not closed after it).
   */
  private accepted(pub: Uint8Array): string | undefined {
    const record = this.deps.phone?.(fingerprintOf(pub));
    return relayPhone(record) && Buffer.compare(fromB64url(record.publicKey!), pub) === 0 && this.deps.links.may?.(record.id) !== false ? record.id : undefined;
  }

  /** The device id of a phone row with this key that a leave kept here names (it links only to hear {t:'left'}). */
  private named(pub: Uint8Array): string | undefined {
    const record = this.deps.phone?.(fingerprintOf(pub));
    if (!record || record.kind !== 'phone' || record.self || !record.publicKey || Buffer.compare(fromB64url(record.publicKey), pub) !== 0) return undefined;
    return this.deps.left?.(record.publicKey) ? record.id : undefined;
  }

  /** The device id of a phone the company let go (it links only to hear {t:'removed', gone:true}). */
  private gone(pub: Uint8Array, id: string): string | undefined { return this.deps.removed?.(keyOf(pub), id) ? id : undefined; }

  private async serve(socket: SocketLike, path: PhonePath, trust: Trust, only?: (key: string) => boolean): Promise<SecureChannel> {
    let done: (() => void) | undefined;
    const known: Trust = async (pub, id, rows) => {
      const deviceId = await trust(pub, id, rows);
      if (deviceId !== undefined) done ??= this.deps.links.expect?.(deviceId);
      return deviceId;
    };
    try { return await this.proven(socket, path, known, trust, only); } finally { done?.(); }
  }

  private async proven(socket: SocketLike, path: PhonePath, known: Trust, trust: Trust, only?: (key: string) => boolean): Promise<SecureChannel> {
    const meter = { id: '', early: 0 };
    const measured = counted(socket, (bytes) => { if (meter.id) this.traffic.add(meter.id, path, bytes); else meter.early += bytes; });
    let cut = false; // the wire ended by itself; heard before the channel does, whose own close says 1000 too
    socket.onClose(() => { cut = true; });
    const channel = await acceptSecure(measured, this.deps.identity, known);
    // trust ran at the hello; a phone removed while its auth was on the way is refused now – prune() sees open channels only –,
    // and so is one whose door closed meanwhile
    if (only?.(keyOf(channel.peerPub)) === false || (this.deps.phone ? this.accepted(channel.peerPub) ?? this.named(channel.peerPub) ?? this.gone(channel.peerPub, channel.peerId) : await trust(channel.peerPub, channel.peerId, [])) !== channel.peerId) {
      measured.close(REFUSED_CLOSE, 'unknown device');
      throw new Error('The phone was removed, or its door closed, during the handshake');
    }
    (socket as { trusted?: () => void }).trusted?.();
    if (channel.peerVersion.p < FRAMES_PROTOCOL) { // a phone app older than this PC links with: it hears why, then updates
      this.deps.log.info('phone app too old for this PC: it has to update', { deviceId: channel.peerId, protocol: channel.peerVersion.p, ...(channel.peerVersion.app ? { app: channel.peerVersion.app } : {}) });
      const app = this.deps.version?.();
      if (!channel.closed) await channel.send({ t: 'floor', need: FRAMES_PROTOCOL, ...(app ? { app } : {}) }).catch(() => undefined); // sent before the close
      channel.close();
      throw new Error('The phone app is older than this PC links with');
    }
    const left = this.deps.left?.(Buffer.from(channel.peerPub).toString('base64url'));
    if (left) { // its person left: it hears it, with the leave itself for a phone that does not know this PC, then is refused
      this.deps.log.info('a phone whose person left the company linked: it hears it', { deviceId: channel.peerId });
      if (!channel.closed) await channel.send({ t: 'left', left }).catch(() => undefined);
      measured.close(REFUSED_CLOSE, 'left');
      throw new Error('The phone\'s person left the company');
    }
    if (this.gone(channel.peerPub, channel.peerId)) { // it was off when the company let it go: it hears it now, then is refused
      this.deps.log.info('a phone the company removed linked: it hears it', { deviceId: channel.peerId });
      if (!channel.closed) await channel.send({ t: 'removed', gone: true }).catch(() => undefined);
      measured.close(REFUSED_CLOSE, 'removed');
      throw new Error('The phone was removed from the company');
    }
    meter.id = channel.peerId;
    this.traffic.add(channel.peerId, path, meter.early);
    channel.onFrame = (message, bytes, way) => this.traffic.frame(channel.peerId, message, bytes, way);
    const closed = this.traffic.opened(channel.peerId, path);
    const started = (this.deps.now ?? Date.now)();
    const end = (code?: number, why?: CloseWhy) => {
      this.channels.delete(channel);
      closed();
      // F25 p13 (29.11.2026): how long each phone channel lived – a storm shows as many short ones on one path. 25.12.2026: and
      // how it ended, as the mesh logs its links: the close code (4008: cut for silence, SILENT_CLOSE; a tunnel has none), a
      // socket error's cause, `here` when this PC closed it. Never the text a close frame may carry: the other side writes it.
      this.deps.log.info('phone channel ended', { deviceId: channel.peerId, path, ms: (this.deps.now ?? Date.now)() - started, code, ...(cut ? {} : { here: true }), ...why });
      this.changed();
    };
    this.channels.add(channel);
    channel.onClose(end); // one that ended before it was here hears it a microtask later (shared/link/channel.ts)
    if (!channel.closed) {
      this.enrolOn(channel);
      this.companiesOn(channel);
      channel.onMessage((value) => {
        const said = value as { t?: unknown; mark?: unknown } | null;
        if (said?.t === 'mark' && isMark(said.mark)) this.deps.mark?.(channel.peerId, said.mark);
      });
      this.deps.links.add(channel, channel.peerId, path);
    }
    this.changed();
    return channel;
  }

  /** P5: {t:'enrol'} – a phone of this release asks for its company certificate and rows (the one-time switch). */
  private enrolOn(channel: SecureChannel): void {
    const enrol = this.deps.enrol;
    channel.onMessage((value) => {
      if ((value as { t?: unknown } | null)?.t !== 'enrol') return;
      const send = (message: unknown) => { if (!channel.closed) void channel.send(message); };
      void (enrol?.(channel.peerId) ?? Promise.reject(new Error('not here'))).then(
        (grant) => send({ t: 'enrolled', ...(grant as object) }),
        (error: unknown) => send({ t: 'enrolled', error: String((error as Error)?.message ?? error).slice(0, 200) }),
      );
    });
  }

  /** The parcels are files: one that cannot be read or written now is told again at the next question. */
  private parcels<T>(work: () => T): T | undefined {
    try { return work(); } catch (error) { this.deps.log.warn('leaves carried to a phone could not be read or written', { error: String((error as Error)?.message ?? error) }); return undefined; }
  }

  /** {t:'companies'}: a linked phone asks what its person has on their other devices, and hears which companies carried here
   *  they left; {t:'add'}: they tapped one of them. One question of a kind at a time. */
  private companiesOn(channel: SecureChannel): void {
    const busy = new Set<string>();
    const key = Buffer.from(channel.peerPub).toString('base64url');
    const send = (message: object) => { if (!channel.closed) void channel.send(message); };
    const failed = (what: string, error: unknown) => this.deps.log.warn(what, { deviceId: channel.peerId, error: String((error as Error)?.message ?? error) });
    channel.onMessage((value) => {
      const asked = value as { t?: unknown; id?: unknown; offers?: { mark?: unknown } | null; company?: unknown; user?: unknown; at?: unknown; by?: unknown } | null;
      if (asked?.t === 'carriedHeard') { this.parcels(() => this.deps.carriedHeard?.(key, asked)); return; }
      if (asked?.t === 'create') { send({ t: 'created', id: asked.id, ...(this.deps.create?.(channel.peerId, asked) ?? { no: 'refused' }) }); return; }
      if (asked?.t !== 'companies' && asked?.t !== 'add') return;
      if (busy.has(asked.t)) { if (asked.t === 'add') this.deps.log.info('a phone tapped a company while another one is added', { deviceId: channel.peerId }); return; }
      const { t } = asked;
      busy.add(t);
      const answer = async () => {
        if (t === 'add') return { t: 'added', company: asked.company, ...(await this.deps.add?.(channel.peerId, asked)) };
        const wanted = asked.offers;
        const offers = wanted && await this.deps.offers?.(channel.peerId, wanted.mark).catch((error: unknown) => { failed('could not look up the companies a phone can add', error); return undefined; });
        return { t: 'companies', companies: [], ...(offers ? { offers } : {}) };
      };
      void answer().catch((error: unknown) => { failed('a company was not added to a phone', error); return { t: 'added', company: asked.company, error: 'This company could not be added now. Try again in a moment.' }; })
        .then((message) => {
          busy.delete(t);
          const left = t === 'companies' ? this.parcels(() => this.deps.carried?.(key)) : undefined;
          send(left?.length ? { ...message, left } : message);
        });
    });
  }

  private changed(): void {
    for (const listener of [...this.changes]) {
      try { listener(); } catch (error) { this.deps.log.warn('phone change hook failed', { error: String((error as Error)?.message ?? error) }); }
    }
  }
}
