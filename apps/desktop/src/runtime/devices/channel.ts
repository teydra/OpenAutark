// The runtime's side of a link (identity-sync P3, 30.11.2026: the handshake, the channel and the framing are the link
// core's, shared/link): the `ws` adapter (a test pair:
// test/unit/devices/socket-pair.ts), the runtime's close codes and why a socket ended, and the two calls the mesh, the
// phones and the WebRTC path use – connectSecure (dial a device by its pinned fingerprint) and acceptSecure (answer a
// trusted device), each with its time limit.
// B-080: a socket its keepalive cut after a minute without any frame (markSilent) reports SILENT_CLOSE instead of the
// plain 1006 of a network error.
// Fest 22.11.2026 (two PCs' links died ~19 s after a send, 1006 on both sides): a socket error hands its cause along with
// the 1006 (`CloseWhy`: the error's code and syscall, whether this side's address is still on this PC – never the address –, the
// socket's age, bytes waiting to go), so the mesh's close line tells a vanished address from a peer that stopped answering.
// Owns: the ws adapter, the close codes and the time limits. Never: decides which devices are trusted (callers pass
// `trust`), interprets payloads, or frames anything itself.

import type { WebSocket } from 'ws';
import { answer, dial, REFUSED_CLOSE, SecureChannel, type CloseWhy, type PeerVersion, type Signer, type Wire } from '../../shared/link/index.ts';
import { fingerprintOf } from './keys.ts';
import { localGone } from './net-change.ts';

export { REFUSED_CLOSE, SecureChannel, type CloseWhy };

/** What a link runs over in the runtime: a ws socket, a relay tunnel, a WebRTC data channel (the link core's Wire). */
export type SocketLike = Wire;

/** B-080: the code a socket reports when this PC's keepalive cut it for silence (never sent: the socket is cut, not closed). */
export const SILENT_CLOSE = 4008;
const HANDSHAKE_MS = 10_000;

/** Sockets a keepalive cut for silence (compose/peer-dial.ts, http/peer.ts). */
const silenced = new WeakSet<object>();
/** Marks `ws` as cut for silence: its close reports SILENT_CLOSE. */
export function markSilent(ws: object): void { silenced.add(ws); }

/** Adapts a `ws` WebSocket to SocketLike. */
export function wrapWs(ws: WebSocket): SocketLike {
  const opened = Date.now();
  return {
    send: (data) => ws.send(data),
    close: (code, reason) => ws.close(code, reason),
    onMessage: (listener) => ws.on('message', (data, isBinary) => listener(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer), !isBinary)),
    onClose: (listener) => { ws.on('close', (code: number) => listener(silenced.has(ws) ? SILENT_CLOSE : code)); ws.on('error', (error) => listener(1006, closeWhy(ws, error, opened))); },
  };
}

/** Dials side: proves our identity and checks the peer is the expected fingerprint. */
export function connectSecure(socket: SocketLike, self: Signer, expectFingerprint: string, timeoutMs = HANDSHAKE_MS): Promise<SecureChannel> {
  return dial(socket, self, { expect: (pub) => fingerprintOf(pub) === expectFingerprint, signal: AbortSignal.timeout(timeoutMs) });
}

/** Listening side. `trust` maps the peer's public key to a known device id (or rejects); `rows`: its hello's signed rows (P5); `removed`: the removals in it; `refusal`: what a rejected one is told. */
export function acceptSecure(socket: SocketLike, self: Signer, trust: (peerPub: Uint8Array, claimedId: string, rows: unknown[], removed: unknown[]) => string | undefined | Promise<string | undefined>, timeoutMs = HANDSHAKE_MS, refusal?: (peerPub: Uint8Array, peer: PeerVersion) => object | undefined): Promise<SecureChannel> {
  return answer(socket, self, { trust, ...(refusal ? { refusal } : {}), signal: AbortSignal.timeout(timeoutMs) });
}

/** A socket error's cause: its code and syscall, whether this PC still has the address the socket ran on, age, bytes waiting (no address is logged). */
export function closeWhy(ws: WebSocket, error: unknown, opened: number): CloseWhy {
  const err = error as { code?: unknown; syscall?: unknown; message?: unknown } | undefined;
  const gone = localGone(ws);
  return {
    error: typeof err?.code === 'string' ? err.code : String(err?.message ?? err).slice(0, 80),
    ...(typeof err?.syscall === 'string' ? { syscall: err.syscall } : {}),
    ...(gone !== undefined ? { localGone: gone } : {}),
    ageMs: Date.now() - opened,
    buffered: ws.bufferedAmount,
  };
}
