// Sicher-Runde 19.11.2026 (owner: "vom Handy … auch erwachen lassen. Auch wenn die App komplett zu ist"): the words of a
// wake, the same for every waker – a linked PC (runtime/devices/wake-sign.ts signWake), and the Android app (apps/android relay/Wake.java, which spells the same text) – and for the
// wake helper that checks it (runtime/devices/sleeper.ts → wake-sign.ts checkWake). The waker signs this text with its
// own device key; the helper takes it only from a key in its pins (my own linked PCs and phones).
// 12.1.3 (24.12.2026): a wake a PC sends by itself (runtime/devices/rest-wake.ts: it has something for a company that may rest) is marked
// `auto`, and the mark stands in the signed text. The helper starts the app for it only while the company rests; else it answers
// WAKE_CLOSED. The Start button's wake carries no mark (its text is the one of before) and always starts.
// Owns: the signed text, the body's shape and that answer's code. Never: keys, signing or checking.

/** The sealed body of one wake through the meeting server ('pair' to the helper's key); `auto`: sent by a PC by itself, nobody pressed Start. */
export interface WakeBody { op: 'wake'; at: number; nonce: string; sig: string; auto?: true }

/** The error code of a helper whose company does not rest: a wake marked `auto` starts nothing there. */
export const WAKE_CLOSED = 'closed';

/** What a waker signs: the helper's fingerprint and box key of this session, the time, a nonce and the mark (`auto`), if it has one. */
export const wakeText = (wakeFp: string, box: string, at: number, nonce: string, auto = false): string => `wf-wake-v1|${wakeFp}|${box}|${at}|${nonce}${auto ? '|auto' : ''}`;
