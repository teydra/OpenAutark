// The voice conversation's shapes and pure helpers (conversation.ts holds the loop and re-exports these): the views the
// page shows, the runtime surface and the injected platform, a talking chat's state, the limits, and how a spoken line
// is marked, an answer made speakable, a take told apart from others' words (echoOf) and what a talking chat's fields
// say (who reads).
// Owns: these shapes and helpers. Never: state of its own, timers or platform globals.

import type { EventMap } from '../api/events.ts';
import type { MethodName, ParamsOf, ResultOf } from '../api/methods.ts';
import type { Topic } from '../api/protocol.ts';
import { HUMAN_ID } from '../ids.ts';
import { callDevices, callHolder, type CallRecord } from '../model/call.ts';
import type { Attachment, Message, SpeechMeta } from '../model/chat.ts';
import { AUDIENCE_CHANGED } from '../model/room-visibility.ts';
import { samePhone } from '../model/same-phone.ts';
import { redactText } from '../secrets/redact-text.ts';
import { linkWords } from '../text/clean.ts';

/** One voice keeps its original target across captures, uploads and reconnects. */
export interface VoiceSource { id: string; conversationId: string; chatRef?: string; roomPublished?: string }

/** Wire address only; unbound consumers retain their original contract. */
export function voiceAddress({ conversationId, chatRef, roomPublished }: VoiceSource): Omit<VoiceSource, 'id'> {
  return { conversationId, ...(chatRef !== undefined ? { chatRef } : {}), ...(roomPublished !== undefined ? { roomPublished } : {}) };
}

/** A target no longer matches. Neither a call-less conversation nor an audio fallback can safely continue. */
export class VoiceTargetChanged extends Error {
  constructor(reason?: 'audience') { super(reason === 'audience' ? AUDIENCE_CHANGED : 'Waiting for this chat to reconnect.'); }
}

/** What the microphone does: the listening chat and its state ('speaking' while any reply is read). */
export interface VoiceSessionView extends VoiceSource {
  status: 'starting' | 'listening' | 'transcribing' | 'responding' | 'speaking';
  hint?: string;
}

/** One talking chat (the listening one first). */
export interface VoiceSessionEntry extends VoiceSessionView {
  listening: boolean;
  /** Replies of this chat waiting to be read aloud. */
  queued?: number;
  /** The last line went to the chat as its recording, and no words came out of it there either. */
  unheard?: boolean;
}

/** The runtime surface a conversation needs (the app's rpc). */
export interface ConversationRpc {
  call<M extends MethodName>(method: M, params?: ParamsOf<M>, timeoutMs?: number, source?: VoiceSource): Promise<ResultOf<M>>;
  on<E extends 'message.created' | 'message.updated' | 'calls.live'>(event: E, listener: (data: EventMap[E]) => void): () => void;
  /** Holds the topic until the returned release is called. */
  subscribe(topic: Topic): Promise<() => void>;
}

export interface VoiceSessionsDeps {
  rpc: ConversationRpc;
  /** The microphone's view (null: no chat talks), why a chat ended, and every talking chat. */
  publish(mic: VoiceSessionView | null, error: string | undefined, chats: VoiceSessionEntry[]): void;
  /** Read `text` aloud, then call spokenDone(micId). */
  speak(micId: string, text: string, guest?: () => GuestLine | undefined): void;
  /** Stop reading now. */
  silence(): void;
  newId(): string;
  /** Runs `fn` once after `ms`; returns its cancel. */
  after(ms: number, fn: () => void): () => void;
  /** The transcription's language hint (the device's language). */
  language?(): string | undefined;
  /** B-081: an agent's name, said in front of its line when the speaker changes (one reading voice for every agent). */
  nameOf?(agentId: string): string | undefined;
  replyTimeoutMs?: number;
  /** Owner 19.11.2026: what this device shows on the chat's call (its camera, its screen, a cut-out) – it goes with the line. */
  shown?(conversationId: string, chatRef?: string): Promise<Attachment[]>;
  /** Meetings v2: the chat call's live voice arrives here from another person's PC: its agent lines are not read again. */
  voicedElsewhere?(conversationId: string): boolean;
  /** Another device of the person took the sound; the call keeps this one as a quiet leg. */
  takenOver?(conversationId: string, callId: string): void;
}

/** One talking chat inside the loop (conversation.ts VoiceSessions). */
export interface TalkingChat extends VoiceSource {
  title: string;
  starting: boolean;
  sentSeq: number | null;
  awaiting: boolean;
  sending: boolean;
  pending: string;
  spoken: Set<string>;
  /** This device's call in the chat (calls.start), when the page may start calls, and how the call names this device (callHolder form). */
  callId?: string;
  holder?: string;
  /** Owner 19.11.2026: this device is in the call beside its holder (calls.start's `joined`). */
  joined?: boolean;
  /** 7.1.16: joined, and the call has said that its person's sound is here: from then on a row that has this device `quiet` means another one took it. */
  sounds?: boolean;
  /** Its call has been in the PC's list of running calls. */
  listed?: boolean;
  /** Owner 19.11.2026: the newest person's line of the call, said on any device of it (its seq), and this device's lines on their way. */
  heard?: number;
  out?: number;
  /** The recording its last line went as (sendAudio), until words are understood or an agent answers; and that no words came out of it (recordingHeard, noWordsYet). */
  recording?: string;
  unheard?: boolean;
  /** Owner 19.11.2026: the last words said in the call by others (agents, the person on another device), by row – the echo check. */
  lately?: Map<string, string>;
  /** The agent whose line was read last (its name goes in front when another one speaks). */
  speaker?: string;
  /** The person talked over its reading (bargeIn): the next line says so. */
  cut?: boolean;
  release?: () => void;
  cancelTimer?: () => void;
}

/** A reply waiting to be read: its chat, its words and the speaker's name when it changed. */
export interface Reading { chat: TalkingChat; text: string; name?: string; /** The message it is read from. */ row?: string; guest?: GuestLine }

/** Local proof of the audience, and only the spoken words (never the local speaker or chat prefix). */
export interface GuestLine { conversationId: string; chatRef: string; roomPublished?: string; callId: string; agentId: string; row: string; text: string }

/** Capture at enqueue. Ordinary replies can be read locally, but are not addressed to the call. */
export function guestLine(chat: TalkingChat, message: Message, text: string): GuestLine | undefined {
  const { conversationId, chatRef, roomPublished, callId } = chat;
  const { call, secrets, level } = message.meta;
  if (chat.starting || !chatRef || !callId || !message.id || message.conversationId !== conversationId
    || (message.meta.chatRef !== undefined && message.meta.chatRef !== chatRef)
    || message.authorKind !== 'agent' || !message.authorId || message.kind !== 'text' || message.state !== 'final'
    || message.silent !== false || level === 'quiet' || call?.id !== callId || call.participant !== 'agent:' + message.authorId
    || call.spoken || call.voice || call.relay || secrets?.length || /secret:\/\//i.test(message.body)
    || redactText(message.body) !== message.body || redactText(text) !== text) return;
  return { conversationId, chatRef, roomPublished, callId, agentId: message.authorId, row: message.id, text };
}

/** A later update can withdraw a line from either queue, never turn a local reply into guest speech. */
export function withdrawn(reading: Reading | null, message: Message): boolean {
  const line = reading?.guest;
  if (!reading || !line || line.row !== message.id || line.conversationId !== message.conversationId) return false;
  const updated = guestLine(reading.chat, message, speakable(message.body));
  return !updated || line.callId !== updated.callId || line.agentId !== updated.agentId || line.text !== updated.text;
}

/** The device has its own queue. Check again when this exact reading actually reaches the voice. */
export function guestAtPlayback(reading: Reading, current: Reading | null, deps: VoiceSessionsDeps): GuestLine | undefined {
  const { chat, guest } = reading;
  if (guest && current === reading && chat.callId === guest.callId
    && !otherReads(chat) && !deps.voicedElsewhere?.(guest.conversationId)) return guest;
}

/** A reading as it is said: another chat's title and a new speaker's name in front (`chats`: the listening one first). */
export function readingAloud(reading: Reading, chats: readonly TalkingChat[]): string {
  const other = chats.length > 1 && chats[0] !== reading.chat;
  const name = [other ? speakable(reading.chat.title, 80) || 'Another chat' : '', reading.name ?? ''].filter(Boolean).join(', ');
  return name ? `${name}: ${reading.text}` : reading.text;
}

/** B-081 / owner 19.11.2026: this device is out of the call – another device took it (the holder), or it is over (joined). 8.1.22: the row may keep it as a `quiet` leg then; that one talks no more. 7.1.7: a phone the call names on another PC now is still in it. 7.1.16: joined, it is out too once another device of its person took the sound (`quiet`). */
export function outOf(chat: TalkingChat, record: CallRecord): boolean {
  const mine = legsOf(chat, record);
  const talks = mine.some((leg) => !leg.quiet);
  if (!chat.joined) return !talks;
  if (record.endedAt !== undefined) return true;
  if (talks) chat.sounds = true;
  return !talks && mine.length > 0 && chat.sounds === true; // a row from before its Join takes nothing away
}

function legsOf(chat: TalkingChat, record: CallRecord): ReturnType<typeof callDevices> {
  const me = { participant: chat.holder!.slice(chat.holder!.indexOf('/') + 1) };
  return callDevices(record).filter((leg) => callHolder(leg) === chat.holder || samePhone(leg, me));
}

/** 3.1.86: of a device that is out (outOf): the call goes on and still has it, without the sound. */
export const keptQuiet = (chat: TalkingChat, record: CallRecord): boolean => record.endedAt === undefined && legsOf(chat, record).length > 0;

/** Owner 19.11.2026: another device of the call reads the replies – it heard the person's newest line (or this one joined and heard none yet). */
export function otherReads(chat: TalkingChat): boolean {
  if (chat.heard === undefined) return chat.joined === true && chat.sentSeq === null;
  return chat.sentSeq === null || chat.heard > chat.sentSeq;
}

/**
 * What calls.start answered, as the chat keeps it. 7.1.14: with `own` nothing starts here, and this device stays in the call
 * without a sound; beside another device (`joined`) that one reads the replies until a line is said here – also in a call taken by its id.
 */
export function entered(chat: TalkingChat, call: ResultOf<'calls.start'> | undefined): void {
  if (chat.chatRef !== undefined && call?.chatRef !== undefined && chat.chatRef !== call.chatRef) throw new VoiceTargetChanged();
  if (call?.own) throw new Error(ON_OTHER_DEVICE);
  chat.callId = call?.callId ?? chat.callId;
  chat.holder = call?.holder;
  chat.joined = call?.joined === true;
  chat.sounds = call?.sound === true;
  if (chat.joined && chat.sentSeq === 0) chat.sentSeq = null;
}

/** The wait for a reply is over. */
export function clearTimer(chat: TalkingChat): void {
  const cancel = chat.cancelTimer;
  chat.cancelTimer = undefined;
  cancel?.();
}

/** The newest words of others, by row: `said` in any call this page hears of (holdsPiece), and in the `chat` they belong to (the echo check). */
export function remember(said: Map<string, string>, id: string, body: string, chat?: TalkingChat): void {
  const words = speakable(body);
  for (const [rows, most] of [[said, 40], [chat && (chat.lately ??= new Map()), 4]] as const) {
    rows?.delete(id);
    rows?.set(id, words);
    if (rows && rows.size > most) rows.delete(rows.keys().next().value!);
  }
}

/** Somebody else's line in a call, said aloud there: its sound may reach this microphone, whichever chat listens. */
export function aloud({ authorKind, authorId, kind, silent, meta }: Message): boolean {
  return meta.call !== undefined && kind !== 'status' && !(authorKind === 'human' && authorId === HUMAN_ID) && (!silent || meta.call.spoken === true);
}

export const MAX_VOICE_SESSIONS = 3;
export const SESSIONS_FULL = `At most ${MAX_VOICE_SESSIONS} voice conversations run at once. End one to start another.`;
export const REPEAT_HINT = 'I did not catch that. Please say it again.';
/** Why Call opens no microphone here: the person's other device has the call's sound (calls.start `own`). */
export const ON_OTHER_DEVICE = 'This call runs on your other device. Press Join to talk here.';
/** Why a call ended that this device did not end: its connection dropped, and with it the call at the PC. */
export const CALL_LOST = 'The connection dropped and the call ended. Tap Call to call again.';
/** No words of this chat are waiting or on their way to the PC. */
export const noLineOut = (chat: TalkingChat): boolean => !chat.out && !chat.pending;
/**
 * The chats whose call no longer runs at the PC, asked after a reconnect: a call that ended while the connection was
 * away never told this page (the row's update went by), which kept showing it with its timer (S9 finding 1.12.2026).
 * Only chats that are quiet before and after the question; none when the answer is not known. `heard` gets the answer's list.
 */
export async function lostCalls(rpc: ConversationRpc, chats: () => readonly TalkingChat[], quiet: (chat: TalkingChat) => boolean, heard: (calls: readonly { callId: string }[]) => void): Promise<TalkingChat[]> {
  if (!chats().some((chat) => chat.callId !== undefined)) return [];
  const asked = chats().filter((chat) => chat.callId !== undefined && quiet(chat)).map((chat) => ({ chat, callId: chat.callId }));
  const live = await rpc.call('calls.live').catch(() => undefined);
  if (!live) return []; // not known: nothing ends on a guess
  heard(live.calls);
  return asked.filter(({ chat, callId }) => chats().includes(chat) && chat.callId === callId && quiet(chat)
    && !live.calls.some((call) => call.callId === callId)).map(({ chat }) => chat);
}
/** Words are understood, or an agent answered: nothing is left to say about a recording. */
export function understood(chat: TalkingChat): void {
  chat.recording = undefined;
  chat.unheard = undefined;
}

/**
 * What the runtime says about the chat's last recording, which it hears itself (runtime/media/dictation.ts): no words for good
 * (meta.dictation.failed), or its words, however late. True when that changed what the screen shows. Told apart by the file, so
 * an older recording or another device's changes nothing.
 */
export function recordingHeard(chat: TalkingChat, message: Message): boolean {
  const dictation = message.meta?.dictation as { fileId?: unknown; failed?: unknown } | undefined;
  if (chat.recording === undefined || dictation?.fileId !== chat.recording) return false;
  const before = chat.unheard;
  if (dictation.failed === true) chat.unheard = true; else understood(chat);
  return chat.unheard !== before;
}

/** UNHEARD_AFTER_MS after `recording` went out: true when it now counts as not understood. */
export function noWordsYet(chat: TalkingChat, recording: string): boolean {
  if (chat.recording !== recording || chat.unheard) return false;
  chat.unheard = true;
  return true;
}
/**
 * How long a recording may take to become words before the screen says that there are none. Where nothing can be reached, the
 * runtime tries again after a minute and gives up after half an hour (hear-file.ts): nobody waits that long before a screen.
 */
export const UNHEARD_AFTER_MS = 8_000;
export const REPLY_TIMEOUT_MS = 120_000;
export const TRANSCRIBE_TIMEOUT_MS = 130_000;
/** What voice.transcribe accepts as `language`. */
const LANGUAGE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/;

/** A transcription language hint ("de", "en-US"), else undefined: the take goes without one. */
export function languageHint(language: string | undefined): string | undefined {
  return language && language.length <= 16 && LANGUAGE.test(language) ? language : undefined;
}

/** How a dictated (`live` false) or live-spoken line is marked when it is sent. */
export function spokenMeta(live: boolean): SpeechMeta {
  return live ? { source: 'endpoint', live: true } : { source: 'endpoint' };
}

/** The marks of a talking chat's next line: live, its call, and – once – that the person talked over the reading. */
export function lineMeta(chat: TalkingChat): SpeechMeta {
  const cut = chat.cut;
  chat.cut = undefined;
  return { ...spokenMeta(true), ...(cut ? { cut: true as const } : {}), ...(chat.callId ? { call: chat.callId } : {}) };
}

/** A take with this share of its word pairs (single words for one or two) among what others just said is their echo. */
const ECHO_SHARE = 0.7;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const pairsOf = (words: readonly string[]) => (words.length < 3 ? [...words] : words.slice(1).map((word, index) => `${words[index]} ${word}`));

/**
 * Owner 19.11.2026: whether a take is what others just said in the call (`said`) – another device of the call reading a
 * reply aloud, or the same line heard there too – rather than the person speaking to this device. Compared in word pairs, so
 * common words alone do not make a new sentence an echo.
 */
export function echoOf(take: string, said: Iterable<string>): boolean {
  const heard = pairsOf(wordsOf(take));
  if (!heard.length) return false;
  const known = new Set<string>();
  for (const text of said) { const words = wordsOf(text); for (const unit of [...words, ...pairsOf(words)]) known.add(unit); }
  return heard.filter((unit) => known.has(unit)).length / heard.length >= ECHO_SHARE;
}

/**
 * Audit 20.12.2026 (Sara's echo test, agents answering their own voice): a take that repeats what was just read on this very
 * device came back from its own speaker after the echo tail – echoOf from three words on, so a short "Ja" to the reading's
 * question still goes.
 */
export function ownEcho(take: string, said: Iterable<string>): boolean {
  return wordsOf(take).length >= 3 && echoOf(take, said);
}

/** So many of somebody's words in a row are that voice, also with the person's own words around them. */
const ECHO_RUN = 5;
const runsOf = (words: readonly string[]) => words.slice(ECHO_RUN - 1).map((_, i) => words.slice(i, i + ECHO_RUN).join(' '));

/** A piece of what others just said stands in the take: their voice and the person's in one line, so not the person's words alone. */
export function holdsPiece(take: string, said: Iterable<string>): boolean {
  const known = new Set([...said].flatMap((text) => runsOf(wordsOf(text))));
  return runsOf(wordsOf(take)).some((run) => known.has(run));
}

const FENCE = /^[ \t]*((`|~)\2{2,})[^\n`]*(?:\n[\s\S]*?^[ \t]*\1\2*[ \t]*$|[\s\S]*)/gm;

/**
 * Turns a Markdown answer into speakable text: no code/ui/app fences, no markup or list bullets, a link as its words, and a
 * line that ends without a stop (a heading, a list item) ends as a sentence; bounded.
 */
export function speakable(markdown: string, max = 4000): string {
  return linkWords(markdown
    .replace(FENCE, ' ') // as the chat reads a fence (shared/blocks/parse.ts): ``` or ~~~ alone on a line, closed by a line of the same mark at least as long, or open to the end
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' '))
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, '') // a quote's marker; a > inside a line is the person's comparison
    .replace(/^[ \t]*[-+•*][ \t]+/gm, '')
    .replace(/^[ \t]*\[[ xX]\][ \t]+/gm, '') // a task list's box
    .replace(/[`*_~]+(?=[.,;:!?](?:\s|$))/g, '') // **Done**, reads "Done,"
    .replace(/[`*_#|~]+/g, ' ')
    .replace(/([^\s.!?:;,])[ \t]*\n\s*(?=\S)/g, '$1. ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
