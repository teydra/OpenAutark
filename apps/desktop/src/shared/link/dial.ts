// Running the handshake over a Wire (identity-sync P3, 30.11.2026: one implementation for the runtime): dial() is the side that opens the link and checks the other device's key (`expect`: a pinned fingerprint, the
// paired PC's key); answer() is the side that is dialed and maps the other device's key to a known device (`trust`).
// Text frames carry the handshake (≤ 4 KiB each); binary frames the other side sends right behind its auth – common
// through a relay – wait for the channel instead of being lost. The caller gives the time limit as an AbortSignal (shared
// code starts no timer). Fest 02.12.2026 (main a9996d85): the dialing side may send its hello again, identical, until the
// welcome comes (`again`: the caller's pace – Chromium can drop what the side that did not create a WebRTC data channel
// sends right at open); the answering side passes over a text identical to the hello while it waits for the auth.
// 23.12.2026: a refused device may be told why in the welcome's place (`refusal`, refusal.ts); dial() then fails with RefusedError.
// Owns: the order of the handshake messages on a wire, the refusals and their close codes. Never: who is trusted (the
// caller's `expect`/`trust`) or what runs on the channel.

import { fromUtf8, same } from '../bytes.ts';
import { FRESH, type Fresh } from './crypto.ts';
import { REFUSED_CLOSE, SELF_CLOSE, SecureChannel, type Wire } from './channel.ts';
import { clientFinish, clientHello, serverWelcome, type AuthMessage, type HelloMessage, type PeerVersion, type Signer, type WelcomeMessage } from './handshake.ts';
import { RefusedError, refusalOf, refusalText } from './refusal.ts';

/** The part of an AbortSignal used here (shared code has no DOM typings; an AbortSignal fits). */
export interface Deadline {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}

export interface DialOptions {
  /** True when `peerPub` (the other device's raw Ed25519 key) is the one this side wants. */
  expect(peerPub: Uint8Array): boolean | Promise<boolean>;
  /** Ends the wait for the other side (a timeout). */
  signal?: Deadline;
  fresh?: Fresh;
  /** Sends the identical hello again at the caller's pace until the welcome comes; returns the stop (shared code starts no timer). */
  again?(send: () => void): () => void;
}

export interface AnswerOptions {
  /**
   * The known device id for the other side's key (and the id it claims), else undefined: refused. P5: `rows` – the signed
   * list rows the hello carried, for a device not in the list yet (runtime/company/trust.ts); the answer may wait for that check.
   */
  trust(peerPub: Uint8Array, claimedId: string, rows: unknown[], removed: unknown[]): string | undefined | Promise<string | undefined>;
  /** What a refused device is told before the close (refusal.ts); its key is only claimed at that point. Absent or undefined: nothing. */
  refusal?(peerPub: Uint8Array, peer: PeerVersion): object | undefined;
  signal?: Deadline;
  fresh?: Fresh;
}

/**
 * The next handshake text of `wire` as JSON (a binary frame, more than 4 KiB, bad JSON, a close or the signal fail it); a
 * text exactly `skip` (the hello once more) is passed over, `raw` hears the text taken.
 */
function nextText(wire: Wire, signal: Deadline | undefined, skip?: string, raw?: (text: string) => void): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error?: Error, value?: unknown) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', aborted);
      if (error) reject(error); else resolve(value);
    };
    const aborted = () => finish(new Error('Handshake timed out'));
    if (signal?.aborted) { aborted(); return; }
    signal?.addEventListener('abort', aborted, { once: true });
    wire.onMessage((data, isText) => {
      if (done) return;
      if (!isText || data.length > 4096) return finish(new Error('Handshake: unexpected frame'));
      const text = fromUtf8(data);
      if (skip !== undefined && text === skip) return;
      raw?.(text);
      try { finish(undefined, JSON.parse(text)); } catch { finish(new Error('Handshake: invalid JSON')); }
    });
    wire.onClose(() => finish(new Error('Handshake: the other side closed the connection')));
  });
}

/**
 * A wire tells each close once, to those listening then: a channel made over a wire that closed during the handshake would
 * never hear it and stay "open" for good – a PC stalled past the other's time limit reads the welcome and the close
 * together (10.12.2026: 6 minutes of a link only one PC had, no retry). Watched from the start; asked once the channel exists.
 */
function closedMeanwhile(wire: Wire): (channel: SecureChannel) => SecureChannel {
  let gone = false;
  wire.onClose(() => { gone = true; });
  return (channel) => {
    if (!gone) return channel;
    channel.close();
    throw new Error('Handshake: the other side closed the connection');
  };
}

/** The dialing side: proves this device and checks the other is the one expected; resolves with the open channel. */
export async function dial(wire: Wire, self: Signer, options: DialOptions): Promise<SecureChannel> {
  const stillOpen = closedMeanwhile(wire);
  const reply = nextText(wire, options.signal);
  reply.catch(() => undefined); // awaited below; a close while the hello is made is not unhandled meanwhile
  const hello = await clientHello(self, options.fresh ?? FRESH);
  const text = JSON.stringify(hello.message);
  wire.send(text);
  const stop = options.again?.(() => { try { wire.send(text); } catch { /* the wire went: its close ends the wait */ } });
  let done: Awaited<ReturnType<typeof clientFinish>>;
  try {
    const welcome = await reply.finally(() => stop?.());
    const refused = refusalOf(welcome);
    if (refused) throw new RefusedError(refused);
    done = await clientFinish(self, hello.state, welcome as WelcomeMessage);
  } catch (error) {
    wire.close(); // no answer, a bad welcome or signature: not a refusal of the other side
    throw error;
  }
  if (!(await options.expect(done.peerPub))) {
    wire.close(REFUSED_CLOSE, 'unexpected peer');
    throw new Error('This is not the paired device.');
  }
  const channel = new SecureChannel(wire, done.keys, { id: done.peerId, pub: done.peerPub, version: done.peer }); // before auth: no frame is missed
  wire.send(JSON.stringify(done.message));
  return stillOpen(channel);
}

/** The dialed side: answers a hello from a trusted device; resolves with the open channel. */
export async function answer(wire: Wire, self: Signer, options: AnswerOptions): Promise<SecureChannel> {
  const stillOpen = closedMeanwhile(wire);
  let helloText: string | undefined;
  const hello = (await nextText(wire, options.signal, undefined, (text) => { helloText = text; })) as HelloMessage;
  const server = await serverWelcome(self, hello, options.fresh ?? FRESH);
  if (same(server.peerPub, self.publicKey)) {
    wire.close(SELF_CLOSE, 'self'); // B-087: my own dial came back (an address of another device that leads here)
    throw new Error('A dial of this device reached this device itself');
  }
  // The auth and early frames may come while a row is checked (P5): listen before the trust decision. A copy of the
  // hello (the dialing side's `again`) that crossed the welcome is passed over; anything else is still the auth.
  const auth = nextText(wire, options.signal, helloText);
  auth.catch(() => undefined);
  const early: Uint8Array[] = [];
  let ready = false;
  wire.onMessage((data, isText) => { if (!isText && !ready) early.push(data); });
  const deviceId = await options.trust(server.peerPub, server.peerId, server.rows, server.removed);
  if (!deviceId) {
    const said = options.refusal?.(server.peerPub, server.peer);
    const text = said && refusalText(said);
    // The other side closes once it has read it (or the time is up): a close right behind the text would overtake it where
    // the text is sealed first (tunnel.ts), and a device without a direct path would never hear the reason.
    if (text) try { wire.send(text); await auth.catch(() => undefined); } catch { /* the wire went */ }
    wire.close(REFUSED_CLOSE, 'unknown device');
    throw new Error('Unknown device');
  }
  wire.send(JSON.stringify(server.message));
  const keys = await server.verifyAuth((await auth) as AuthMessage);
  if (!keys) {
    wire.close(REFUSED_CLOSE, 'bad signature');
    throw new Error('The other device\'s signature is not valid');
  }
  const channel = new SecureChannel(wire, keys, { id: deviceId, pub: server.peerPub, version: server.peer });
  ready = true;
  channel.feed(early);
  return stillOpen(channel);
}
