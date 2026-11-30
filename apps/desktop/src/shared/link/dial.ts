// Running the handshake over a Wire (identity-sync P3, 30.11.2026: one implementation for the runtime and the iPhone web
// app): dial() is the side that opens the link and checks the other device's key (`expect`: a pinned fingerprint, the
// paired PC's key); answer() is the side that is dialed and maps the other device's key to a known device (`trust`).
// Text frames carry the handshake (≤ 4 KiB each); binary frames the other side sends right behind its auth – common
// through a relay – wait for the channel instead of being lost. The caller gives the time limit as an AbortSignal (shared
// code starts no timer).
// Owns: the order of the handshake messages on a wire, the refusals and their close codes. Never: who is trusted (the
// caller's `expect`/`trust`) or what runs on the channel.

import { fromUtf8, same } from '../bytes.ts';
import { FRESH, type Fresh } from './crypto.ts';
import { REFUSED_CLOSE, SELF_CLOSE, SecureChannel, type Wire } from './channel.ts';
import { clientFinish, clientHello, serverWelcome, type AuthMessage, type HelloMessage, type Signer, type WelcomeMessage } from './handshake.ts';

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
}

export interface AnswerOptions {
  /**
   * The known device id for the other side's key (and the id it claims), else undefined: refused. P5: `rows` – the signed
   * list rows the hello carried, for a device not in the list yet (runtime/company/trust.ts); the answer may wait for that check.
   */
  trust(peerPub: Uint8Array, claimedId: string, rows: unknown[]): string | undefined | Promise<string | undefined>;
  signal?: Deadline;
  fresh?: Fresh;
}

/** The next handshake text of `wire` as JSON (a binary frame, more than 4 KiB, bad JSON, a close or the signal fail it). */
function nextText(wire: Wire, signal: Deadline | undefined): Promise<unknown> {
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
      try { finish(undefined, JSON.parse(fromUtf8(data))); } catch { finish(new Error('Handshake: invalid JSON')); }
    });
    wire.onClose(() => finish(new Error('Handshake: the other side closed the connection')));
  });
}

/** The dialing side: proves this device and checks the other is the one expected; resolves with the open channel. */
export async function dial(wire: Wire, self: Signer, options: DialOptions): Promise<SecureChannel> {
  const reply = nextText(wire, options.signal);
  reply.catch(() => undefined); // awaited below; a close while the hello is made is not unhandled meanwhile
  const hello = await clientHello(self, options.fresh ?? FRESH);
  wire.send(JSON.stringify(hello.message));
  let done: Awaited<ReturnType<typeof clientFinish>>;
  try {
    done = await clientFinish(self, hello.state, (await reply) as WelcomeMessage);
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
  return channel;
}

/** The dialed side: answers a hello from a trusted device; resolves with the open channel. */
export async function answer(wire: Wire, self: Signer, options: AnswerOptions): Promise<SecureChannel> {
  const hello = (await nextText(wire, options.signal)) as HelloMessage;
  const server = await serverWelcome(self, hello, options.fresh ?? FRESH);
  if (same(server.peerPub, self.publicKey)) {
    wire.close(SELF_CLOSE, 'self'); // B-087: my own dial came back (an address of another device that leads here)
    throw new Error('A dial of this device reached this device itself');
  }
  // The auth and early frames may come while a row is checked (P5): listen before the trust decision.
  const auth = nextText(wire, options.signal);
  auth.catch(() => undefined);
  const early: Uint8Array[] = [];
  let ready = false;
  wire.onMessage((data, isText) => { if (!isText && !ready) early.push(data); });
  const deviceId = await options.trust(server.peerPub, server.peerId, server.rows);
  if (!deviceId) {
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
  return channel;
}
