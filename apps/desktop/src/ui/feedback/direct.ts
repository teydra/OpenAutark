// The one command that sends a page's feedback (owner 18.11.2026: "das soll doch einfach direkt zu uns gehen"; owner
// 29.11.2026: "es gibt nicht den PC" – a company is a set of equal devices, so a device sends its own feedback and never
// through another one). A phone, a browser and the desktop window seal their report themselves and create ONE new row in
// the team's write-only mailbox (Firestore feedback/<id>; its rules: anyone may write one new row, nobody reads, changes or
// deletes one – apps/desktop/resources/feedback/firestore.rules). The row is the same letter the agent's tool writes
// (runtime/feedback/report.ts): shared/feedback/payload.ts builds the JSON, the envelope is the one of runtime/feedback/seal.ts
// ("WFB1" | ephemeral X25519 key | nonce | AES-256-GCM ciphertext + tag; HKDF-SHA256, salt = ephemeral ‖ recipient key,
// info "workforce-feedback v1"), here with Web Crypto, and the create request is the one of runtime/feedback/drop.ts
// (document id = the report's clientId, so a retry whose first answer got lost finds its own row: 409 = it arrived). The
// receiver (public key, project, web API key) is built into the page (scripts/build.mjs from resources/feedback/receiver.json).
// A report is its text (typed, or dictated – then its transcript, `dictated`) and its images: each one the screenshot or
// photo flattened with the person's black marks painted in (outbox.ts), never the unpainted original beside it.
// Text, view, place and the device's own diagnostics are redacted here (shared/secrets/redact-text.ts). The desktop window
// may add what only its own runtime knows (outbox.ts runtimeContext: the company's folder, the vault's values blacked out of the
// words) when that answers within a moment; without it the row goes at once. 03.12.2026: no log excerpt goes along, first send or
// retry – letterOf takes only `text` and `company` from that answer, whatever else it carries.
// Einfach-Runde 29.11.2026: feedback goes one way – each device writes its own row. The fallback through a PC (feedback.create
// / feedback.send) is gone: a report this page cannot send yet waits in the page's outbox (outbox.ts) and goes by itself.
// Owns: the payload, the seal and the create request of a page. Never: sends without a Send, sends anything but the sealed
// bytes, reaches a host other than the mailbox, or goes through another device.

import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { FEEDBACK_IMAGE_TYPES } from '../../shared/model/feedback-delivery.ts';
import type { FeedbackContext, FeedbackImageType } from '../../shared/model/feedback-delivery.ts';
import { letterJson, REPORT_TOO_LARGE } from '../../shared/feedback/payload.ts';
import { redactText } from '../../shared/secrets/redact-text.ts';
import type { OutboxEntry, ReportLine } from './outbox.ts';

declare const __FEEDBACK_RECEIVER__: { publicKey: string; project: string; apiKey: string } | null | undefined;
declare const __APP_VERSION__: string | undefined;

export interface Receiver { publicKey: string; project: string; apiKey: string; endpoint?: string }

declare const __AUTARK_IOS_STORE_BUNDLE__: boolean;

const INFO = new TextEncoder().encode('workforce-feedback v1');
const MAGIC = new TextEncoder().encode('WFB1');
const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LETTER_TTL_MS = 30 * 24 * 60 * 60 * 1000; // runtime/feedback/drop.ts
const TIMEOUT_MS = 20_000;

/** The receiver built into this page (none in a build without one). */
export function builtInReceiver(): Receiver | null {
  try { return typeof __FEEDBACK_RECEIVER__ === 'object' && __FEEDBACK_RECEIVER__ ? __FEEDBACK_RECEIVER__ : null; } catch { return null; }
}

/** Can this page send feedback at all: the team's receiver is built in. (Where it is not, the feedback entry points are not offered.) */
export function canSendFeedback(receiver: Receiver | null = builtInReceiver()): boolean {
  return !iosStoreTextOnly() && receiver !== null;
}

const base64 = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));
const join = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
};

/** Seals `bytes` for `publicKey` (raw 32-byte X25519, base64url) – the envelope of runtime/feedback/seal.ts. */
export async function sealWeb(publicKey: string, bytes: Uint8Array<ArrayBuffer>, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<Uint8Array> {
  const recipient = fromBase64Url(publicKey);
  if (recipient.length !== 32) throw new Error('The team key is not a 32-byte X25519 key.');
  const other = await subtle.importKey('raw', recipient, { name: 'X25519' }, false, []);
  const own = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']) as CryptoKeyPair;
  const ephemeral = new Uint8Array(await subtle.exportKey('raw', own.publicKey));
  const shared = await subtle.deriveBits({ name: 'X25519', public: other }, own.privateKey, 256);
  const material = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: join(ephemeral, recipient), info: INFO }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, key, bytes)); // ciphertext ‖ tag
  return join(MAGIC, ephemeral, nonce, body);
}

/**
 * The letter's JSON bytes: the report as the team reads it (shared/feedback/payload.ts). context: what the window's runtime
 * added in time (its words with the vault blacked out, its company – never log diagnostics); every text is redacted here again.
 * Only the images the page flattened are in it (`images`: JPEG/PNG/WebP data URLs).
 */
export function letterOf(entry: OutboxEntry, version: string, context?: Partial<FeedbackContext>): Uint8Array<ArrayBuffer> {
  const images = (entry.images ?? [])
    .map((src) => /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(src))
    .filter((image): image is RegExpExecArray => image !== null && (FEEDBACK_IMAGE_TYPES as readonly string[]).includes(image[1]))
    .map((image) => ({ mime: image[1] as FeedbackImageType, base64: image[2] }));
  const json = letterJson({
    id: entry.clientId, createdAt: entry.at, text: typeof context?.text === 'string' ? context.text : entry.text, appVersion: version,
    os: entry.client.split(' · ').slice(0, 2).join(' · '), client: entry.client,
    ...(entry.where.view ? { view: entry.where.view } : {}),
    ...(entry.clientDiagnostics ? { clientDiagnostics: entry.clientDiagnostics } : {}),
    ...(entry.dictated ? { dictated: true } : {}),
    ...(context?.company ? { company: context.company } : {}),
    images,
    ...(entry.files?.length ? { files: entry.files } : {}),
  }, redactText);
  return new TextEncoder().encode(json);
}

/**
 * Why a send did not go: the mailbox or this page refused the report for good (`refused`: it goes back into the form), or
 * there is no connection or the server did not answer (it waits in the outbox and goes later).
 */
export class DirectFailed extends Error {
  readonly refused: boolean;
  constructor(message: string, refused: boolean) { super(message); this.refused = refused; }
}

/** Creates feedback/<id> in the mailbox (runtime/feedback/drop.ts dropSealed, from a page). */
export async function dropWeb(receiver: Receiver, id: string, sealed: Uint8Array, createdAt: number, run: typeof fetch = fetch): Promise<void> {
  if (typeof __AUTARK_IOS_STORE_BUNDLE__ !== 'undefined' && __AUTARK_IOS_STORE_BUNDLE__) throw new DirectFailed('Feedback unavailable.', false);
  if (iosStoreTextOnly()) throw new DirectFailed('Feedback unavailable.', false);
  if (!DOCUMENT_ID.test(id)) throw new DirectFailed('Invalid feedback id.', true);
  const origin = receiver.endpoint ?? 'https://firestore.googleapis.com';
  const url = `${origin}/v1/projects/${encodeURIComponent(receiver.project)}/databases/(default)/documents/feedback?documentId=${encodeURIComponent(id)}&mask.fieldPaths=v&key=${encodeURIComponent(receiver.apiKey)}`;
  const fields = { v: { integerValue: '1' }, sealed: { bytesValue: base64(sealed) } };
  const post = async (body: string): Promise<number> => {
    try {
      const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
      return (await run(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', ...(signal ? { signal } : {}) })).status;
    } catch (error) {
      // 14.12.2026: the cause goes along – "no connection" hid a blocked request (the window's CSP) for three weeks.
      const cause = error instanceof Error && error.message ? ` (${error.message})` : '';
      throw new DirectFailed(`Feedback could not be sent right now${cause}; it goes by itself later.`, false);
    }
  };
  let status = await post(JSON.stringify({ fields: { ...fields, exp: { timestampValue: new Date(createdAt + LETTER_TTL_MS).toISOString() } } }));
  if (status === 400 || status === 403) status = await post(JSON.stringify({ fields })); // rules before v2: without exp
  if ((status >= 200 && status < 300) || status === 409) return;
  throw new DirectFailed(status === 400 || status === 403 || status === 404 ? 'The feedback mailbox refused this report.' : 'Feedback could not be sent right now; it goes by itself later.', status === 400 || status === 403 || status === 404);
}

/**
 * THE command: seals one outbox entry (text + images) and writes its row into the team's mailbox. Answers its report line
 * (receipt = its clientId) once the row is there; throws DirectFailed when it did not go (refused: for good; else later).
 */
export async function sendReport(entry: OutboxEntry, receiver: Receiver | null = builtInReceiver(), run: typeof fetch = fetch, context?: Partial<FeedbackContext>): Promise<ReportLine> {
  if ((typeof __AUTARK_IOS_STORE_BUNDLE__ !== 'undefined' && __AUTARK_IOS_STORE_BUNDLE__) || iosStoreTextOnly()) throw new DirectFailed('Feedback unavailable.', false);
  if (!receiver) throw new DirectFailed('Sending feedback is not set up in this version.', true);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new DirectFailed('This browser cannot encrypt the report here.', true);
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
  let sealed: Uint8Array;
  try {
    sealed = await sealWeb(receiver.publicKey, letterOf(entry, version, context), subtle);
  } catch (error) {
    if (error instanceof Error && error.message === REPORT_TOO_LARGE) throw new DirectFailed(error.message, true);
    throw new DirectFailed('This browser cannot encrypt the report here.', true); // X25519 is not in this browser
  }
  await dropWeb(receiver, entry.clientId, sealed, entry.at, run);
  return { id: entry.clientId, receiptId: entry.clientId };
}
