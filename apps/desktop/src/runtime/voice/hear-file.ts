// The one job "hear this file" (Einfach-Runde 29.11.2026; owner: "ein Weg für alles, was Audio in Text verwandelt"):
// the page's live dictation (RPC voice.transcribe, a thin door), a voice message heard on arrival (media/dictation.ts)
// and an agent hearing a recording (context/attachments.ts, media.transcribe) all ask `hearFile` (voice/transcribe.ts)
// – one chain of ways (flow/ways.ts), one stored text, one answer for the next one who asks.
// This file is the small part that hears nothing: what a caller asks (`HearOptions`), what it gets (`Hearing`), the order
// of the ways the person's choice (routing.stt) makes, the plan login among them, the stored text and the retry pace.
// Where the text lives: the file's own row (files.text_preview, store/files.ts cachedText/setText) – the place extracted
// document text lives too; no second table. Stored is the secret-redacted text with its unsure places still inline
// (⟦?…⟧, marks.ts), so a dictation's marks survive; an agent reads it with them in its context (storedMarked), plain elsewhere.
// Owns: the order of the ways, reading and writing the stored text, shaping it for a purpose, the retry pace. Never:
// hears anything itself, decides what a miss means for the person (the callers do) or keeps a cache of its own.

import { againIn, PACE } from '../../shared/flow/again.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { loginChoice, useValue, USE_AUTO, USE_LOCAL, USE_OFF, PLAN_DICTATION, HEAR_CLAUDE } from '../../shared/model/models-uses.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { HEARING_ONLY_PROVIDERS, NO_TRANSCRIPTION, type Account } from '../../shared/model/providers.ts';
import { functionStatus, loginsFor, STT_LOGINS, type SttLogin } from '../models/functions.ts';
import { listenerBills } from './listen-transcribe.ts';
import { markedForAgent, spansFromInline, type SpanMark, type Stamp } from '../../shared/voice/marks.ts';
import type { HeardBy } from '../../shared/api/methods-app.ts';
import type { RuntimeServices } from '../contracts.ts';
import { FileRepo } from '../store/files.ts';
import { KvRepo } from '../store/kv.ts';
import type { Miss } from '../flow/ways.ts';
import { doubtedWords, isNotTranscript, NO_TEXT, notTranscript } from '../../shared/voice/not-transcript.ts';
import { partialNote, type Heard } from './transcribe-endpoint.ts';

/** What the text is for: 'dictation' goes into the person's text field (unsure places shown), 'file' is read by an agent. */
export type HearPurpose = 'dictation' | 'file';

export interface HearOptions {
  purpose: HearPurpose;
  /** Stop this hearing, including retries and the remaining pieces of a recording. */
  signal?: AbortSignal;
  /** The language the speaker most likely uses (a hint, never a translation). */
  language?: string;
  /** Dictation: text heard earlier in the same take (context for a listening model). */
  before?: string;
  /** Dictation: the chat the person dictates into (its last agent message is context for a listening model). */
  chatId?: string;
  /** Dictation: a spoken conversation line – never marked. */
  live?: boolean;
  /** Dictation: the words only – the model that hears writes no alternatives and no stamps (a meeting's transcript). */
  wordsOnly?: boolean;
  /** Use the padded voice span of a dictation WAV for recognition only. */
  voicedWindow?: boolean;
}

/** The text, plain, with whatever else the way that heard it gave. Keys are present only when they have a value. */
export type Hearing = Heard & {
  /** Dictation: the unsure places as spans in `text` (never for a live line, never for a file). */
  marks?: SpanMark[];
  /** Dictation: what a model that hears stamped beside the words (C30, marks.ts HEARD_STAMPS) – like `marks`, never for a live line or a file. */
  stamps?: Stamp[];
  /** Which way heard it (absent: the text was stored before, or nobody heard words). */
  by?: HeardBy;
  /** The ChatGPT plan was asked first and gave no text. */
  planMissed?: true;
  /** Dictation: this PC's small model wrote it because no better way could – nobody chose it. */
  fallback?: true;
};

export type HearingWay = 'plan' | 'listener' | 'login' | 'service' | 'linked' | 'local';

/**
 * The ways in the order the person's choice (routing.stt) makes:
 *   "local" – this device's own model, and nothing else (privacy or cost: never local and listening against each other);
 *   "off" – none;
 *   "auto" / "codex" / "claude" (it takes no recordings) – the ChatGPT plan's endpoint, a listening model, the configured transcription endpoint, another
 *     plan login that hears (models/functions.ts STT_LOGINS), the local model when one is downloaded. The login is
 *     included in a plan, so it comes before the endpoint when that one bills per use (`paidService`) and before the
 *     listening model when only a pay-per-use key listens (`paidListener`; a free endpoint then comes first too);
 *   "antigravity" – that login first (the ChatGPT plan is not asked), then the rest;
 *   a model id – that transcription endpoint first (no plan is asked), then a listening model, then the local model.
 * Before the local model, as the last way there is (7.1.15), another online PC of the same person hears it with its own
 * ways ('linked', linked-hearing.ts) – never when the person chose "local" or "off".
 */
export function hearingOrder(choice: string, paidService = false, paidListener = false): HearingWay[] {
  if (choice === USE_OFF) return [];
  if (choice === USE_LOCAL) return ['local'];
  if (choice === USE_AUTO || choice === PLAN_DICTATION || choice === HEAR_CLAUDE) {
    // the four orders (the login goes before what bills per use; a free listener or endpoint goes before the login)
    if (paidListener) return paidService ? ['plan', 'login', 'listener', 'service', 'linked', 'local'] : ['plan', 'service', 'login', 'listener', 'linked', 'local'];
    return paidService ? ['plan', 'listener', 'login', 'service', 'linked', 'local'] : ['plan', 'listener', 'service', 'login', 'linked', 'local'];
  }
  if (loginChoice('stt', choice)) return ['login', 'listener', 'service', 'linked', 'local'];
  return ['service', 'listener', 'linked', 'local'];
}

type Hears = Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings'> & Partial<Pick<RuntimeServices, 'agy'>>;

/** The ways here and now: hearingOrder of the person's choice and of what the connected service costs. */
export function hearingWays(s: Hears): HearingWay[] {
  let choice = USE_AUTO;
  try { choice = useValue(s.settings.get().routing, 'stt'); } catch { /* a stub without settings: nothing picked */ }
  const picked = functionStatus(s, 'stt').choice;
  const service = picked ? s.accounts.get(picked.accountId) : undefined;
  const order = hearingOrder(choice, service !== undefined && accountCharge(service) === 'paid', listenerBills(s));
  // 18.1.15: a stored Deepgram key is there to be heard with, so with nothing picked it goes before the plan
  if (choice === USE_AUTO && service && HEARING_ONLY_PROVIDERS.includes(service.provider)) return ['service', ...order.filter((way) => way !== 'service')];
  return order;
}

/** The plan login that hears now, and what it is asked before; undefined: none is ready here, or the choice leaves it out. */
export function hearingLogin(s: Hears): { login: SttLogin; account: Account; beforeListener: boolean; beforeService: boolean } | undefined {
  const order = hearingWays(s);
  const at = order.indexOf('login');
  const pick = at < 0 ? undefined : loginsFor(s, STT_LOGINS, 'stt').picks[0];
  if (!pick) return undefined;
  return { ...pick, beforeListener: at < order.indexOf('listener'), beforeService: at < order.indexOf('service') || !functionStatus(s, 'stt').choice };
}

/** An account that hears is set up and only rests (a limit, a passing failure): nobody is asked what to use then. */
export function hearerRests(s: Pick<RuntimeServices, 'accounts' | 'settings'>): boolean {
  try {
    if (useValue(s.settings.get().routing, 'stt') === USE_LOCAL) return false;
    return s.accounts.list().some((account) => account.enabled && ['cooling', 'error', 'unreachable'].includes(account.state)
      && (['codex', 'antigravity', 'google'].includes(account.provider) || !NO_TRANSCRIPTION.has(account.provider)));
  } catch { return false; }
}

/** Tries a hearing job again at most this many times (a failure that may pass: busy, no network, a limit). */
export const HEAR_TRIES = 5;

/** The wait before try again number `tries` (1 = the first): the pace of work waiting for an account or model. */
export const hearAgainIn = (tries: number): number => againIn(tries, PACE.work);

/**
 * Whether a failed hearing is worth a later try (not: a recording that cannot be read or is not there; 2.1.84: nor one that
 * every way answered about instead of hearing it – its message shows the transcript is missing at once, "Transcribe again" beside it).
 */
export function mayPass(error: unknown): boolean {
  return error instanceof WorkforceError && ['conflict', 'unavailable', 'timeout', 'rate_limited'].includes(error.code) && !isNotTranscript(error);
}

/** 2.1.84: the words of a hearing that failed only as a doubted answer about the recording (doubtedWords), when a chain's every way failed. */
export const doubtedHearing = (misses: readonly Miss[]): string | undefined =>
  misses.map((miss) => doubtedWords(miss.error)).find((words) => words !== undefined);

/**
 * The reason a chain whose every way failed gives: the last way's (the plan's and another PC's are told by the log: neither
 * is something to set up here) – but an answer about the recording yields to another way's failure that may pass (a limit, busy), so that the hearing is tried again later.
 */
export function chainReason(misses: readonly Miss[]): unknown {
  const failed = [...misses].reverse().filter((miss) => miss.error !== undefined && miss.way !== 'plan' && miss.way !== 'linked');
  const last = failed[0]?.error;
  return isNotTranscript(last) ? failed.find((miss) => mayPass(miss.error))?.error ?? last : last;
}

/** Where a stored text that only a model gives (not-transcript.ts) is marked as heard that way, once, on purpose (storeHearing). */
const KEPT = 'heard-kept';

/**
 * The text stored with the file (inline marks and all), or undefined. 2.1.84: a text that only a model gives, stored as the
 * recording's words before the fix, is taken away once (the column cleared), so the recording is heard again and its words
 * stored – never checked again on every read: what storeHearing stores is decided when it is written and marked (KEPT).
 */
export function storedHearing(db: RuntimeServices['db'], fileId: string): string | undefined {
  let stored: string | undefined;
  try { stored = new FileRepo(db).cachedText(fileId) || undefined; } catch { return undefined; }
  if (!stored || !notTranscript(spansFromInline(stored).text)) return stored;
  try {
    if (new KvRepo(db).has(KEPT, fileId)) return stored; // the person said it: a speech-to-text way, or two hearings, heard the same
    new FileRepo(db).clearText(fileId);
    return undefined;
  } catch { return stored; }
}

/** The stored text as an agent reads it: plain. */
export function storedForAgent(db: RuntimeServices['db'], fileId: string): string | undefined {
  const stored = storedHearing(db, fileId);
  const plain = stored ? spansFromInline(stored).text : '';
  return plain.trim() ? plain : undefined;
}

/** The stored text as an agent reads it in its context: its marks inline (markedForAgent; MARKS_LEGEND explains them), else plain. */
export function storedMarked(db: RuntimeServices['db'], fileId: string): string | undefined {
  const stored = storedHearing(db, fileId);
  const { text, marks } = stored ? spansFromInline(stored) : { text: '', marks: undefined };
  return text.trim() ? markedForAgent(text, marks) : undefined;
}

/**
 * Stores a heard text with the file – only when it holds readable words (a text of unreadable places is no text). One that
 * reads like a model's answer about the recording got here because a way that does not answer about files heard it, or
 * two hearings said the same: it is marked as kept, so storedHearing gives it as it is.
 */
export function storeHearing(s: Pick<RuntimeServices, 'db' | 'log'>, fileId: string, text: string): void {
  const plain = spansFromInline(text).text;
  if (!plain.trim()) return;
  try {
    new FileRepo(s.db).setText(fileId, text);
    if (notTranscript(plain)) new KvRepo(s.db).set(KEPT, fileId, true, Date.now());
  } catch (error) { s.log?.debug('transcript not stored', { fileId, error: String(error) }); }
}

/** What is stored for a heard text: the note about a partial hearing first, then the words. */
export const withPartialNote = (heard: Pick<Heard, 'text' | 'partial'>): string => (heard.partial ? `${partialNote(heard.partial)}\n${heard.text}` : heard.text);

/**
 * The stored or fresh `raw` text (inline marks) as the caller's purpose wants it: a file as plain text after its partial
 * note – and an error when nothing readable is in it – a dictation as plain text with its unsure places as spans (not for
 * a live line).
 */
export function shapeHearing(raw: Hearing, options: Pick<HearOptions, 'purpose' | 'live'>): Hearing {
  const { text: inline, ...rest } = raw;
  const plain = spansFromInline(inline);
  if (options.purpose === 'file') {
    const { partial, marks: _marks, stamps: _stamps, ...others } = rest;
    const text = withPartialNote({ text: plain.text, partial });
    if (!text.trim()) throw new WorkforceError('unavailable', NO_TEXT);
    return { ...others, text };
  }
  const { marks: _own, stamps: _stamped, ...others } = rest;
  const { uncertain, stamps } = (!options.live && plain.marks) || {};
  return { ...others, text: plain.text, ...(uncertain ? { marks: uncertain } : {}), ...(stamps ? { stamps } : {}) };
}
