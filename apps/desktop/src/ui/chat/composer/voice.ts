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
//              the recording in the same draft again once they are back and the PC's drafts are in (held-takes.ts restoreHeld); no microphone opens then.
// Owns: which conversation and take run, and for whom (their state signals: take-wait.ts; what was not heard: held-takes.ts). Never: audio
// processing or the conversation loop.

import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { batch, computed, effect, signal, untracked } from '@preact/signals';
import type { Attachment } from '../../../shared/model/chat.ts';
import { voiceSession, voiceSessions } from '../../lib/shell-state.ts';
import { liveVoice, showVoiceState } from './voice-state.ts';
import { chatTarget, checkChatTarget, resolveChat } from '../../lib/chat-target.ts';
import { conversations, loaded, shownConversationId } from '../../lib/store.ts';
import { conversationMap } from '../../lib/chat-map.ts';
import { isMeeting } from '../../../shared/model/meeting.ts';
import { liveStates } from '../../calls/call-live-store.ts';
import { can, negotiated } from '../../lib/session.ts';
import { pushToast, toastError } from '../../lib/toasts.ts';
import { checkAuthor, localAuthor } from '../../lib/draft-author.ts';
import { DictationCancelled, TakeNotTranscribed, dictation, dictationNote, recordingProblem } from '../../lib/dictation.ts';
import { heldKey } from '../../lib/take-store.ts';
import { claudeLive } from '../../settings/claude-ear.ts';
import { dropHearLookup, hearFirst } from '../../settings/hear-choice.ts';
import { draftFor, draftsSeeded, draftTarget, isBlank, updateDraft } from './draft.ts';
import { markDictated } from './draft-speech.ts';
import { insertMarked } from './draft-marks.ts';
import type { DictationTarget } from './dictation-insert.ts';
import { betterWords, keepSound, keepTake } from './draft-takes.ts';
import { placeOf, targets } from './take-targets.ts';
import { primeSpeech } from './conversation-audio.ts';
import { keepOf } from './field-words.ts';
import { flushHeld, forgetUploads, restoreHeld, swapOffers, uploadedChip } from './held-takes.ts';
import { dropChip, dropRecording, endedEarly, keptOutcome, recordingChip, recordingOnly, sayNothingHeard, type DictationOutcome, type StopDictationOptions } from './take-outcome.ts';
import { awaited, dictating, dictationStarting, setTranscribing, settleIn, stay, takes, track, transcribing, waitFor } from './take-wait.ts';
import { notStarted } from '../call/lost-pc.ts';
import { cannotSpeak } from './device-speech.ts';
import { ConversationCancelled, createBrowserConversation, type PageConversation } from './pwa-conversation.ts';

export { offerRetry, retryField, uploadedChip } from './held-takes.ts';
export { dictating, dictationStarting, transcribing } from './take-wait.ts';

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

/** Whether an agent is in the chat's running call. */
const agentIn = (conversationId: string): boolean => liveStates.peek().some((call) => call.conversationId === conversationId && call.state === 'running' && call.agents.some((agent) => agent.role === 'in' || agent.role === 'listening'));

/** Starts (or focuses) the conversation in `conversationId`; false when it could not start (shown as a toast). The iPhone Store build
 *  sends no recordings, so an agent hears the person only through a live voice there: without one it starts in a meeting alone, for
 *  the people in it (conversation-audio.ts peopleCapture), and says so when an agent is in. Call from the tap. B-081: `callId` takes that call (an agent's ring, or a call on another device);
 *  `goesOn`: the chat's call goes on in it after its live voice ended. */
export async function startVoice(conversationId: string, callId?: string, goesOn = false, chatRef?: string, roomPublished?: string): Promise<boolean> {
  if (iosStoreTextOnly()) {
    const chat = conversationMap.peek().get(conversationId);
    const meeting = chat !== undefined && isMeeting(chat.settings);
    if (!meeting || agentIn(conversationId)) toastError(new Error(meeting
      ? 'The people here hear you, the agents do not: in this app they need a live voice. You choose one in Settings › Models › Calling.'
      : 'In this app a call needs a live voice. You choose one in Settings › Models › Calling.'), 'No live voice for this call');
    if (!meeting) return false;
  }
  const target = chatTarget(conversationId), author = localAuthor();
  if (!target || (chatRef !== undefined && target.chatRef !== chatRef)) return false;
  primeSpeech();
  dropHearLookup(); // a tap on the mic still looking up what hears opens none beside the call
  if (dictating.peek() || dictationStarting.peek()) await cancelDictation(); // one microphone at a time
  if (!voiceSessions.peek().length) cannotSpeak.value = false; // 3.1.96: a new call starts without the last one's "can't speak" (Mute: call-start.ts begun)
  try {
    checkAuthor(author);
    checkChatTarget(target);
    await conversation().start(conversationId, callId, target.chatRef, roomPublished);
    return true;
  } catch (error) {
    if (!(error instanceof ConversationCancelled)) { const why = notStarted(error, goesOn); toastError(why.error, why.title, why.stays); }
    return false;
  }
}

/** Makes the conversation running in `conversationId` the listening one (the status line's Talk; opening the chat does it too). */
export function focusVoice(conversationId: string, chatRef?: string): void {
  const chat = liveVoice(conversationId, chatRef);
  if (page && chat?.chatRef && !chat.listening) void page.start(conversationId, undefined, chat.chatRef, chat.roomPublished).catch((error: unknown) => toastError(error));
}

/** B-081: a pin from the browser as a line of the voice conversation in `conversationId`; false when that chat does not talk here. */
export function addToCall(conversationId: string, text: string, chatRef?: string): boolean {
  const chat = liveVoice(conversationId, chatRef);
  return !!chat?.chatRef && !!page?.add(conversationId, text, chat.chatRef);
}

/** Ends the conversation in `conversationId` – by default the open chat's, else the listening one. */
export async function stopVoice(conversationId = voiceSession.peek()?.conversationId): Promise<void> {
  const entry = voiceSessions.peek().find((chat) => chat.conversationId === conversationId);
  page?.stop(conversationId, entry?.chatRef);
}

/** Whether the voice conversation in `conversationId` could give its call to a live voice on this device now (`patient`: not while it waits for a reply). */
export const canHandOverVoice = (conversationId: string, patient: boolean): boolean => page?.canHandOver(conversationId, patient) ?? false;

/** Ends the voice conversation in `conversationId` without leaving its call, and returns that call for the live voice that goes on with it. */
export const handOverVoice = (conversationId: string, patient: boolean): string | undefined => page?.handOver(conversationId, patient);

// ------------------------------------------------------------------ dictation

/** D13: where the caret goes after a take was inserted (the composer applies it, `seq` makes each one new). */
export const dictationCaret = signal<{ conversationId: string; chatRef?: string; caret: number; seq: number } | null>(null);
/** How the running take ends: transcribed, or kept as a recording (nothing can hear it right now). */
let take: 'take' | 'recording' | null = null;

let carets = 0;
/** The start that is opening the microphone now (null: none); a Cancel clears it, so that start no longer counts. */
let startTicket: symbol | null = null;

/** Someone else is at this page now: the takes of whoever was here end (the effect below; asked again before each start and stop, which may run inside a batch). */
function settleAuthor(): void {
  const now = untracked(localAuthor);
  if (now !== stay.author) return untracked(() => leaveTakes(now));
  // These spinners and caret positions belong to the old address. Keep the sound by reference instead.
  untracked(() => {
    const caret = dictationCaret.peek();
    if (caret?.chatRef && resolveChat(caret.chatRef)?.conversationId !== caret.conversationId) dictationCaret.value = null;
    for (const [id, { chatRef }] of targets) {
      if (!chatRef || resolveChat(chatRef)?.conversationId === id) continue;
      const ticket = awaited.get(id);
      if (ticket) { ticket.left = true; awaited.delete(id); setTranscribing(id, false); }
      takes.get(id)?.cut();
      takes.delete(id);
      retrying.delete(id);
      targets.delete(id);
      if (dictating.peek() === id) { dictating.value = null; take = null; }
      if (dictationStarting.peek() === id) { dictationStarting.value = null; startTicket = null; }
      void dictation.leave(undefined, chatRef).then(() => backAgain(now));
    }
  });
}

/**
 * Ends all that runs here for the author who left, in one step: whoever waits for a take hears `left`, the microphone closes, a voice
 * conversation stops (it would go on as the next person), and the recordings are held under their author's name.
 */
function leaveTakes(now: string): void {
  const before = stay.author;
  settleIn(now);
  for (const ticket of awaited.values()) ticket.left = true;
  awaited.clear();
  for (const waiting of takes.values()) waiting.cut();
  for (const map of [takes, retrying, targets]) map.clear();
  forgetUploads();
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
  const again = () => startDictation(conversationId, at, options), keeps = options.attach !== false || !!keepOf(conversationId);
  const asked = hearFirst(again, keeps, conversationId); if (asked) return asked; // nothing hears: what to use?
  const live = claudeLive(again, keeps, conversationId);
  const mine = Symbol(conversationId); // this start: a cancelled one's late end touches neither the spinner nor the next start's target
  const chatRef = options.attach !== false ? draftTarget(conversationId)?.chatRef : undefined;
  if (options.attach !== false && !chatRef && !conversationId.startsWith('local:')) return;
  const target = { before: draftFor(conversationId).peek().text, at: at ?? null, chatRef };
  targets.set(conversationId, target);
  startTicket = mine;
  dictationStarting.value = conversationId;
  try {
    page?.stopAll(); // one microphone at a time
    // Ended by another dictation (the feedback panel's hold-to-talk) – also one that ends while it still starts.
    let started = false;
    let overEarly = false;
    const ended = () => {
      if (!started) { overEarly = true; return; }
      settleAuthor();
      if (dictating.peek() !== conversationId || targets.get(conversationId) !== target) return;
      dictating.value = null;
      take = null;
      targets.delete(conversationId);
    };
    let lostEarly = false;
    const lost = () => {
      if (!started) { lostEarly = true; return; }
      settleAuthor();
      if (dictating.peek() !== conversationId || targets.get(conversationId) !== target) return;
      if (options.onLost) options.onLost();
      else void dictateIntoDraft();
    };
    const kind = dictationNote() && !live ? 'recording' : 'take';
    // The address is for local controls only. The held recording follows its original author and reference.
    await dictation.start(ended, { language: navigator.language, chatId: conversationId, chatRef, author: stay.author, hear: kind === 'take', ...(live ? { live } : {}), ...(options.attach === false && !keepOf(conversationId) ? {} : { owner: conversationId }) }, lost);
    settleAuthor();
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

/** Puts a take's words into the draft at the take's target; `file`: its recording (draft-takes.ts). */
function insertTake(conversationId: string, said: string, file?: string): void {
  const draft = draftFor(conversationId).peek();
  const at = placeOf(conversationId, draft.text);
  const chatRef = targets.get(conversationId)?.chatRef;
  targets.delete(conversationId);
  // A part spoken into a draft that already holds text gets a dictated span, so the agent knows what was said and what typed.
  const inserted = insertMarked(draft.text, draft.marks, at, said, file);
  updateDraft(conversationId, { text: inserted.text, marks: inserted.marks });
  markDictated(conversationId);
  if (at?.focused) dictationCaret.value = { conversationId, ...(chatRef ? { chatRef } : {}), caret: inserted.caret, seq: ++carets };
}

/**
 * Stops waiting for a chat's take that is still being transcribed: the spinner goes at once, the draft stays as it is,
 * and the text that comes later is dropped (the next take of the chat may start right away).
 */
export function cancelTranscribing(conversationId: string): void {
  settleAuthor();
  if (!awaited.delete(conversationId)) return;
  dictation.discard(conversationId, targets.get(conversationId)?.chatRef); // given up: a change of the person does not bring it back
  targets.delete(conversationId);
  setTranscribing(conversationId, false);
  takes.get(conversationId)?.cut(); // a Send waiting for this take is over now (false: it sends nothing); the next one asks again
  takes.delete(conversationId);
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
  const chatRef = targets.get(conversationId)?.chatRef;
  const { ended, end } = waitFor(conversationId, chatRef);
  const landed = (outcome: DictationOutcome) => { end(); land(outcome); return outcome; };
  let recording: Attachment | undefined;
  try {
    if (kind === 'recording') return attach || keepOf(conversationId) ? await recordingOnly(ended, author, landed) : landed(dropRecording());
    const heard = await dictation.finish(navigator.language, { chatId: conversationId, sound: options.voiceMessage || ((attach || options.sound === true) && 'quiet') }); // the language: a hint
    if (heard.sound && options.voiceMessage && !ended()) recording = await recordingChip(heard.sound, conversationId, author, chatRef);
    const how = ended();
    if (how) return await endedEarly(how, heard, author, recording, chatRef);
    if (!heard.text.trim() && !heard.kept?.length && !heard.lost) sayNothingHeard(); // no speech, too short, only the login's name
    return landed(keptOutcome(heard.text ? { text: heard.text, ...(heard.sound ? { sound: { ...heard.sound, author } } : {}), ...(recording ? { recording } : {}) } : {}, heard.kept ?? [], attach, heard.lost));
  } catch (error) {
    const how = ended();
    if (how) return await endedEarly(how, error, author, recording, chatRef);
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
  if (!recording) dropChip(result.recording, stay.author, targets.get(conversationId)?.chatRef); // something was typed meanwhile: the words join it
  const heard = result.sound && !recording ? keepSound(conversationId, result.sound) : undefined;
  if (result.text) insertTake(conversationId, result.text, heard);
  if (heard && !sending) void betterWords(conversationId, heard); // a line that goes out now is heard with its recording there
  if (recording) { updateDraft(conversationId, { attachments: [recording] }); markDictated(conversationId, recording.fileId); }
  const list = draftFor(conversationId).peek().attachments;
  const chips = (result.kept ?? []).map(uploadedChip).filter((chip) => !list.some((entry) => entry.fileId === chip.fileId));
  if (chips.length) updateDraft(conversationId, { attachments: [...list, ...chips] });
}

/**
 * Before a send (feedback FCMWNZ0H, 20.11.2026: "direkt aus der Aufnahme abschicken"): the chat's running take stops
 * and its words go into the draft; a stopped one still being heard is waited for. True when the draft now holds what
 * was said (or nothing was being said); false when the take came back as a recording, failed or was cancelled – the
 * draft then stays for the person to see.
 */
export function settleTake(conversationId: string): Promise<boolean> {
  settleAuthor();
  if (dictationStarting.peek() === conversationId) return Promise.resolve(false); // the microphone is still opening: the old draft does not go; the person sends again
  if (dictating.peek() === conversationId) return dictateIntoDraft(true);
  return takes.get(conversationId)?.done ?? Promise.resolve(!transcribing.peek().has(conversationId));
}

/** What the + turned × does now (composer/PlusCancel.tsx): its label and the cancel. */
export interface TakeCancel { label: string; run: () => void }

/** The × of `key`'s take (a chat, a draft key, a Tasks page field) while it starts, records or is transcribed (reactive). */
export function takeCancel(key: string): TakeCancel | undefined {
  const ticket = awaited.get(key), target = targets.get(key);
  if (transcribing.value.has(key)) return { label: 'Cancel transcription', run: () => { if (ticket && awaited.get(key) === ticket) cancelTranscribing(key); } };
  if (dictating.value === key || dictationStarting.value === key) return { label: 'Cancel dictation', run: () => {
    // Stop can leave the target in place while another field already owns the microphone.
    if (target && targets.get(key) === target && (dictating.peek() ?? dictationStarting.peek()) === key) void cancelDictation();
  } };
  return undefined;
}

/** Discards the running (or starting) take. */
export async function cancelDictation(): Promise<void> {
  settleAuthor();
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
  settleAuthor();
  const chatRef = draftTarget(conversationId)?.chatRef;
  if ((!chatRef && !conversationId.startsWith('local:')) || !draftFor(conversationId).peek().attachments.includes(attachment)) return;
  if (heldKey(attachment.fileId)) { flushHeld(); pushToast({ title: 'Not uploaded yet', body: 'The recording uploads once the connection is back.' }); return; }
  if (dictating.peek() === conversationId || dictationStarting.peek() === conversationId || transcribing.peek().has(conversationId)) return; // a starting microphone keeps its target; the chip stays for later
  await track(conversationId, hearAgain(conversationId, attachment, chatRef, at));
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
async function hearAgain(conversationId: string, attachment: Attachment, chatRef: string | undefined, at?: DictationTarget): Promise<boolean> {
  const { ended, end } = waitFor(conversationId, chatRef); // ended early: the late words go nowhere, the chip stays in its author's draft
  retrying.set(conversationId, attachment.fileId);
  targets.set(conversationId, { before: draftFor(conversationId).peek().text, at: at ?? null, chatRef });
  try {
    const heard = await dictation.hear(attachment.fileId, { language: navigator.language, chatId: conversationId, chatRef, author: stay.author });
    if (ended()) return false;
    if (!draftFor(conversationId).peek().attachments.some((entry) => entry.fileId === attachment.fileId)) { targets.delete(conversationId); return false; } // its chip was removed: nobody wants the words
    if (!heard.text.trim()) { targets.delete(conversationId); pushToast({ title: 'Nothing heard in the recording' }); return false; }
    const kept = keepTake(conversationId, attachment);
    insertTake(conversationId, heard.text, kept);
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

const addresses = computed(() => JSON.stringify(conversations.value.map(({ id, chatRef }) => [id, chatRef])));
effect(() => { localAuthor(); void addresses.value; settleAuthor(); });

if (typeof window !== 'undefined') {
  // Known fields recover offline. Look again for untouched ones when this connection's drafts arrive.
  effect(() => {
    if (!loaded.value) return;
    void draftsSeeded.value;
    settleAuthor();
    void addresses.value;
    void negotiated.value;
    localAuthor();
    untracked(() => { void restoreHeld(); });
  });
}
