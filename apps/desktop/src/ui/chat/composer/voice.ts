// Voice conversation and dictation – one path on the desktop window and the phone.
//   voice:     the page conversation (pwa-conversation.ts, shared/voice/conversation.ts): up to three chats share one
//              microphone; the chat started, focused or on screen last listens.
//   dictation: lib/dictation.ts records and uploads, the runtime transcribes; the text goes into the draft where the
//              caret was at the mic press (take-targets.ts), its marks hidden beside it (draft-marks.ts) and its sound
//              kept for better words and for the line (draft-takes.ts, 2.1.114). Unheard
//              pieces become audio chips ("Transcribe again"), or a toast in a field without chips (offerRetry).
//              Send while dictating waits for the take's text (settleTake); in an empty draft the recording goes with it: a
//              voice message (wish 18.12.2026), to people and agents alike (owner 20.12.2026) – an agent whose model hears
//              gets the sound beside its words, one that cannot gets them heard again with the tags (runtime voice/retake.ts).
//              A dictation ends every conversation.
//   author:    16.1.20 (24.12.2026): a take belongs to whoever recorded it. When the person at this page changes, whatever still
//              runs ends and is held for its author (leaveTakes): no words, chip or toast of it reach the next person. Its author finds
//              the recording in the same draft again once they are back and the PC's drafts are in (restoreHeld); no microphone opens then.
// Owns: which conversation and take run, for whom, and their state signals. Never: audio processing or the conversation loop.

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { batch, effect, signal, untracked } from '@preact/signals';
import type { Attachment } from '../../../shared/model/chat.ts';
import type { FileRef } from '../../../shared/model/system.ts';
import { voiceSession, voiceSessions } from '../../lib/shell-state.ts';
import { showVoiceState } from './voice-state.ts';
import { loaded, shownConversationId } from '../../lib/store.ts';
import { can } from '../../lib/session.ts';
import { dismissToastsWhere, pushToast, toastError, toasts, type Toast } from '../../lib/toasts.ts';
import { toAttachment, uploadRef } from '../../lib/files.ts';
import { authorConnected, checkAuthor, localAuthor } from '../../lib/draft-author.ts';
import { DictationCancelled, TakeNotTranscribed, dictation, dictationNote, recordingProblem } from '../../lib/dictation.ts';
import { heldAttachment, heldKey, HELD_PREFIX, takeStore, type HeldTake } from '../../lib/take-store.ts';
import type { MarkedText } from '../../../shared/voice/marks.ts';
import { draftFor, draftsReady, draftsSeeded, isBlank, saveDraftLocally, updateDraft } from './draft.ts';
import { markDictated } from './draft-speech.ts';
import { insertMarked } from './draft-marks.ts';
import type { DictationTarget } from './dictation-insert.ts';
import { betterWords, keepSound, keepTake } from './draft-takes.ts';
import { placeOf, targets } from './take-targets.ts';
import { primeSpeech } from './conversation-audio.ts';
import { fieldTake, keepOf } from './field-words.ts';
import { dropChip, dropRecording, endedEarly, keptOutcome, recordingChip, recordingOnly, sayNothingHeard, type DictationOutcome, type TakeEnd } from './take-outcome.ts';
import { setCallMuted } from '../call/mute.ts';
import { cannotSpeak } from './device-speech.ts';
import { ConversationCancelled, createBrowserConversation, type PageConversation } from './pwa-conversation.ts';

/** "Start conversation" is offered: this connection may transcribe and send, and this page can record (reactive). */
export function conversationAvailable(): boolean {
  return can('voice.transcribe') && can('messages.send') && can('files.upload') && can('chats.get') && !recordingProblem();
}

let page: PageConversation | null = null;

/** The page conversation, made on first use; from then on opening a talking chat makes it the listening one. */
function conversation(): PageConversation {
  if (page) return page;
  const made = createBrowserConversation(showVoiceState);
  page = made;
  effect(() => {
    const open = shownConversationId.value;
    if (open) focusVoice(open);
  });
  return made;
}

/** Starts (or focuses) the conversation in `conversationId`; false when it could not start (shown as a toast; always in the iPhone
 *  Store build, which has no voice). Call from the tap. B-081: `callId` takes that call (an agent's ring, or a call on another device). */
export async function startVoice(conversationId: string, callId?: string): Promise<boolean> {
  if (iosStoreTextOnly()) return false;
  primeSpeech();
  if (dictating.peek() || dictationStarting.peek()) await cancelDictation(); // one microphone at a time
  if (!voiceSessions.peek().length) { setCallMuted(false); cannotSpeak.value = false; } // B-085: a new call starts unmuted, however the last one ended; 3.1.96: and without the last one's "can't speak"
  try {
    await conversation().start(conversationId, callId);
    return true;
  } catch (error) {
    if (!(error instanceof ConversationCancelled)) toastError(error, 'Conversation could not start');
    return false;
  }
}

/** Makes the conversation running in `conversationId` the listening one (the status line's Talk; opening the chat does it too). */
export function focusVoice(conversationId: string): void {
  const chat = voiceSessions.peek().find((entry) => entry.conversationId === conversationId);
  if (page && chat && !chat.listening) void page.start(conversationId).catch((error: unknown) => toastError(error));
}

/** B-081: a pin from the browser as a line of the voice conversation in `conversationId`; false when that chat does not talk here. */
export function addToCall(conversationId: string, text: string): boolean {
  return page?.add(conversationId, text) ?? false;
}

/** Ends the conversation in `conversationId` – by default the open chat's, else the listening one. */
export async function stopVoice(conversationId = voiceSession.peek()?.conversationId): Promise<void> {
  page?.stop(conversationId);
}

// ------------------------------------------------------------------ dictation

/** Conversation id whose composer is currently dictating (one microphone at a time). */
export const dictating = signal<string | null>(null);
/** D13: the chat whose dictation is starting (tap → microphone open): its mic button shows it at once; a second tap starts nothing. */
export const dictationStarting = signal<string | null>(null);
/** D13: where the caret goes after a take was inserted (the composer applies it, `seq` makes each one new). */
export const dictationCaret = signal<{ conversationId: string; caret: number; seq: number } | null>(null);
/** How the running take ends: transcribed, or kept as a recording (nothing can hear it right now). */
let take: 'take' | 'recording' | null = null;

let carets = 0;
/** The start that is opening the microphone now (null: none); a Cancel clears it, so that start no longer counts. */
let startTicket: symbol | null = null;

/** Who is at this page, since when, and whether their held pieces are chips of their drafts again. */
let stay = { author: untracked(localAuthor), since: Date.now(), restored: false };

/** Someone else is at this page now: the takes of whoever was here end (the effect below; asked again before each start and stop, which may run inside a batch). */
function settleAuthor(): void {
  const now = untracked(localAuthor);
  if (now !== stay.author) untracked(() => leaveTakes(now));
}

/**
 * Ends all that runs here for the author who left, in one step: whoever waits for a take hears `left`, the microphone closes, a voice
 * conversation stops (it would go on as the next person), and the recordings are held under their author's name.
 */
function leaveTakes(now: string): void {
  const before = stay.author;
  stay = { author: now, since: Date.now(), restored: false };
  for (const ticket of awaited.values()) ticket.left = true;
  awaited.clear();
  for (const waiting of takes.values()) waiting.cut();
  for (const map of [takes, retrying, targets, uploadedHeld, uploadedRefs]) map.clear();
  take = null;
  startTicket = null;
  batch(() => {
    dictating.value = null;
    dictationStarting.value = null;
    dictationCaret.value = null;
    transcribing.value = new Set();
    page?.stopAll();
    swapOffers(before, now);
  });
  void dictation.leave().then(() => backAgain(before));
}

/** Recordings of `author` were held just now: they are chips again at once when that person is at this page (again). */
function backAgain(author: string): void {
  if (author === stay.author) void restoreHeld();
}

/**
 * Starts dictation into `conversationId`'s draft. `at`: the field's caret/selection now (read in
 * the mic's pointer-down, before focus could move); without it the text is appended at Stop. B-082: `attach: false`
 * (a field without chips): a piece held while the link is down is offered as a toast once uploaded, not as a chip; a field whose
 * line keeps recordings (field-words.ts keepOf) owns its held pieces, so they find it after a restart.
 */
export async function startDictation(conversationId: string, at?: DictationTarget, options: StopDictationOptions & { onLost?: () => void } = {}): Promise<void> {
  settleAuthor();
  // A take of this chat still being transcribed comes first: its text lands in the draft before a new one (the iPhone Store build has no dictation).
  if (iosStoreTextOnly() || dictating.value || dictationStarting.value || transcribing.value.has(conversationId)) return;
  const mine = Symbol(conversationId); // this start: a cancelled one's late end touches neither the spinner nor the next start's target
  startTicket = mine;
  dictationStarting.value = conversationId;
  try {
    page?.stopAll(); // one microphone at a time
    // Ended by another dictation (the feedback panel's hold-to-talk) – also one that ends while it still starts.
    let started = false;
    let overEarly = false;
    const ended = () => {
      if (!started) { overEarly = true; return; }
      if (dictating.peek() !== conversationId) return;
      dictating.value = null;
      take = null;
      targets.delete(conversationId);
    };
    let lostEarly = false;
    const lost = () => {
      if (!started) { lostEarly = true; return; }
      if (dictating.peek() !== conversationId) return;
      if (options.onLost) options.onLost();
      else void dictateIntoDraft();
    };
    const kind = dictationNote() ? 'recording' : 'take';
    targets.set(conversationId, { before: draftFor(conversationId).peek().text, at: at ?? null });
    // B-082: pieces are heard while recording (the language and chat as hints), held ones belong to this draft – and all of them to who records now.
    await dictation.start(ended, { language: navigator.language, chatId: conversationId, author: stay.author, hear: kind === 'take', ...(options.attach === false && !keepOf(conversationId) ? {} : { owner: conversationId }) }, lost);
    if (startTicket !== mine) return; // cancelled, or its author left, while the microphone opened
    started = true;
    if (overEarly) { targets.delete(conversationId); return; }
    take = kind;
    dictating.value = conversationId;
    if (lostEarly) lost();
  } catch (error) {
    if (startTicket === mine && dictating.peek() !== conversationId) targets.delete(conversationId);
    if (startTicket === mine && !(error instanceof DictationCancelled)) toastError(error, 'Microphone unavailable');
  } finally {
    if (startTicket === mine) { startTicket = null; dictationStarting.value = null; }
  }
}

/** Puts a take's text (its marks beside it, hidden) into the draft at the take's target; `file`: its recording (draft-takes.ts). */
function insertTake(conversationId: string, piece: MarkedText, file?: string): void {
  const draft = draftFor(conversationId).peek();
  const at = placeOf(conversationId, draft.text);
  targets.delete(conversationId);
  // A part spoken into a draft that already holds text gets a dictated span, so the agent knows what was said and what typed.
  const inserted = insertMarked(draft.text, draft.marks, at, piece, file);
  updateDraft(conversationId, { text: inserted.text, marks: inserted.marks });
  markDictated(conversationId);
  if (at?.focused) dictationCaret.value = { conversationId, caret: inserted.caret, seq: ++carets };
}

/** Chats whose stopped dictation is still being uploaded or transcribed (seconds on a phone). */
export const transcribing = signal<ReadonlySet<string>>(new Set());

/** One wait for a stopped take or a retry: `left` – its author is not at this page any more; `done` – it was handed over. */
interface Ticket { left?: true; done?: true }
/** Feedback 08604667 (18.11.2026, "kein abbrechen button beim transkribiren"): the stopped take each chat waits for. */
const awaited = new Map<string, Ticket>();

/**
 * Stops waiting for a chat's take that is still being transcribed: the spinner goes at once, the draft stays as it is,
 * and the text that comes later is dropped (the next take of the chat may start right away).
 */
export function cancelTranscribing(conversationId: string): void {
  if (!awaited.delete(conversationId)) return;
  dictation.discard(conversationId); // given up: a change of the person does not bring it back
  targets.delete(conversationId);
  setTranscribing(conversationId, false);
  takes.get(conversationId)?.cut(); // a Send waiting for this take is over now (false: it sends nothing); the next one asks again
  takes.delete(conversationId);
}

function setTranscribing(conversationId: string, on: boolean): void {
  const next = new Set(transcribing.value);
  if (on) next.add(conversationId); else next.delete(conversationId);
  transcribing.value = next;
}

/** `key` waits for a take from now on, its spinner running. `ended`: how that ended early, if it did – the × (cancelTranscribing) or its author left; `end` stops the spinner, unless ended. */
function waitFor(key: string): { ended: () => TakeEnd | undefined; end: () => void } {
  const ticket: Ticket = {};
  awaited.set(key, ticket);
  setTranscribing(key, true);
  return {
    ended: () => (ticket.left ? 'left' : ticket.done || awaited.get(key) === ticket ? undefined : 'cancelled'),
    end: () => { if (awaited.get(key) === ticket) { ticket.done = true; awaited.delete(key); setTranscribing(key, false); } },
  };
}

export interface StopDictationOptions {
  /** false: the field cannot take an attachment – unheard pieces come back in `kept` for a toast, not as chips. */
  attach?: boolean;
  /** The take goes out as a voice message: `recording` holds all of it, when every word was heard (`sound` otherwise). */
  voiceMessage?: boolean;
  /** 2.1.114: the caller keeps the take's sound (`sound`) although it takes no attachment: the Tasks line. */
  sound?: boolean;
}

/** Stops dictation: the transcript text, unheard pieces as audio chips, or a failure; {} when nothing was heard (and a toast says so). */
export function stopDictation(options: StopDictationOptions = {}): Promise<DictationOutcome> {
  return stopInto(() => undefined, options);
}

/**
 * stopDictation whose outcome goes to `land` in the same step as the last look at who is here: nothing can come between, so a
 * take whose author left or that was cancelled never lands (take-outcome.ts endedEarly: `failed`, so Send leaves the draft alone).
 */
async function stopInto(land: (outcome: DictationOutcome) => void, options: StopDictationOptions): Promise<DictationOutcome> {
  settleAuthor();
  const attach = options.attach !== false;
  const conversationId = dictating.value;
  if (!conversationId) return {};
  // Something that can hear now (a model download finished meanwhile) still turns this take into text.
  const kind = take === 'recording' && !dictationNote() ? 'take' : take;
  const { author } = stay;
  dictating.value = null;
  take = null;
  const { ended, end } = waitFor(conversationId);
  const landed = (outcome: DictationOutcome) => { end(); land(outcome); return outcome; };
  let recording: Attachment | undefined;
  try {
    if (kind === 'recording') return attach || keepOf(conversationId) ? await recordingOnly(ended, author, landed) : landed(dropRecording());
    const heard = await dictation.finish(navigator.language, { chatId: conversationId, sound: options.voiceMessage || ((attach || options.sound === true) && 'quiet') }); // the language: a hint
    if (heard.sound && options.voiceMessage && !ended()) recording = await recordingChip(heard.sound, conversationId, author);
    const how = ended();
    if (how) return await endedEarly(how, heard, author, recording);
    if (!heard.text.trim() && !heard.kept?.length && !heard.lost) sayNothingHeard(); // no speech, too short, only the login's name
    return landed(keptOutcome(heard.text ? { text: heard.text, ...(heard.marks ? { marks: heard.marks } : {}), ...(heard.sound ? { sound: heard.sound } : {}), ...(recording ? { recording } : {}) } : {}, heard.kept ?? [], attach, heard.lost));
  } catch (error) {
    const how = ended();
    if (how) return await endedEarly(how, error, author, recording);
    // Pieces worth keeping come back as recordings when their transcription failed.
    if (error instanceof TakeNotTranscribed && error.kept.length) return landed(keptOutcome({}, error.kept, attach, error.lost));
    toastError(error, 'Dictation failed');
    return { failed: true };
  } finally {
    end();
    if (ended() === 'left') backAgain(author);
  }
}

/**
 * Stops the composer's dictation into its chat's draft: the text at the take's target (D13: the caret or selection when
 * the mic was pressed, moved along edits; appended without one), a recording attached. True when the draft now holds what
 * was said (its text, or nothing was heard); false when the take came back as a recording or failed – Send then leaves
 * the draft for the person to check. `sending`: Send itself ends it – alone in the draft, it goes out as a voice message.
 */
export function dictateIntoDraft(sending = false): Promise<boolean> {
  settleAuthor();
  const conversationId = dictating.value;
  if (!conversationId) return Promise.resolve(true);
  return track(conversationId, takeIntoDraft(conversationId, sending));
}

const alone = (conversationId: string): boolean => isBlank(draftFor(conversationId).peek());

async function takeIntoDraft(conversationId: string, sending: boolean): Promise<boolean> {
  const own = targets.get(conversationId); // this take's place: a cancelled one's late end must not delete the next take's
  const result = await stopInto((outcome) => landInDraft(conversationId, sending, outcome), { voiceMessage: sending && alone(conversationId) });
  if (targets.get(conversationId) === own) targets.delete(conversationId);
  return !result.kept?.length && !result.failed && !result.lost; // a lost piece holds this Send, too
}

/** A take's outcome goes into its author's draft: the words at their place, the recording or the unheard pieces as chips. */
function landInDraft(conversationId: string, sending: boolean, result: DictationOutcome): void {
  const recording = alone(conversationId) ? result.recording : undefined;
  if (!recording) dropChip(result.recording, stay.author); // something was typed meanwhile: the words join it
  const heard = result.sound && !recording ? keepSound(conversationId, result.sound) : undefined;
  if (result.text) insertTake(conversationId, { text: result.text, ...(result.marks ? { marks: result.marks } : {}) }, heard);
  if (heard && !sending) void betterWords(conversationId, heard); // a line that goes out now is heard with its recording there
  if (recording) { updateDraft(conversationId, { attachments: [recording] }); markDictated(conversationId, recording.fileId); }
  const list = draftFor(conversationId).peek().attachments;
  const chips = (result.kept ?? []).map(uploadedChip).filter((chip) => !list.some((entry) => entry.fileId === chip.fileId));
  if (chips.length) updateDraft(conversationId, { attachments: [...list, ...chips] });
}

/** Feedback FCMWNZ0H/FCMWNSOZ (20.11.2026): per chat, the take on its way into the draft (true: its words are in). */
const takes = new Map<string, { done: Promise<boolean>; cut: () => void }>();

/** The take as a Send waits for it: `cut` (the cancel) ends the waiting as false, whenever the recognizer answers. */
function track(conversationId: string, take: Promise<boolean>): Promise<boolean> {
  let cut = () => undefined as void;
  const done = new Promise<boolean>((resolve, reject) => { cut = () => resolve(false); take.then(resolve, reject); });
  const entry = { done, cut };
  takes.set(conversationId, entry);
  const forget = () => { if (takes.get(conversationId) === entry) takes.delete(conversationId); };
  done.then(forget, forget);
  return done;
}

/**
 * Before a send (feedback FCMWNZ0H, 20.11.2026: "direkt aus der Aufnahme abschicken"): the chat's running take stops
 * and its words go into the draft; a stopped one still being heard is waited for. True when the draft now holds what
 * was said (or nothing was being said); false when the take came back as a recording, failed or was cancelled – the
 * draft then stays for the person to see.
 */
export function settleTake(conversationId: string): Promise<boolean> {
  if (dictationStarting.peek() === conversationId) return Promise.resolve(false); // the microphone is still opening: the old draft does not go; the person sends again
  if (dictating.peek() === conversationId) return dictateIntoDraft(true);
  return takes.get(conversationId)?.done ?? Promise.resolve(!transcribing.peek().has(conversationId));
}

/** What the + turned × does now (composer/PlusCancel.tsx): its label and the cancel. */
export interface TakeCancel { label: string; run: () => void }

/** The × of `key`'s take (a chat, a draft key, a Tasks page field) while it starts, records or is transcribed (reactive). */
export function takeCancel(key: string): TakeCancel | undefined {
  if (transcribing.value.has(key)) return { label: 'Cancel transcription', run: () => cancelTranscribing(key) };
  if (dictating.value === key || dictationStarting.value === key) return { label: 'Cancel dictation', run: () => void cancelDictation() };
  return undefined;
}

/** Discards the running (or starting) take. */
export async function cancelDictation(): Promise<void> {
  const conversationId = dictating.value ?? dictationStarting.value;
  if (!conversationId) return;
  targets.delete(conversationId);
  dictating.value = null;
  take = null;
  startTicket = null;
  dictationStarting.value = null; // freed at once: the next start may open its own microphone
  dictation.cancel(); // a start still opening the microphone gives up, too
}

// ------------------------------------------------------------------ kept takes (B-082: nothing is lost)

/**
 * "Transcribe again" on a draft's audio chip: hears the file again, puts its text at `at` (the field's caret when the
 * chip was clicked; appended without it) and the chip goes. A held chip (not uploaded yet) tries its upload first.
 */
export async function retryTake(conversationId: string, attachment: Attachment, at?: DictationTarget): Promise<void> {
  if (heldKey(attachment.fileId)) { flushHeld(); pushToast({ title: 'Not uploaded yet', body: 'The recording uploads once the connection is back.' }); return; }
  if (dictating.peek() === conversationId || dictationStarting.peek() === conversationId || transcribing.peek().has(conversationId)) return; // a starting microphone keeps its target; the chip stays for later
  await track(conversationId, hearAgain(conversationId, attachment, at));
}

/** The chat's running retry (chat → the chip being heard again). */
const retrying = new Map<string, string>();

/** The chip `fileId` was removed: its retry is retired at once (spinner gone, late words dropped, a waiting Send not sent). */
export function dropRetry(conversationId: string, fileId: string): void {
  if (retrying.get(conversationId) !== fileId) return;
  retrying.delete(conversationId);
  cancelTranscribing(conversationId);
}

/** retryTake's hearing; true when the words replaced the chip (a Send waiting for it sends them). */
async function hearAgain(conversationId: string, attachment: Attachment, at?: DictationTarget): Promise<boolean> {
  const { ended, end } = waitFor(conversationId); // ended early: the late words go nowhere, the chip stays in its author's draft
  retrying.set(conversationId, attachment.fileId);
  targets.set(conversationId, { before: draftFor(conversationId).peek().text, at: at ?? null });
  try {
    const heard = await dictation.hear(attachment.fileId, { language: navigator.language, chatId: conversationId, author: stay.author });
    if (ended()) return false;
    if (!draftFor(conversationId).peek().attachments.some((entry) => entry.fileId === attachment.fileId)) { targets.delete(conversationId); return false; } // its chip was removed: nobody wants the words
    if (!heard.text.trim()) { targets.delete(conversationId); pushToast({ title: 'Nothing heard in the recording' }); return false; }
    const kept = keepTake(conversationId, attachment);
    insertTake(conversationId, heard, kept);
    updateDraft(conversationId, { attachments: draftFor(conversationId).peek().attachments.filter((entry) => entry.fileId !== attachment.fileId) });
    void betterWords(conversationId, kept);
    return true;
  } catch (error) {
    if (ended()) return false;
    targets.delete(conversationId);
    toastError(error, 'Dictation not transcribed');
    return false;
  } finally {
    if (!ended()) retrying.delete(conversationId);
    end();
  }
}

/** The kept recordings' toasts: they stay, and one may hold words, so each shows only while its author is at this page. */
const OFFER = 'dictation-kept';
type Offer = Omit<Toast, 'id'>;
const away = new Map<string, Offer[]>();

function sayKept(toast: Offer, author = stay.author): void {
  const offer = { ...toast, tag: OFFER };
  if (author === stay.author) pushToast(offer, 0);
  else away.set(author, [...(away.get(author) ?? []), offer]);
}

/** The toasts of `before` wait for them; those of `now` are there again. */
function swapOffers(before: string, now: string): void {
  const open = toasts.peek().filter((toast) => toast.tag === OFFER).map(({ id: _id, ...offer }) => offer);
  dismissToastsWhere((toast) => toast.tag === OFFER);
  if (open.length) away.set(before, [...(away.get(before) ?? []), ...open]);
  const waiting = away.get(now) ?? [];
  away.delete(now);
  for (const offer of waiting) pushToast(offer, 0);
}

/** A field without chips (the Tasks page): a kept recording as a lasting toast whose "Transcribe again" gives `onText` its words;
 *  `key`: the field's – while they are heard it shows so (its + an ×) and an Add waits for them (field-words.ts); `author`: whose recording it is. */
export function offerRetry(attachment: Attachment, onText: (text: string) => void, error?: string, key?: string, author?: string): void {
  const held = heldKey(attachment.fileId) !== undefined;
  if (held) heldFields.set(heldKey(attachment.fileId) as string, { onText, ...(key ? { key } : {}) }); // its words still go to this field once uploaded
  const run = () => retryField(attachment, onText, key);
  // `action`: the toast's button (lib/toasts.ts) – a held recording has none until it is uploaded.
  const toast = { title: 'Dictation not transcribed', tone: 'error' as const, body: `${error ? `${error} ` : ''}${held ? 'The recording waits in this page.' : 'The recording is kept.'}`, ...(held ? {} : { action: { label: 'Transcribe again', run } }) };
  sayKept(toast, author);
}

/** Hears a field's kept recording again: its words go to `onText` (or the Add that waits), and it leaves the line that kept it. */
export function retryField(attachment: Attachment, onText: (text: string) => void, key?: string): void {
  const free = key !== undefined && dictating.peek() !== key && !transcribing.peek().has(key); // a take of its own runs: the retry stays apart
  const words = hearKept(attachment, onText, free ? key : undefined).then((said) => { if (said) keepOf(key)?.drop(attachment.fileId); return said; });
  if (free) void fieldTake(key, words, onText); else void words.then((said) => { if (said) onText(said); });
}

/** Held pieces uploaded before their chip reached the draft (the take was still running or finishing): their uploads. */
const uploadedHeld = new Map<string, Attachment>();
/** Held pieces on the PC already whose bytes stay here a while longer (landHeld): the next round does not upload them again. */
const uploadedRefs = new Map<string, FileRef>();
/** Held pieces whose uploaded file a draft or field has: it never gets one twice, also when the person removed or sent it since. */
const handed = new Set<string>();
/** A held piece of a field without chips (offerRetry): where its words go (and that field's key). */
const heldFields = new Map<string, { onText: (text: string) => void; key?: string }>();

/** The toast's "Transcribe again": the words ('' when none); `key` marks the field as transcribing, so its × can drop them. */
async function hearKept(attachment: Attachment, onText: (text: string) => void, key?: string): Promise<string> {
  const { author } = stay;
  const wait = key ? waitFor(key) : undefined;
  const ended = (): TakeEnd | undefined => (wait ? wait.ended() : author === stay.author ? undefined : 'left');
  try {
    const heard = await dictation.hear(attachment.fileId, { language: navigator.language, author });
    if (!ended()) {
      if (!heard.text.trim()) pushToast({ title: 'Nothing heard in the recording' });
      return heard.text.trim();
    }
  } catch (failed) {
    if (!ended()) offerRetry(attachment, onText, failed instanceof Error ? failed.message : undefined, key);
  } finally {
    wait?.end();
  }
  if (ended() === 'left') offerRetry(attachment, onText, undefined, key, author); // its author finds the offer again
  return '';
}

/** A kept piece's chip as it goes into the draft: the uploaded file when its held piece was uploaded meanwhile. */
export function uploadedChip(attachment: Attachment): Attachment {
  const key = heldKey(attachment.fileId);
  const uploaded = key ? uploadedHeld.get(key) : undefined;
  if (!key || !uploaded) return attachment;
  uploadedHeld.delete(key);
  handed.add(key);
  flushHeld(); // its bytes waited for this
  return uploaded;
}

/** A take of `key` records or is still being heard: it hands its own pieces over when it ends. */
const busy = (key: string): boolean => dictating.peek() === key || transcribing.peek().has(key);

/** Uploads the pieces this person's page held while the link was down; each one's chip becomes the uploaded file (a field's: a toast, and a chip where its line keeps it). */
function flushHeld(): void {
  const { author } = stay;
  const upload = async (blob: Blob, name: string, _owner: string | undefined, key: string): Promise<FileRef> => {
    const known = uploadedRefs.get(key);
    if (known) return known;
    const ref = await uploadRef(blob, name, undefined, undefined, { beforeCall: () => checkAuthor(author) });
    if (author === stay.author) uploadedRefs.set(key, ref);
    return ref;
  };
  void takeStore.flush(upload, landHeld, () => authorConnected() && draftsSeeded.peek());
}

/** A held piece is on the PC: false keeps its bytes on this device, because its take still runs or this device has not saved its draft yet. */
async function landHeld(held: HeldTake, ref: FileRef): Promise<boolean> {
  const attachment = toAttachment(ref);
  const line = keepOf(held.owner);
  const landed = !held.owner || line ? landInField(held, attachment, line) : await landAsChip(held, held.owner, attachment);
  if (landed) uploadedRefs.delete(held.key);
  return landed;
}

function landInField(held: HeldTake, attachment: Attachment, line: ReturnType<typeof keepOf>): boolean {
  if (handed.has(held.key)) return true;
  line?.add(attachment);
  if (held.owner && busy(held.owner)) { uploadedHeld.set(held.key, attachment); return false; } // its Stop offers it
  handed.add(held.key);
  const field = heldFields.get(held.key);
  heldFields.delete(held.key);
  if (line && dictationNote()) return true; // nothing here can hear it: the chip says enough
  offerRetry(attachment, field?.onText ?? line?.say ?? ((text) => sayKept({ title: 'Dictation', body: text })), undefined, field?.key ?? held.owner);
  return true;
}

async function landAsChip(held: HeldTake, owner: string, attachment: Attachment): Promise<boolean> {
  const id = HELD_PREFIX + held.key;
  const list = draftFor(owner).peek().attachments;
  const there = list.some((entry) => entry.fileId === attachment.fileId);
  if (list.some((entry) => entry.fileId === id)) {
    updateDraft(owner, { attachments: there ? list.filter((entry) => entry.fileId !== id) : list.map((entry) => (entry.fileId === id ? attachment : entry)) });
  } else if (handed.has(held.key)) {
    if (!there) return true; // removed or sent since
  } else {
    if (busy(owner)) { uploadedHeld.set(held.key, attachment); return false; } // no chip yet: landInDraft puts the uploaded file in (uploadedChip)
    if (!there) updateDraft(owner, { attachments: [...list, attachment] });
  }
  handed.add(held.key);
  return owner.startsWith('local:') || saveDraftLocally(owner);
}

/** The held pieces of whoever is here are chips of their drafts again (after a reload, or once that person is back), then they upload. */
async function restoreHeld(): Promise<void> {
  const here = stay;
  for (let ready = draftsReady(); ;) {
    await ready;
    if (ready === draftsReady()) break;
    ready = draftsReady(); // another person's drafts are being read since
  }
  const list = await takeStore.list();
  if (here !== stay || !draftsSeeded.peek()) return; // the effect below asks again
  here.restored = true;
  for (const held of list) {
    if (!held.owner || keepOf(held.owner) || handed.has(held.key)) continue; // a line's piece joins it once uploaded
    if (held.at > here.since && busy(held.owner)) continue; // the running take's own: it puts them in
    const { attachments } = draftFor(held.owner).peek();
    if (!attachments.some((entry) => entry.fileId === HELD_PREFIX + held.key)) updateDraft(held.owner, { attachments: [...attachments, heldAttachment(held)] });
  }
  flushHeld();
}

effect(() => { localAuthor(); settleAuthor(); });

if (typeof window !== 'undefined') {
  // Only once the PC's drafts came over this connection (draft.ts draftsSeeded): a chip put in earlier would make a draft nobody
  // touched newer than the PC's, and overwrite its text. Until then the pieces stay stored. No recording ever starts here.
  effect(() => {
    if (!loaded.value || !draftsSeeded.value) return;
    settleAuthor();
    untracked(() => { if (stay.restored) flushHeld(); else void restoreHeld(); });
  });
}
