// A phone app (apps/android, the iPhone web app) reaches this PC the way a linked PC does: through the meeting server, by
// its key, with no VPN and no address of its own. It pairs with the one pairing flow (runtime/remote, a Company ID or My
// ID, the same code on both screens, Accept on a device of the company). From then on every PC of the company pins its
// key at the server, the phone opens a tunnel to one that is online and the usual pinned-key handshake runs over it.
// identity-sync P8 (30.11.2026): the channel then carries the one frame set of every link (shared/link/frames.ts) – the
// phone's calls, their answers, the live frames of the topics it holds, this PC's calls to it (phone use, the sync) and
// the beat – through the phones island (devices/phones: one RPC connection per phone with the scope its row gives, no
// token). No HTTP over streams any more, no stream windows, no second socket for phone use.
// F29 stage 1: the Android app reaches this PC directly whenever one of its addresses answers – its own socket to the
// peer listener's /peer/phone (http/peer.ts) – with the same handshake and frames; the tunnel stays the fallback. Only
// the key of an accepted phone (relayPhone, P5: or one its signed row admits) whose row gives it a scope here (phones
// `may` – 02.12.2026: a phone of a revoked person too) gets a channel; any other key is refused in the handshake (4003),
// never closed after it. A removed phone's channels end after the drain (prune); the key is checked again
// when the auth arrives, so a phone removed between its hello and its auth gets no channel. A phone app below
// FRAMES_PROTOCOL hears why first ({t:'floor', need, app} – an app from 0.3.29 on says "This app is older than <PC> –
// update it"); one that spoke streams (Android 0.3.27 and older) keeps its channel for the update hint only
// (legacy-phone.ts: its page reads "Update Autark on this phone (app too old for this PC)"), any newer one is ended.
// The bytes per phone and path are counted (phone-traffic.ts) for Settings › Devices, the daily log line and – a phone over
// its daily share of the meeting server's tunnel budget – one STATUS.md line.
// 02.12.2026 (identity-sync §6 answer 4): a phone has two ways only – direct or the tunnel; the WebRTC way on phones is
// gone (WebRTC stays PC ↔ PC, pc-rtc.ts). A phone app from before that may still say an rtc hello: nothing answers it, and
// its tunnel serves as before.
// identity-sync P5: {t:'enrol'} – a phone paired before asks for its company certificate and rows; the answer is
// {t:'enrolled', …} or {t:'enrolled', error}.
// Owns: accepting a phone's channel on a tunnel or direct socket and the enrol answer. Never: gives a phone the owner
// token, a PC's sync, or serves anything but frames (and, to an app from before them, the update hint of legacy-phone.ts).

import type { Logger } from '../../contracts.ts';
import { REFUSED_CLOSE, acceptSecure, type SecureChannel, type SocketLike } from '../channel.ts';
import { FRAMES_PROTOCOL, type Signer } from '../../../shared/link/index.ts';
import { fingerprintOf, fromB64url } from '../keys.ts';
import type { DeviceRecord } from '../repo.ts';
import type { PhoneLinks } from '../phones/link.ts';
import { PhoneTraffic, type PhoneCount, type PhonePath } from './phone-traffic.ts';
import { serveLegacyPhone } from './legacy-phone.ts';

/** Link protocols below this spoke byte streams (Android 0.3.27 and older): their channel gets the update hint only. */
const STREAMS_BELOW = 3;

export interface PhoneBridgeDeps {
  identity: Signer;
  log: Logger;
  /** The phones' links (devices/phones): where an accepted channel serves, and whether a phone's row gives it a scope (`may`). */
  links: Pick<PhoneLinks, 'add'> & Partial<Pick<PhoneLinks, 'may'>>;
  /** The device record behind a key's fingerprint: a direct socket names its phone only in the handshake. */
  phone?(fingerprint: string): DeviceRecord | undefined;
  now?: () => number;
  /** identity-sync P5: a phone unknown here that shows its row signed by a device of my list (runtime/company/trust.ts). */
  admit?(rows: unknown[], key: string, claimedId: string): Promise<boolean>;
  /** P5: a phone of the company app asks for its certificate and rows over its channel ({t:'enrol'}, enrol.ts). */
  enrol?(deviceId: string): Promise<unknown>;
  /** This PC's Autark version, named to a phone app below the floor. */
  version?(): string | undefined;
}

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
  /** Channels of phone apps from before the frames, open for the update hint only (legacy-phone.ts). */
  private readonly legacy = new Set<SecureChannel>();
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
    await this.serve(tunnel, 'relay', (pub) => (Buffer.compare(pub, expected) === 0 && this.deps.links.may?.(record.id) !== false ? record.id : undefined));
  }

  /** F29: a phone's own socket to the peer listener – a channel only for the key of an accepted phone (P5: or one its row admits); its device id. */
  async acceptDirect(socket: SocketLike): Promise<string> {
    return (await this.serve(socket, 'direct', (pub, id, rows) => this.acceptedOrRow(pub, id, rows))).peerId;
  }

  /** P5: a tunnel of a phone unknown here – its row signed by a device of my list admits it, then the same channel. */
  async acceptUnknown(tunnel: SocketLike): Promise<void> {
    await this.serve(tunnel, 'relay', (pub, id, rows) => this.acceptedOrRow(pub, id, rows));
  }

  private async acceptedOrRow(pub: Uint8Array, id: string, rows: unknown[]): Promise<string | undefined> {
    return this.accepted(pub) ?? (rows.length && await this.deps.admit?.(rows, Buffer.from(pub).toString('base64url'), id) ? this.accepted(pub) : undefined);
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
    for (const channel of [...this.channels, ...this.legacy]) if (this.accepted(channel.peerPub) !== channel.peerId) channel.close();
  }

  /** The bridge stops: every phone channel ends, and the day's traffic line is written. */
  closeAll(): void {
    for (const channel of [...this.channels, ...this.legacy]) channel.close();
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

  private async serve(socket: SocketLike, path: PhonePath, trust: (pub: Uint8Array, id: string, rows: unknown[]) => string | undefined | Promise<string | undefined>): Promise<SecureChannel> {
    const meter = { id: '', early: 0 };
    const measured = counted(socket, (bytes) => { if (meter.id) this.traffic.add(meter.id, path, bytes); else meter.early += bytes; });
    const channel = await acceptSecure(measured, this.deps.identity, trust);
    // trust ran at the hello; a phone removed while its auth was on the way is refused now – prune() sees open channels only
    if ((this.deps.phone ? this.accepted(channel.peerPub) : await trust(channel.peerPub, channel.peerId, [])) !== channel.peerId) {
      measured.close(REFUSED_CLOSE, 'unknown device');
      throw new Error('The phone was removed during the handshake');
    }
    if (channel.peerVersion.p < FRAMES_PROTOCOL) { // a phone app older than this PC links with: it hears why, then updates
      this.deps.log.info('phone app too old for this PC: it has to update', { deviceId: channel.peerId, protocol: channel.peerVersion.p, ...(channel.peerVersion.app ? { app: channel.peerVersion.app } : {}) });
      const app = this.deps.version?.();
      if (!channel.closed) void channel.send({ t: 'floor', need: FRAMES_PROTOCOL, ...(app ? { app } : {}) }); // sent before the close
      if (channel.peerVersion.p >= STREAMS_BELOW || channel.closed) {
        channel.close();
        throw new Error('The phone app is older than this PC links with');
      }
      this.legacy.add(channel); // no links, no traffic count, nothing of the runtime: the hint only
      channel.onClose(() => { this.legacy.delete(channel); });
      serveLegacyPhone(channel, app ? { app } : {});
      return channel;
    }
    meter.id = channel.peerId;
    this.traffic.add(channel.peerId, path, meter.early);
    const closed = this.traffic.opened(channel.peerId, path);
    const started = (this.deps.now ?? Date.now)();
    const end = () => {
      this.channels.delete(channel);
      closed();
      // F25 p13 (29.11.2026): how long each phone channel lived – a storm shows as many short ones on one path
      this.deps.log.info('phone channel ended', { deviceId: channel.peerId, path, ms: (this.deps.now ?? Date.now)() - started });
      this.changed();
    };
    this.channels.add(channel);
    channel.onClose(end); // one that ended before it was here hears it a microtask later (shared/link/channel.ts)
    if (!channel.closed) {
      this.enrolOn(channel);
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

  private changed(): void {
    for (const listener of [...this.changes]) {
      try { listener(); } catch (error) { this.deps.log.warn('phone change hook failed', { error: String((error as Error)?.message ?? error) }); }
    }
  }
}
