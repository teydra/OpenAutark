// The page's feedback outbox (feedback 16.11.2026, F15/F22: nothing written on a phone may be lost to a reload, a crash,
// a company switch or a dead connection). Two things live in the page's one outbox (lib/outbox.ts):
// - the draft (draft.ts) under 'feedback-draft', kept DRAFT_SAVE_MS after each change and restored on the next start;
// - each report the person sent, under 'feedback:<clientId>', written BEFORE anything goes out. deliver() sends it with the one
//   command (direct.ts sendReport: its text and its flattened images as one sealed row in the team's mailbox, document id =
//   the clientId, so a lost answer never makes a second row) and deletes
//   the entry once the row is there. A report that cannot go yet (no connection, the mailbox did not answer) stays ('held');
//   it is flushed at start, on every (re)connect, when the device is online again and – by lib/outbox.ts's one loop, 5 s
//   doubling to 60 s (Einfach-Runde 29.11.2026) – while it stays held. A report the mailbox or this page refuses for good is deleted
//   and put back into an empty draft, so its words are still there. Entries older than OUTBOX_MAX_AGE_MS go.
// Owner 24.11.2026: every page sends itself, whatever state the link to the company's runtime is in; what only the window's own
// runtime knows (the company, the vault's values blacked out of the words – no log excerpt, 03.12.2026) goes along when it
// answers within CONTEXT_WAIT_MS (runtimeContext); late or missing, the report goes without it at once.
// Einfach-Runde 29.11.2026: feedback goes one way – each device writes its own row. There is no route through a PC any more
// (feedback.create / feedback.send are gone, nothing is "saved on the PC"): this outbox is the only place a report waits, and
// the only list of reports a page has. One send loop (lib/outbox.ts) and one waiting rule (shared/flow/again.ts).
// Einfach-Runde 2 (30.11.2026, the update floor 0.3.21): what only builds up to 0.3.17 wrote is no longer read – an entry's
// single `image`, a recording-only report held for words, a draft's box marks, its recordings and its flattened copy.
// R42: an entry and the kept draft carry the attached files as they are (keptFiles checks a kept one again).
// Owns: the outbox entries, the kept draft and their delivery. Never: sends a report without the person's Send, or keeps an
// entry after the mailbox holds its row.

import { iosStoreTextOnly } from '../lib/store-text-only.ts';
import { effect } from '@preact/signals';
import type { FeedbackContext } from '../../shared/model/feedback-delivery.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { pushToast } from '../lib/toasts.ts';
import { Outbox, pageStorage, type Delivery, type KeyValue } from '../lib/outbox.ts';
import { bridge } from '../lib/platform.ts';
import { builtInReceiver, sendReport } from './direct.ts';
import { announceSent } from './delivery.ts';
import { CRASH_ONLY_TEXT, EMPTY_DRAFT, feedbackDraft, isEmptyDraft } from './draft.ts';
import type { DraftFile, DraftPhoto, DraftPlace, FeedbackDraft } from './draft.ts';
import type { PaintMark } from './paint.ts';

const ENTRY_PREFIX = 'feedback:';
const DRAFT_KEY = 'feedback-draft';
/** A report that could not go for a month is no longer worth sending. */
export const OUTBOX_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** The draft is kept this long after the last change (typing does not write every key). */
export const DRAFT_SAVE_MS = 400;
/** How long a send waits for the window's runtime part (feedback.context) before it goes without it. */
export const CONTEXT_WAIT_MS = 1500;

/** One report on its way to the mailbox. */
export interface OutboxEntry {
  clientId: string;
  /** When the person sent it (epoch ms). */
  at: number;
  text: string;
  where: DraftPlace;
  /** Where it was written (client.ts). */
  client: string;
  /** The report's images in order (flattened JPEG data URLs: the person's black marks are painted in). */
  images?: string[];
  /** R42: attached files as they are (name, type, base64 bytes). */
  files?: { name: string; mime: string; base64: string }[];
  /** The text is a dictation's transcript (owner 20.11.2026: a report carries words, never a recording). */
  dictated?: true;
  clientDiagnostics?: string;
}

/** A report that is in the mailbox: its id, and the receipt (the row's document id – the short report number comes from it). */
export interface ReportLine { id: string; receiptId: string }

/** What one delivery did: sent (the row is in the mailbox), held in this page, or refused for good. */
export type Outcome =
  | { kind: 'sent'; report: ReportLine }
  | { kind: 'held'; error?: unknown }
  | { kind: 'refused'; error: unknown };

export interface OutboxDeps {
  /** This page's storage (null: memory only). */
  kv: KeyValue | null;
  /** The one command (direct.ts sendReport): the row's report line; throws – `refused: false` – when it should wait and try again. */
  send(entry: OutboxEntry): Promise<ReportLine>;
  /** A held report is tried again by itself while this is true. */
  retries?(): boolean;
  now(): number;
}

function validEntry(value: unknown): value is OutboxEntry {
  const entry = value as Partial<OutboxEntry> | null;
  return !!entry && typeof entry.clientId === 'string' && typeof entry.at === 'number' && typeof entry.text === 'string';
}

/** A refused report's content as a draft again (its words, its images as photos – their marks are in them – and crash report). */
export function draftOf(entry: OutboxEntry): FeedbackDraft {
  const words = entry.text === CRASH_ONLY_TEXT ? '' : entry.text;
  const photos: DraftPhoto[] = (entry.images ?? []).map((src, index) => ({ id: `${entry.clientId}-${index}`, src, marks: [] }));
  const files = keptFiles((entry.files ?? []).map((file, index) => ({ ...file, id: `${entry.clientId}-f${index}` })));
  return {
    ...EMPTY_DRAFT, text: words, photos, files, where: entry.where, dictated: entry.dictated === true,
    ...(entry.clientDiagnostics ? { diagnostics: entry.clientDiagnostics } : {}),
  };
}

/** A kept draft's pen marks (anything else in the list is left out). */
export function penMarks(marks: unknown): PaintMark[] {
  if (!Array.isArray(marks)) return [];
  return marks.filter((mark): mark is PaintMark => {
    const m = mark as { tool?: unknown; width?: unknown; points?: unknown } | null;
    return m?.tool === 'pen' && Array.isArray(m.points) && typeof m.width === 'number';
  });
}

/** R42: a kept draft's files (anything that is not a whole file is left out; the size is counted again from the bytes). */
export function keptFiles(files: unknown): DraftFile[] {
  if (!Array.isArray(files)) return [];
  return files.flatMap((file): DraftFile[] => {
    const f = file as Partial<DraftFile> | null;
    if (!f || typeof f.id !== 'string' || typeof f.name !== 'string' || typeof f.mime !== 'string' || typeof f.base64 !== 'string' || !f.base64) return [];
    const pad = f.base64.endsWith('==') ? 2 : f.base64.endsWith('=') ? 1 : 0;
    return [{ id: f.id, name: f.name, mime: f.mime, base64: f.base64, size: Math.floor(f.base64.length * 3 / 4) - pad }];
  });
}

/** A new client id (≤ 64 characters; Web Crypto works on plain http too, randomUUID does not). */
export function newClientId(now: number = Date.now()): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return `fc-${now.toString(36)}-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** The send failed in a way that waits (no connection, no answer): DirectFailed with `refused: false`. Anything else is for good. */
const waits = (error: unknown): boolean => error instanceof Error && (error as { refused?: unknown }).refused === false;

export class FeedbackOutbox {
  private readonly deps: OutboxDeps;
  private readonly box: Outbox<OutboxEntry>;
  private readonly busy = new Set<string>();
  private readonly delivery: Delivery;
  private onOutcome: (outcome: Outcome, entry: OutboxEntry) => void = () => undefined;

  constructor(deps: OutboxDeps) {
    this.deps = deps;
    this.box = new Outbox({ prefix: ENTRY_PREFIX, key: (entry) => entry.clientId, at: (entry) => entry.at, valid: validEntry }, deps.kv);
    this.delivery = this.box.delivery(async (entry) => {
      const outcome = await this.deliver(entry);
      if (outcome.kind === 'held') return 'waiting';
      this.onOutcome(outcome, entry);
      return outcome.kind === 'refused' ? 'refused' : 'sent';
    }, {
      // an entry on its way already (the form's own Send) is passed by; the old ones are deleted
      list: async () => (await this.pending()).filter((entry) => !this.busy.has(entry.clientId)),
      connected: deps.retries ?? (() => true),
    });
  }

  /** Keeps an entry (memory at once, storage when it can) – before anything goes out. */
  put(entry: OutboxEntry): Promise<void> {
    if (iosStoreTextOnly()) return Promise.reject(new Error('Feedback unavailable.'));
    return this.box.put(entry);
  }

  /** The entries waiting, oldest first; those older than OUTBOX_MAX_AGE_MS are deleted. */
  async pending(): Promise<OutboxEntry[]> {
    if (iosStoreTextOnly()) return [];
    const now = this.deps.now();
    const live: OutboxEntry[] = [];
    for (const entry of await this.box.list()) {
      if (now - entry.at > OUTBOX_MAX_AGE_MS) await this.remove(entry.clientId);
      else live.push(entry);
    }
    return live;
  }

  /** Sends one entry (see the header); never two deliveries of the same entry at once. */
  async deliver(entry: OutboxEntry): Promise<Outcome> {
    if (iosStoreTextOnly()) return { kind: 'held' };
    if (this.busy.has(entry.clientId)) return { kind: 'held' };
    this.busy.add(entry.clientId);
    try {
      try {
        const report = await this.deps.send(entry);
        await this.remove(entry.clientId);
        return { kind: 'sent', report };
      } catch (error) {
        if (waits(error)) return { kind: 'held', error }; // it stays here and goes later
        await this.remove(entry.clientId); // refused for good: its words go back into the form (announce / the form)
        return { kind: 'refused', error };
      }
    } finally {
      this.busy.delete(entry.clientId);
    }
  }

  /** Delivers the waiting entries through the outbox's one loop: oldest first; the first held one ends the round (still no way out). */
  flush(onOutcome: (outcome: Outcome, entry: OutboxEntry) => void): Promise<void> {
    if (iosStoreTextOnly()) return Promise.resolve();
    this.onOutcome = onOutcome;
    return this.delivery.run();
  }

  /** Flushes again after every (re)connect and when the device is online again (once). */
  watch(): void {
    if (!iosStoreTextOnly()) this.delivery.start();
  }

  remove(clientId: string): Promise<void> {
    return this.box.remove(clientId);
  }

  // ---------------------------------------------------------------- the kept draft

  saveDraft(draft: FeedbackDraft): Promise<void> {
    return this.box.run((kv) => (isEmptyDraft(draft) ? kv.remove(DRAFT_KEY) : kv.set(DRAFT_KEY, { at: this.deps.now(), draft })));
  }

  async loadDraft(): Promise<FeedbackDraft | undefined> {
    const value = await this.box.run((kv) => kv.get(DRAFT_KEY)) as { at?: unknown; draft?: Partial<FeedbackDraft> } | undefined;
    const draft = value?.draft;
    if (!draft || typeof value.at !== 'number' || this.deps.now() - value.at > OUTBOX_MAX_AGE_MS || typeof draft.text !== 'string') return undefined;
    const kept: FeedbackDraft = {
      ...EMPTY_DRAFT, ...draft, marks: penMarks(draft.marks),
      photos: Array.isArray(draft.photos) ? draft.photos.map((photo) => ({ ...photo, marks: penMarks(photo.marks) })) : [],
      files: keptFiles(draft.files),
    };
    return isEmptyDraft(kept) ? undefined : kept;
  }
}

/** What the window's own runtime adds to its send – undefined when it is not there or not quick (the report never waits for it). */
export async function runtimeContext(text: string, call: (text: string) => Promise<FeedbackContext>, waitMs: number = CONTEXT_WAIT_MS): Promise<FeedbackContext | undefined> {
  if (iosStoreTextOnly()) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call(text).catch(() => undefined),
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), waitMs); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** This page's outbox. */
export const feedbackOutbox = new FeedbackOutbox({
  kv: pageStorage,
  // Every page sends itself (owner 24.11.2026); the window asks its own runtime for its part, quickly and only while the link is open.
  send: async (entry) => {
    const context = bridge && rpc.status.peek() === 'open' ? await runtimeContext(entry.text, (text) => rpc.call('feedback.context', { text })) : undefined;
    return sendReport(entry, builtInReceiver(), fetch, context);
  },
  retries: () => true, // the report goes straight to the mailbox, whatever state the link to the runtime is in
  now: () => Date.now(),
});

/** What the person learns of a report delivered while the form was not watching (the status line). */
export function announce(outcome: Outcome, entry?: OutboxEntry): void {
  if (outcome.kind === 'sent') { announceSent(outcome.report); return; }
  if (outcome.kind === 'refused') {
    if (entry && isEmptyDraft(feedbackDraft.peek())) feedbackDraft.value = draftOf(entry);
    pushToast({ title: 'Feedback was not accepted', body: `${errorText(outcome.error)} It is back in the feedback form.`, tone: 'error' });
  }
}

/** Delivers what waits in this page now (the next connect does it again). */
export function flushFeedback(): Promise<void> {
  return feedbackOutbox.flush(announce);
}

let restored: Promise<void> | null = null;

/**
 * Installed once by the feedback menu's host (the shell): restores a kept draft into an
 * empty one, keeps the draft from then on, and flushes the waiting reports now and after every (re)connect. Resolves
 * once the kept draft is back (what joins the draft – a crash report – waits for it, so it is never written over).
 */
export function startFeedbackOutbox(): Promise<void> {
  if (iosStoreTextOnly()) return Promise.resolve();
  if (restored) return restored;
  restored = (async () => {
    const kept = await feedbackOutbox.loadDraft();
    if (kept && isEmptyDraft(feedbackDraft.peek())) feedbackDraft.value = kept;
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect(() => {
      const draft = feedbackDraft.value;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => { timer = undefined; void feedbackOutbox.saveDraft(draft); }, DRAFT_SAVE_MS);
    });
  })();
  feedbackOutbox.watch(); // flushes after every (re)connect and `online`; the shared loop's wait (PACE.send) replaces the flat 60 s interval
  void flushFeedback();
  return restored;
}
