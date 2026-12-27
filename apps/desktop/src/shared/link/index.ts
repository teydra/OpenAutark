// The door of the link core (identity-sync P3, 30.11.2026): one TypeScript implementation of the link wire on WebCrypto
// for the runtime (Node 22+, Electron's utility process, the wake helper) – the peer
// handshake and the encrypted channel over any Wire (dial/answer), the relay seal and its texts, the relay tunnel, the
// connect request's SAS math, the two digits a person's new device proves (My ID) and the first keys of its talk, and the few key helpers the page needs for its own device key. Android (relay/Crypto,
// PeerChannel, Tunnel, RemotePair, DigitProof) and the iOS app port the same bytes; test/link-vectors (link-v1.json, proof-v1.json) holds them, and
// the desktop, Android and Swift tests check against it.
// Owns: what the rest of the app may use of the link core. Never: sockets, storage, timers or trust decisions.

export { SecureChannel, REFUSED_CLOSE, type Wire, type CloseWhy } from './channel.ts';
export { dial, answer } from './dial.ts';
export { RefusedError } from './refusal.ts';
export type { PeerVersion, Signer } from './handshake.ts';
export { CounterCipher, PAIR_INFO, TUNNEL_INFO, helloText, boxText, tunnelText, newBox, boxSigned, toBox, fromSender, sealJson, openJson, TakenKeys, type Box, type Cipher } from './seal.ts';
export { answerTalk, openTalk } from './talk-seal.ts';
export { Tunnel, HEADER, CHUNK, MAX_TEXT } from './tunnel.ts';
export * as sas from './sas.ts';
export { DigitRequest, NoMatch, SCAN_BYTES, hearAsk, newDigits, type Asked, type HeardAsk, type ProofAnswer, type ProofAsk, type ProofEnd, type Proven } from './digit-proof.ts';
export { BEAT, FRAMES_PROTOCOL, isBeat, isCall, isCancel, isLive, isReply } from './frames.ts';
export { newDeviceKey, sign, fingerprint, type DeviceKey, type Key } from './crypto.ts';
