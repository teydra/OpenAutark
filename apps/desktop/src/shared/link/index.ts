// The door of the link core (identity-sync P3, 30.11.2026): one TypeScript implementation of the link wire on WebCrypto
// for the runtime (Node 22+, Electron's utility process, the wake helper) and the iPhone web app (Safari 17+) – the peer
// handshake and the encrypted channel over any Wire (dial/answer), the relay seal and its texts, the relay tunnel, the
// connect request's SAS math, and the few key helpers the page needs for its own device key. Android (relay/Crypto,
// PeerChannel, Tunnel, RemotePair) and the iOS app port the same bytes; test/link-vectors/link-v1.json holds them, and
// the desktop, Android and Swift tests check against it.
// Owns: what the rest of the app may use of the link core. Never: sockets, storage, timers or trust decisions.

import { sign as signWith, type DeviceKey } from './crypto.ts';
import type { Signer } from './handshake.ts';

export { SecureChannel, REFUSED_CLOSE, SELF_CLOSE, MAX_FRAME, type Wire, type CloseWhy } from './channel.ts';
export { dial, answer, type DialOptions, type AnswerOptions } from './dial.ts';
export { LINK_PROTOCOL, PEER_PROTOCOL, peerVersionOf, type PeerVersion, type Signer, type SessionKeys } from './handshake.ts';
export { PAIR_INFO, TUNNEL_INFO, helloText, boxText, tunnelText, newBox, boxSigned, toBox, fromSender, sealJson, openJson, type Box, type CounterCipher } from './seal.ts';
export { Tunnel, HEADER, CHUNK, MAX_TEXT, type TunnelLink } from './tunnel.ts';
export * as sas from './sas.ts';
export { BEAT, FRAMES_PROTOCOL, isBeat, isCall, isCancel, isLive, isReply, type AnswerFrame, type BeatFrame, type CallFrame, type CancelFrame, type ErrorFrame, type Frame, type LiveFrame } from './frames.ts';
export { newDeviceKey, sign, verify, fingerprint, type DeviceKey, type Key } from './crypto.ts';

/** The handshake's signer for a WebCrypto device key (the page's own key). */
export const signerOf = (key: DeviceKey, deviceId: string): Signer => ({ deviceId, publicKey: key.pub, sign: (data) => signWith(key.privateKey, data) });
