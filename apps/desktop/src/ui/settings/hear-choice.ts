// Before a dictation records: does anything here turn speech into text at all? voice.localModels answers it (`hears`), kept for a tap that has
// to open the microphone at once. Where nothing does, the tap asks what to use (onboarding/HearChoice.tsx) instead of recording a take
// nobody can read. Unknown, off on purpose or ready: the dictation starts as ever, in the same step.
// Owns: that question (hearAsk), the download it starts with its line, and when the answer is read again. Never: the microphone, a take, or how the question looks.

import { computed, effect, signal, untracked } from '@preact/signals';
import { localSpeechModel, type LocalSpeechModels, type LocalSpeechOffer, type LocalSpeechPull } from '../../shared/model/local-speech-models.ts';
import { dictationProblem } from '../lib/dictation-notes.ts';
import { localAuthor } from '../lib/draft-author.ts';
import { errorText } from '../lib/rpc-error.ts';
import { rpc } from '../lib/rpc.ts';
import { blockedNote, can } from '../lib/session.ts';
import { accounts, loaded, settings, shownConversationId } from '../lib/store.ts';
import { PLACE, thePc } from './place.ts';
import { localModels, readLocalModels, watchSpeechPulls } from './speech-models.ts';
import { languagesText, progressText, running } from './speech-models-text.ts';

export interface HearAsk {
  /** The dictation the tap wanted, at the caret of that tap. */
  start: () => Promise<void>;
  /** The field keeps a recording without words (a chip, a voice message). */
  keeps: boolean;
  /** Who tapped, and in which chat: for nobody else and nowhere else does it start later. */
  author: string;
  chat: string | null;
  /** The field it is for: once that is gone there is nowhere to put the words (dropHearAsk). */
  field: string;
  /** What hears was chosen, but did not work just now: one sentence. */
  why?: string;
  /** Moonwalk's panel asked: nothing to start here, it listens in its own window. */
  moon?: true;
}
/** The open question, or null. */
export const hearAsk = signal<HearAsk | null>(null);
/** The download asked for here: under way, and why the last one failed. */
export const hearPull = signal<{ busy: boolean; error?: string }>({ busy: false });

let through = false; // the start running right now was let through
let recordOnly = false; // "Only record": this window asks no more until it is opened again
let claudeOut = false; // Claude Code did not listen in this window, and something else hears
let waiting: HearAsk | null = null; // a tap whose answer is being read again
const ANSWER_MS = 2_000;

/** Claude Code hears what is dictated in this window: chosen and accepted on this PC, and this window is on it (claude-ear.ts). */
export const claudeHears = (): boolean => PLACE === 'pc' && !claudeOut && localModels.peek()?.claude?.on === true;
export function restClaude(rests = true): void { claudeOut = rests; }
export const onlyRecords = (): boolean => recordOnly;

export const hearAskOf = (start: () => Promise<void>, keeps: boolean, field: string): HearAsk => ({ start, keeps, author: localAuthor(), chat: shownConversationId.peek(), field });
export function openHearAsk(ask: HearAsk): void {
  hearPull.value = { busy: hearPull.peek().busy };
  hearAsk.value = ask;
}

/** The question instead of `start`, or undefined: start as ever (also with the link down: nobody could be asked now). */
export function hearFirst(start: () => Promise<void>, keeps: boolean, field: string): Promise<void> | undefined {
  if (through || claudeHears() || (recordOnly && keeps) || localModels.peek()?.hears !== 'missing' || rpc.status.peek() !== 'open') return undefined;
  if (blockedNote('voice.transcribe') ?? blockedNote('files.upload') ?? dictationProblem()) return undefined; // the start says so itself
  if (waiting) return Promise.resolve();
  const why = PLACE !== 'pc' && localModels.peek()?.claude?.on ? 'Claude Code only listens at the PC itself.' : undefined;
  return askOrStart({ ...hearAskOf(start, keeps, field), ...(why ? { why } : {}) });
}

/** Moonwalk's panel could read nothing because nothing hears (main/moon-hears.ts): the same question in the app's window. */
export async function askForMoon(): Promise<void> {
  await readLocalModels();
  const found = localModels.peek();
  if (hearAsk.peek() || (found && found.hears !== 'missing')) return;
  openHearAsk({ ...hearAskOf(async () => undefined, false, 'moonwalk'), moon: true, why: found?.claude?.on
    ? 'Moonwalk can’t hear you yet: Claude Code only hears what you dictate in the app itself.' : 'Moonwalk can’t hear you yet.' });
}

/** What was kept may be old: asked again before anybody is stopped. No answer, or none soon, is no reason to stop. */
async function askOrStart(ask: HearAsk): Promise<void> {
  waiting = ask;
  try {
    const now = await Promise.race([rpc.call('voice.localModels').catch(() => undefined), new Promise<undefined>((done) => { setTimeout(() => done(undefined), ANSWER_MS); })]);
    if (now) localModels.value = now;
    if (waiting !== ask || !stillHere(ask)) return;
    if (now?.hears !== 'missing') { await run(ask); return; }
    openHearAsk(ask);
  } finally { if (waiting === ask) waiting = null; }
}

/** The tap is over before its answer came (let go, a call began): it starts nothing any more. An open question stays. */
export function dropHearLookup(field?: string): void { if (field === undefined || waiting?.field === field) waiting = null; }

/** `field` is gone: neither its question nor its dictation comes any more. */
export function dropHearAsk(field: string): void {
  dropHearLookup(field);
  if (hearAsk.peek()?.field === field) closeHearAsk();
}

export const stillHere = (ask: HearAsk): boolean => ask.author === localAuthor() && ask.chat === shownConversationId.value;

function run(ask: HearAsk): Promise<void> {
  through = true;
  try { return ask.start(); } finally { through = false; } // the start asks within its first step
}

export function closeHearAsk(): void { hearAsk.value = null; }

/** Closes the question and starts the dictation it held back. `only`: without words, and this window asks no more. */
export function dictateNow(only = false): void {
  const ask = hearAsk.peek();
  closeHearAsk();
  if (!ask || !stillHere(ask)) return;
  if (ask.why) claudeOut = true; // something else hears now: Claude Code is not tried again before it is chosen again
  if (only) recordOnly = true;
  void run(ask);
}

/** The model a download here means: the recommended one, else the first that fits. */
export function hearOffer(found: LocalSpeechModels | null | undefined): LocalSpeechOffer | undefined {
  const fits = (found?.engine.ready ? found.models : []).filter((offer) => offer.purpose === 'stt' && offer.fit !== 'too-big');
  return fits.find((offer) => offer.recommended) ?? fits[0];
}

/** A speech-to-text model on its way right now, whoever asked for it. */
export function hearPulling(pulls: Readonly<Record<string, LocalSpeechPull>>): LocalSpeechPull | undefined {
  return Object.values(pulls).find((pull) => running(pull) && localSpeechModel(pull.id)?.purpose === 'stt');
}

/** The download's text: what it brings, how far it is, or why there is none (without `id` it cannot be pressed). */
export function downloadChoice(found: LocalSpeechModels | null | undefined, blocked: string | undefined, busy: boolean, pull: LocalSpeechPull | undefined): { text: string; id?: string } {
  if (busy || pull) return { text: `${pull ? progressText(pull) : 'Downloading…'} – you can close this, it goes on.` };
  if (blocked) return { text: blocked };
  const offer = hearOffer(found);
  if (!offer) return { text: found?.engine.ready === false ? `Speech models cannot run on ${thePc}.` : `No speech model fits ${thePc}.` };
  return { id: offer.id, text: `Free, and your voice stays on ${thePc}. ${languagesText(offer.languages)}, ${Math.round(offer.downloadMb)} MB.` };
}

/** Downloads `id`; the PC then uses it by itself. Closing the question does not stop it. */
export async function pullToHear(id: string): Promise<void> {
  if (hearPull.peek().busy) return;
  hearPull.value = { busy: true };
  let error: string | undefined;
  try { await rpc.call('voice.pullLocal', { id }); } catch (cause) { error = errorText(cause); }
  await readLocalModels();
  hearPull.value = { busy: false, ...(error ? { error } : {}) };
}

/** Keeps `hears` fresh: at the start, when a login or the choice of what hears changes, and when another PC, which may hear instead, comes, goes
 *  or says something else about its hearing. Once per app start (shell/StatusLine.tsx). */
export function registerHearing(): () => void {
  watchSpeechPulls();
  const depends = computed(() => (loaded.value && can('voice.localModels')
    ? JSON.stringify([settings.value?.routing?.stt, settings.value?.voice?.localStt, accounts.value.map((account) => [account.id, account.state, account.enabled])]) : ''));
  const off = effect(() => { if (depends.value) untracked(() => { void readLocalModels(); }); });
  const others = new Map<string, string>();
  const offOthers = rpc.on('device.upserted', (device) => {
    if (device.self || device.kind !== 'pc') return;
    const now = `${device.status === 'online'} ${device.caps.hears}`;
    if (others.get(device.id) === now) return;
    others.set(device.id, now);
    if (depends.peek()) void readLocalModels();
  });
  return () => { off(); offOthers(); };
}
