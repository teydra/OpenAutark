// The one letter a device puts into the team's mailbox (Einfach-Runde 29.11.2026: feedback goes one way – each device
// writes its own row). The page (ui/feedback/direct.ts, Web Crypto) and the runtime (runtime/feedback/report.ts, node:crypto –
// the agent's tool) both build their letter here, so the team's inbox (runtime/feedback/letter.ts) reads one format:
// JSON { v: 1, id, createdAt, text, appVersion, os, … images: [{ mime, base64 }], files: [{ name, mime, base64 }] }. Every
// text is redacted (`clean`: the page's pattern redaction, the runtime's also with the vault's values) and bounded – a file's
// name too, its bytes go as they are (R42: the person chose to attach them); all images and files together stay inside the
// sealed limit, else nothing goes. Sealing and sending stay per side – each with its own crypto and its own fetch.
// Owns: the payload's shape, bounds and size check. Never: seals, sends, reads a file or touches a device.

import type { FeedbackKind } from '../model/system.ts';
import {
  FEEDBACK_CLIENT_DIAGNOSTICS_MAX, FEEDBACK_CLIENT_MAX, FEEDBACK_FILES_MAX, FEEDBACK_SEALED_LIMIT, feedbackFileMime, feedbackFileName, type FeedbackImageType,
} from '../model/feedback-delivery.ts';

/** What the team opens (runtime/feedback/letter.ts checks it again – a letter is untrusted input). */
export interface FeedbackPayload {
  v: 1;
  id: string;
  createdAt: number;
  kind?: FeedbackKind;
  text: string;
  appVersion: string;
  os: string;
  view?: string;
  /** Filed by an agent of the sender (unverified). */
  fromAgent?: true;
  /** Where the person wrote it (the writing page's facts, redacted). */
  client?: string;
  /** The sending company's data folder ('first', 'company-2'). */
  company?: string;
  /** The report's images in order. */
  images?: { mime: FeedbackImageType; base64: string }[];
  diagnostics?: string;
  /** The writing device's own diagnostics (an Android crash report), redacted. */
  clientDiagnostics?: string;
  /** Written while working on this task from Autark (its feed path, e.g. "tasks/2026-12-05-check.md"). */
  task?: string;
  /** The text was dictated: it is the transcript. */
  dictated?: true;
  /** R42: files the person attached, in order (name redacted and bounded, a plain type, the bytes as they were). */
  files?: { name: string; mime: string; base64: string }[];
}

/** What a device knows about the report it sends. */
export interface LetterInput {
  /** The row's document id (≤ 64 characters of [A-Za-z0-9_-]) – a retry under the same id finds its own row. */
  id: string;
  createdAt: number;
  text: string;
  appVersion: string;
  os: string;
  kind?: FeedbackKind;
  view?: string;
  fromAgent?: boolean;
  client?: string;
  company?: string;
  diagnostics?: string;
  clientDiagnostics?: string;
  dictated?: boolean;
  task?: string;
  images?: { mime: FeedbackImageType; base64: string }[];
  files?: { name: string; mime: string; base64: string }[];
}

export const REPORT_TOO_LARGE = 'This report is too large to send.';
/** Room the sealed envelope adds around the letter (magic, ephemeral key, nonce, tag). */
export const SEAL_OVERHEAD = 64;
export const DIAGNOSTICS_MAX = 12_000;

/** The size of `text` as UTF-8 bytes. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) { const code = char.codePointAt(0)!; bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4; }
  return bytes;
}

/** The letter as JSON text (each side encodes it as UTF-8 and seals it). `clean` redacts one text. Throws REPORT_TOO_LARGE when the sealed letter would not fit the mailbox. */
export function letterJson(input: LetterInput, clean: (value: string) => string): string {
  const payload: FeedbackPayload = {
    v: 1, id: input.id, createdAt: input.createdAt, ...(input.kind ? { kind: input.kind } : {}), text: clean(input.text),
    appVersion: clean(input.appVersion).slice(0, 120), os: clean(input.os).slice(0, 120),
    ...(input.view ? { view: clean(input.view).slice(0, 120) } : {}),
    ...(input.fromAgent ? { fromAgent: true as const } : {}),
    ...(input.client ? { client: clean(input.client).slice(0, FEEDBACK_CLIENT_MAX) } : {}),
    ...(input.company ? { company: clean(input.company).slice(0, 120) } : {}),
    ...(input.diagnostics ? { diagnostics: clean(input.diagnostics).slice(0, DIAGNOSTICS_MAX) } : {}),
    ...(input.clientDiagnostics ? { clientDiagnostics: clean(input.clientDiagnostics).slice(0, FEEDBACK_CLIENT_DIAGNOSTICS_MAX) } : {}),
    ...(input.dictated ? { dictated: true as const } : {}),
    ...(input.task ? { task: input.task.slice(0, 200) } : {}),
    ...(input.images?.length ? { images: input.images } : {}),
    ...(input.files?.length ? { files: input.files.slice(0, FEEDBACK_FILES_MAX).map((file) => ({ name: feedbackFileName(clean(file.name)), mime: feedbackFileMime(file.mime), base64: file.base64 })) } : {}),
  };
  const json = JSON.stringify(payload);
  if (utf8Length(json) + SEAL_OVERHEAD > FEEDBACK_SEALED_LIMIT) throw new Error(REPORT_TOO_LARGE);
  return json;
}
