// The text manifest (KI-Texte 02.12.2026, owner: "diese Dateien auf GitHub … nur wenn das wirklich unser schönes Format
// ausgibt … eine neue Versionsnummer hat"): resources/texts.json lists every AI text the app ships – the prompts, the
// security texts, the built-in skills' SKILL.md and the tasks from Autark – each with a version `v` that grows with every
// change of its bytes (scripts/texts-manifest.mjs writes it; a unit test fails when it is stale) and its sha256. The same
// list, signed and with a serial, is the feed (texts/signature.ts, texts/feed.ts): a text there counts only when it is newer
// than the one here, fits this app and its bytes match the sha256.
// Whether a text fits an app (19.12.2026, so a changed text reaches older apps too): its window minApp…maxApp, which an author
// names where a text speaks of something a version brought, and `uses` – the {{placeholders}} and the tools the text names,
// counted by the script. An app that lacks one of them keeps the text it has (texts/standard.ts fits).
// The security texts are in the shipped list only: the feed never carries one (feedCarries), they come with an app update.
// Owns: the format, its parse (anything odd is left out, never thrown), the safe relative paths and the app-version window.
// Never: reads files or the network.

import { createHash } from 'node:crypto';
import { compareAppVersions } from '../../shared/model/devices.ts';

export const MANIFEST_FILE = 'texts.json';
export const MANIFEST_FORMAT = 1;
/** A text or the manifest is never larger. */
export const MAX_TEXT_BYTES = 128 * 1024;
export const MAX_MANIFEST_BYTES = 512 * 1024;

export interface TextEntry {
  /** Grows by one with every change of the text's bytes. */
  v: number;
  sha256: string;
  /** The oldest app version the text is written for (absent: any). */
  minApp?: string;
  /** The newest app version it is written for (absent: any). */
  maxApp?: string;
  /** What the text leans on: "{{name}}" for a placeholder, "files.delete" for a tool (absent: nothing). */
  uses?: string[];
}

export interface TaskEntry extends TextEntry {
  /** The day the task was published (YYYY-MM-DD): a company that began reading tasks after it never gets it. */
  date: string;
  /** What must hold on the device for the task to be given (all of them; absent: nothing). */
  needs?: TaskNeed[];
}

/** 'trust': the device runs in Trust AI mode. 'feedback': agents' feedback to the maker may go – and the task asks for its outcome in one report (texts/tasks.ts). 'reply' (09.12.2026): an agent has finished a first reply (onboarding/first-answer.ts). */
export type TaskNeed = 'trust' | 'feedback' | 'reply';
export const TASK_NEEDS: readonly TaskNeed[] = ['trust', 'feedback', 'reply'];

export interface Manifest {
  format: typeof MANIFEST_FORMAT;
  /** Relative path below the resources folder ("prompts/standard.md") → its entry. */
  texts: Record<string, TextEntry>;
  /** A task's path ("tasks/2026-12-03-check.md") → its entry. */
  tasks: Record<string, TaskEntry>;
  /** Only in the signed feed: when it was signed (Unix seconds). It only grows; an app refuses a lower one than it holds. */
  serial?: number;
}

export const EMPTY_MANIFEST: Manifest = { format: MANIFEST_FORMAT, texts: {}, tasks: {} };

const SAFE_PATH = /^(?:prompts|security|skills|tasks)(?:\/[a-z0-9][a-z0-9._-]*)+\.md$/i;
const SHA = /^[0-9a-f]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER = /\{\{[#^/]?([a-z_]+)\}\}/g; // as context/templates.ts fills them
const USE = /^(?:\{\{[a-z_]+\}\}|[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)$/;
const APP = /^v?\d+(?:\.\d+){0,3}(?:-[0-9a-z.-]+)?$/i;

/** True for a relative text path the manifest may name: one of TEXT_DIRS, plain names, no "..", ending in .md. */
export function isTextPath(rel: string): boolean {
  return SAFE_PATH.test(rel) && !rel.split('/').some((part) => part === '.' || part === '..' || part.startsWith('.'));
}

/**
 * Whether the feed may carry a text: all but the security texts, in Trust AI mode the only guard on spending, publishing and
 * messages. The one rule for it: such a text is never signed (scripts/texts-feed.mjs), never taken (texts/feed.ts) and never
 * counts when it lies here already (texts/standard.ts held).
 */
export const feedCarries = (rel: string): boolean => !/^security\//i.test(rel);

/**
 * The sha256 a manifest names for a text: of its UTF-8 text without a byte order mark and with LF line ends – so a copy an
 * editor saved with CRLF, and the same text on GitHub, have one sum (scripts/texts-manifest.mjs computes it the same way).
 */
export function sha256(bytes: string | Uint8Array): string {
  const text = (typeof bytes === 'string' ? bytes : Buffer.from(bytes).toString('utf8')).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The placeholders a text holds, as `uses` names them. */
export const placeholdersOf = (text: string): string[] => [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => `{{${match[1]}}}`))].sort();

function entryOf(value: unknown): TextEntry | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.v !== 'number' || !Number.isInteger(raw.v) || raw.v < 1) return undefined;
  if (typeof raw.sha256 !== 'string' || !SHA.test(raw.sha256)) return undefined;
  const entry: TextEntry = { v: raw.v, sha256: raw.sha256 };
  if (raw.minApp !== undefined) { if (typeof raw.minApp !== 'string' || !APP.test(raw.minApp)) return undefined; entry.minApp = raw.minApp; }
  if (raw.maxApp !== undefined) { if (typeof raw.maxApp !== 'string' || !APP.test(raw.maxApp)) return undefined; entry.maxApp = raw.maxApp; }
  // a use this app cannot read: the entry is left out – never taken with the condition unchecked
  if (raw.uses !== undefined) { if (!Array.isArray(raw.uses) || !raw.uses.every((use) => typeof use === 'string' && USE.test(use))) return undefined; entry.uses = raw.uses as string[]; }
  return entry;
}

/** The manifest when `json` is one of format 1 (undefined otherwise); an entry with a bad path or field is left out. */
export function parseManifest(json: unknown): Manifest | undefined {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return undefined;
  const raw = json as Record<string, unknown>;
  if (raw.format !== MANIFEST_FORMAT) return undefined;
  const out: Manifest = { format: MANIFEST_FORMAT, texts: {}, tasks: {}, ...(Number.isSafeInteger(raw.serial) && (raw.serial as number) > 0 ? { serial: raw.serial as number } : {}) };
  const texts = raw.texts && typeof raw.texts === 'object' && !Array.isArray(raw.texts) ? raw.texts as Record<string, unknown> : {};
  for (const [rel, value] of Object.entries(texts)) {
    const entry = isTextPath(rel) && !rel.startsWith('tasks/') ? entryOf(value) : undefined;
    if (entry) out.texts[rel] = entry;
  }
  const tasks = raw.tasks && typeof raw.tasks === 'object' && !Array.isArray(raw.tasks) ? raw.tasks as Record<string, unknown> : {};
  for (const [rel, value] of Object.entries(tasks)) {
    const entry = isTextPath(rel) && rel.startsWith('tasks/') ? entryOf(value) : undefined;
    const date = (value as { date?: unknown } | null)?.date;
    const needs = (value as { needs?: unknown } | null)?.needs;
    // a condition this app does not know: the task is left out – never given with the condition unchecked
    if (needs !== undefined && !(Array.isArray(needs) && needs.every((need) => (TASK_NEEDS as readonly unknown[]).includes(need)))) continue;
    if (entry && typeof date === 'string' && DAY.test(date)) out.tasks[rel] = { ...entry, date, ...(needs?.length ? { needs: needs as TaskNeed[] } : {}) };
  }
  return out;
}

/** Whether an entry is written for this app version (its minApp and maxApp, each inclusive). */
export function fitsApp(entry: Pick<TextEntry, 'minApp' | 'maxApp'>, app: string): boolean {
  if (entry.minApp && compareAppVersions(app, entry.minApp) < 0) return false;
  if (entry.maxApp && compareAppVersions(app, entry.maxApp) > 0) return false;
  return true;
}
