// Dictation uses native Mic blocks on Android (phone-audio.ts, android-pieces.ts) and the Web Audio
// tap elsewhere (microphone.ts, take-pieces.ts). Both produce 16 kHz mono WAVs for editable text. The
// runtime decides who hears it: the Codex plan, this PC's speech model, a transcription service or a listening
// model (runtime/voice/transcribe.ts). While this PC's speech model still downloads and nothing else can
// hear, dictationNote() says "Speech model downloading NN %" (the mic shows it). STIMME 21.11.2026: in the Android app a
// piece is first heard by the phone itself at the person's plan (dictation-direct.ts; counts as the plan's), uploaded only after.
// Every piece goes up as a 16 kHz mono PCM16 WAV – the one format every hearing stage reads (the plan, this PC's model, a
// service, a listening model, the phone), none needs a decoder, a device without a window hears it too. (The compact Ogg Opus
// pieces of 10.11.2026, switched by a remembered flag, are gone.) Whether a piece holds voice is asked once, when it is
// cut (shared/voice/voiced.ts), before anything is uploaded or heard.
// B-082: a long take is cut at pauses while it is recorded (take-pieces.ts); each piece is uploaded at once and heard
// right away, one after the other, with the text heard before as context – after Stop only the last piece is left.
// finish() joins the pieces' texts (marks moved along). Nothing is lost: a piece whose hearing failed comes back in
// `kept` with its upload (from KEEP_TAKE_MS on), a piece whose upload failed waits in this page (take-store.ts) and
// uploads itself once the link is back; a take that gave no text at all throws TakeNotTranscribed with its kept
// pieces. An answer lost with the connection may still have been heard (and the file released), so that piece is
// stored again in the background (same bytes, same id). keep() only stores the pieces (audio where nothing hears).
// One take at a time: a newer start tells the older caller its take ended, a start overtaken while the
// microphone opens throws DictationCancelled. F27 (16.11.2026, "ein inkonsistentes System"): when the ChatGPT plan's
// dictation was asked first and gave no text (voice.transcribe planMissed) and another way heard the take, finish() says
// so once per take in the status line (fallbackNote) – marked words then come from that way. The same line says when only
// the PC's small model could hear a take that nobody chose it for (voice.transcribe `fallback`, SMALL_MODEL_NOTE), and when a take is too long to go along
// as a voice message (TOO_LONG_NOTE). F23: `heardPieces` gives the
// latest take's pieces as each is heard (its words or why not) – the live words while recording (blocks/ui/live-words.ts,
// a Dictation of its own on the recorder's stream, with its short `cutter`). Owner 19.11.2026: `dictationLive` says whether any
// take of this page holds the microphone – part of the page's "voice live" (boot/voice-live.ts), so it goes on hidden. 28.11.2026: with "Include phone audio" the Android app's mix of microphone and other apps' sound is the take's one source (phone-audio.ts).
// Owns: the take's microphone lifetime, its pieces and their format, the "can this page dictate" note and the take's
// notices. Never: API keys or provider calls, audio sent anywhere but the runtime's blob store, the Android
// app's port (dictation-direct.ts) or this page's held pieces, a mic left open after finish/keep/cancel, a voiceless piece to a recognizer.

import { iosStoreTextOnly } from './store-text-only.ts';
import { signal } from '@preact/signals';
import type { ResultOf } from '../../shared/api/methods.ts';
import type { HeardBy } from '../../shared/api/methods-app.ts';
import { localSpeechModel } from '../../shared/model/local-speech-models.ts';
import { functionCandidates } from '../../shared/model/providers.ts';
import { useValue } from '../../shared/model/models-uses.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { languageHint } from '../../shared/voice/conversation.ts';
import { accountTerms, isOnlyAccountName } from '../../shared/voice/hint.ts';
import type { MarkedText, TextMarks } from '../../shared/voice/marks.ts';
import type { SpokenPiece, TakeSound } from '../../shared/voice/stamps.ts';
import { androidVoiceSpan, pcmHasVoice } from '../../shared/voice/voiced.ts';
import { pcm16Wav, WAV_HEADER_BYTES } from '../../shared/voice/wav.ts';
import { pullPercent, running } from '../settings/speech-models-text.ts';
import { speechPulls, watchSpeechPulls } from '../settings/speech-models.ts';
import { AndroidPieces } from './android-pieces.ts';
import { directHearing, type DirectHearing } from './dictation-direct.ts';
import { MAX_FILE_BYTES, uploadRef } from './files.ts';
import { liveMicrophone } from './live-microphone.ts';
import { openMicrophone } from './microphone.ts';
import type { Microphone } from './microphone.ts';
import { LevelHistory, meterLevel, PCM_RATE, Pcm16Encoder, rms } from './pcm.ts';
import { nativeDictationMic, withPhoneAudio, type DictationSamples } from './phone-audio.ts';
import { RpcError, rpc } from './rpc.ts';
import { blockedNote, supportsVoicedWindow } from './session.ts';
import { accounts, models, settings } from './store.ts';
import { takeName } from './take-name.ts';
import { PieceCutter, joinPieces, type Piece } from './take-pieces.ts';
import { takeStore, type HeldTake } from './take-store.ts';
import { markedOf, stamped } from './take-text.ts';
import { pushToast } from './toasts.ts';

/** A piece at least this long is kept when it was not heard (B-082: from 1 s on). */
export const KEEP_TAKE_MS = 1000;
const BLOCK_MS = 32;
/** The text heard before a piece, as its context (voice.transcribe takes ≤ 2000 chars). */
const BEFORE_CHARS = 2000;

/** Whether any take of this page (every Dictation: the composer's, the recorder's live words) holds the microphone. */
export const dictationLive = signal(false);
const holding = new Set<object>();

/** The running take's input levels (0..1, the waveform beside the mic button reads them). */
export const dictationLevels = new LevelHistory(48);

/** A piece that was not heard: its upload (`ref`) or, with the link down, held in this page (`held`); `error`: why. */
export interface KeptPiece { ref?: FileRef; held?: HeldTake; error?: string; lengthMs: number }

/** A finished take: its text ('' when nothing was heard), the marks beside it, the pieces kept unheard, `lost`: voiced pieces that could be neither uploaded nor held, `sound` (asked for, every piece heard, small enough to send): what was said as one file. */
export interface DictationResult { text: string; marks?: TextMarks; kept?: KeptPiece[]; lost?: number; sound?: TakeFile }

/** Nothing of the take was heard; `kept` holds its pieces worth keeping (`recording`: the first upload), `lost` those that could not be kept. */
export class TakeNotTranscribed extends Error {
  readonly kept: KeptPiece[];
  readonly lost: number;
  constructor(cause: unknown, kept: KeptPiece[] = [], lost = 0) {
    super(errorText(cause));
    this.name = 'TakeNotTranscribed';
    this.kept = kept;
    this.lost = lost;
  }
  get recording(): FileRef | undefined { return this.kept.find((piece) => piece.ref)?.ref; }
}

/** Thrown by a start that a newer start or a cancel overtook (double tap, another panel) – not a failure. */
export class DictationCancelled extends Error {
  constructor() {
    super('Dictation was cancelled.');
    this.name = 'DictationCancelled';
  }
}

export interface DictationDeps {
  /** Why this page cannot record (no microphone API, plain http), or undefined. */
  problem(): string | undefined;
  openMicrophone(onSamples: DictationSamples, signal: AbortSignal, onLost: () => void): Promise<Pick<Microphone, 'close'>>; // 28.11.2026: or the app's mix (phone-audio.ts)
  upload(blob: Blob, name: string): Promise<FileRef>;
  transcribe(params: { fileId: string; language?: string; chatId?: string; before?: string; voicedWindow?: true }): Promise<ResultOf<'voice.transcribe'>>;
  now(): number;
  /** The transcription call was lost with the connection, not answered (absent: never). */
  lost?(error: unknown): boolean;
  /** The link is down now: a piece is held at once instead of waiting for it (absent: never). */
  offline?(): boolean;
  /** Holds a piece whose upload failed until the link is back (absent: such a piece is lost). */
  hold?(blob: Blob, name: string, owner?: string): Promise<HeldTake>;
  /** Deletes a held piece (its take was discarded). */
  drop?(key: string): void;
  /** F27: one line for the person in the status line (absent: none). */
  notice?(note: { title: string; body: string }): void;
  /** How a take is cut into pieces (absent: take-pieces.ts PieceCutter). */
  cutter?(): Cutter;
  /** The phone hears a piece itself first (absent: always the PC's way). */
  direct?: DirectHearing;
}

/** What cuts a take into pieces. */
export type Cutter = Pick<PieceCutter, 'push' | 'flush'>;

/** F23: one piece of the latest take once heard, in order – its words, or why it was not heard; `ms`: its length. */
export interface HeardPiece { ms: number; text?: string; error?: string }

/** F27: what finish() says once per take when the ChatGPT plan's dictation gave no text and `by` heard the take. */
export function fallbackNote(by: Exclude<HeardBy, 'plan'>): { title: string; body: string } {
  const who = by === 'local' ? 'This PC\'s speech model wrote it' : by === 'service' ? 'The transcription service wrote it' : 'A listening model wrote it';
  return { title: 'ChatGPT dictation was not reachable', body: by === 'service' ? `${who}.` : `${who}; unsure words are highlighted.` };
}

/** Said once per take when this PC's small model wrote it because no better way could (voice.transcribe `fallback`). */
export const SMALL_MODEL_NOTE = { title: 'Only the small local model wrote this', body: 'No better speech to text could run; unsure words are highlighted.' } as const;

/** Said when a voice message was asked for and the take is larger than a file of a message may be. */
export const TOO_LONG_NOTE = { title: 'Too long for a voice message', body: 'The recording is over 20 MB, so only its words go out.' } as const;

/** How a take is heard: the language hint, the chat as context, the draft its held pieces belong to. */
export interface HearOptions {
  language?: string;
  chatId?: string;
  owner?: string;
  /** false: pieces are only stored while recording (nothing can hear right now); finish() still hears them. */
  hear?: boolean;
}

type Stored = { ref: FileRef } | { held: HeldTake } | { error: unknown };

/** A piece's file as it goes up, or a whole take's `sound`: always a 16 kHz WAV (see the header). */
export interface TakeFile { blob: Blob; name: string }

/** `stored`: its upload, started at once – or only once needed while the phone hears by itself (storedOf). */
interface TakePiece { file: TakeFile; recognition?: Uint8Array; lengthMs: number; sound?: TakeSound; words?: SpokenPiece['words']; owner?: string; stored?: Promise<Stored>; tried: boolean; voiceless?: true; heard?: MarkedText; error?: unknown; missedBy?: Exclude<HeardBy, 'plan'>; fallback?: true }

interface Take {
  mic: Pick<Microphone, 'close'> | null;
  encoder: Pcm16Encoder | null;
  cutter: Cutter;
  abort: AbortController;
  pieces: TakePiece[];
  chain: Promise<void>;
  options: HearOptions;
  lost?: boolean;
  cancelled: boolean;
  startedAt: number;
  onEnded?: () => void;
}

function errorText(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : 'The transcription failed.';
}

export class Dictation {
  private readonly deps: DictationDeps;
  private take: Take | null = null;
  /** Bumped by every start and cancel: a start that is no longer the latest gives up. */
  private starts = 0;
  /** F23: the latest take's pieces as they are heard (a start empties it). */
  readonly heardPieces = signal<readonly HeardPiece[]>([]);
  private heardTake: Take | null = null;

  constructor(deps: DictationDeps) {
    this.deps = deps;
  }

  get heardSource(): Readonly<HearOptions> | undefined { return this.heardTake?.options; }
  /** A take holds the microphone. */
  get active(): boolean { return this.take !== null && !this.take.lost; }

  /** Opens the microphone and records. `onEnded` fires when a newer start takes the microphone. On loss, onLost can finish or keep the take. */
  async start(onEnded?: () => void, options: HearOptions = {}, onLost?: () => void): Promise<void> {
    const previous = this.take;
    if (previous) {
      this.cancel(); // one microphone at a time: the other caller is told its take ended
      previous.onEnded?.();
    }
    const ticket = ++this.starts;
    const problem = this.deps.problem();
    if (problem) throw new Error(problem);
    const take: Take = { mic: null, abort: new AbortController(), encoder: null, cutter: this.deps.cutter?.() ?? new PieceCutter(), pieces: [], chain: Promise.resolve(), options: { ...options }, cancelled: false, startedAt: this.deps.now(), onEnded };
    this.own(take);
    this.heardTake = take;
    this.heardPieces.value = [];
    dictationLevels.clear();
    let mic: Pick<Microphone, 'close'>;
    try {
      mic = await this.deps.openMicrophone((samples, rate, pcm) => this.heard(take, samples, rate, pcm), take.abort.signal, () => {
        if (this.take !== take || take.lost) return;
        // Release the live indicator, but let the owner finish or keep the buffered audio.
        take.lost = true;
        this.own(take);
        onLost?.();
      });
    } catch (error) {
      if (take.abort.signal.aborted) throw new DictationCancelled();
      if (this.take === take) this.own(null);
      throw error;
    }
    if (ticket !== this.starts || this.take !== take) { mic.close(); throw new DictationCancelled(); }
    take.mic = mic;
    take.startedAt = this.deps.now();
  }

  /** Stops the take and waits for its last pieces ('' when nothing was recorded or heard); `language` is a hint ("de", "en-US"); `sound`: the take's sound comes along (a voice message). */
  async finish(language?: string, { chatId, sound }: { chatId?: string; sound?: boolean } = {}): Promise<DictationResult> {
    const take = this.stopTake();
    if (!take) return { text: '' };
    if (language !== undefined) take.options.language = language;
    if (chatId) take.options.chatId = chatId; // context for a listening model
    for (const piece of take.pieces) this.queue(take, piece);
    await take.chain;
    const joined = joinPieces(stamped(take.pieces));
    const missedBy = take.pieces.find((piece) => piece.heard && piece.missedBy)?.missedBy;
    const small = take.pieces.some((piece) => piece.heard && piece.fallback);
    if (joined.text && (missedBy || small)) this.deps.notice?.(missedBy ? fallbackNote(missedBy) : SMALL_MODEL_NOTE); // once per take, only with words to show
    const kept: KeptPiece[] = [];
    let failure: unknown;
    let lost = 0; // voiced and long enough to keep, yet neither uploaded nor held: not silence, a loss
    for (const piece of take.pieces) {
      if (piece.heard) continue;
      failure ??= piece.error;
      if (piece.lengthMs < KEEP_TAKE_MS) continue;
      const entry = keptOf(await this.storedOf(piece), piece);
      if (entry) kept.push(entry); else lost += 1;
    }
    if (!joined.text && failure !== undefined) throw new TakeNotTranscribed(failure, kept, lost);
    const whole = sound && joined.text && !kept.length && !lost ? await this.soundOf(take) : undefined;
    return { ...joined, ...(kept.length ? { kept } : {}), ...(lost ? { lost } : {}), ...(whole ? { sound: whole } : {}) };
  }

  /** The take's voiced pieces as one file; none, and a notice, when it is larger than a file of a message may be (about eleven minutes). */
  private async soundOf(take: Take): Promise<TakeFile | undefined> {
    const spoken = take.pieces.filter((piece) => !piece.voiceless).map((piece) => piece.file.blob);
    if (!spoken.length) return undefined;
    if (spoken.reduce((bytes, blob) => bytes + blob.size, 0) > MAX_FILE_BYTES) { this.deps.notice?.(TOO_LONG_NOTE); return undefined; }
    const pcm = await Promise.all(spoken.map(async (blob) => new Uint8Array(await blob.slice(WAV_HEADER_BYTES).arrayBuffer())));
    return this.fileOf(pcm, new Date(take.startedAt), 1);
  }

  /** Stops the take and stores its pieces without hearing them (audio attachments): what saved, and how many voiced pieces did not (a piece without voice is no loss). */
  async keep(): Promise<{ kept: KeptPiece[]; lost: number }> {
    const take = this.stopTake();
    if (!take) return { kept: [], lost: 0 };
    const stored = await Promise.all(take.pieces.map(async (piece) => ({ entry: keptOf(await this.storedOf(piece), piece), voiced: !piece.voiceless })));
    return { kept: stored.flatMap(({ entry }) => (entry ? [entry] : [])), lost: stored.filter(({ entry, voiced }) => !entry && voiced).length };
  }

  // A queued request may reach a different runtime after reconnect.
  private windowParams(): { voicedWindow?: true } {
    return supportsVoicedWindow() && !this.deps.offline?.() ? { voicedWindow: true } : {};
  }

  /** Hears one stored file again ("Transcribe again" on a kept piece). */
  async hear(fileId: string, options: { language?: string; chatId?: string } = {}): Promise<MarkedText> {
    const language = languageHint(options.language);
    const heard = await this.deps.transcribe({ fileId, ...this.windowParams(), ...(language ? { language } : {}), ...(options.chatId ? { chatId: options.chatId } : {}) });
    return markedOf(heard);
  }

  /** Discards the take (its held pieces too); a start still opening the microphone gives up, too. */
  cancel(): void {
    this.starts += 1;
    const take = this.take;
    this.own(null);
    if (!take) return;
    take.cancelled = true;
    if (take.mic) take.mic.close();
    else take.abort.abort();
    for (const piece of take.pieces) void piece.stored?.then((stored) => { if ('held' in stored) this.deps.drop?.(stored.held.key); });
  }

  private heard(take: Take, samples: Float32Array, rate: number, nativePcm?: Uint8Array): void {
    if (this.take !== take || take.lost) return;
    dictationLevels.push(meterLevel(rms(samples)));
    let pcm: Uint8Array;
    if (nativePcm) {
      if (!(take.cutter instanceof AndroidPieces)) take.cutter = new AndroidPieces();
      pcm = nativePcm;
    } else {
      take.encoder ??= new Pcm16Encoder(rate, PCM_RATE, { lowPass: true });
      pcm = take.encoder.push(samples);
    }
    const piece = take.cutter.push(pcm);
    if (piece) this.addPiece(take, piece, take.options.hear !== false);
  }

  private addPiece(take: Take, piece: Piece, hear: boolean): void {
    // The one silence check of a piece (voiced.ts), before anything is uploaded or heard. The app's native pieces
    // (AndroidPieces) go up trimmed to their voice like the Bubble's, unless word stamps need the piece's own timeline.
    const native = take.cutter instanceof AndroidPieces && take.options.hear !== false;
    const span = native ? androidVoiceSpan(piece.pcm[0]) : null;
    const voiced = native ? span !== null : pcmHasVoice(piece.pcm);
    // Keep the full WAV for recovery. The PC derives the same window from that WAV.
    const file = this.fileOf(piece.pcm, new Date(take.startedAt), take.pieces.length + 1);
    const entry: TakePiece = { file, lengthMs: piece.ms, sound: piece.sound, owner: take.options.owner, tried: false, ...(voiced ? {} : { voiceless: true as const }) };
    if (span && span.length < piece.pcm[0].length) {
      entry.recognition = span;
    }
    if (!this.deps.direct?.ready() && !entry.voiceless) void this.storedOf(entry); // keep() still stores a voiceless piece
    take.pieces.push(entry);
    if (hear) this.queue(take, entry);
  }

  /** The piece's file: its PCM as a 16 kHz mono WAV, named by the take's start and the piece's number. */
  private fileOf(pcm: readonly Uint8Array[], at: Date, index: number): TakeFile {
    const blob = new Blob([pcm16Wav(pcm, PCM_RATE).buffer as ArrayBuffer], { type: 'audio/wav' });
    const base = takeName(blob.type, at);
    return { blob, name: index === 1 ? base : base.replace(/(\.\w+)$/, ` (${index})$1`) };
  }

  /** The piece's upload, started on first need. */
  private storedOf(piece: TakePiece): Promise<Stored> {
    return piece.stored ??= this.store(piece.file.blob, piece.file.name, piece.lengthMs, piece.owner);
  }

  /** Uploads a piece; with the link down (or the upload failing) a piece worth keeping is held in this page. */
  private async store(blob: Blob, name: string, lengthMs: number, owner?: string): Promise<Stored> {
    const hold = async (error: unknown): Promise<Stored> => {
      if (!this.deps.hold || lengthMs < KEEP_TAKE_MS) return { error };
      try { return { held: await this.deps.hold(blob, name, owner) }; } catch { return { error }; }
    };
    if (this.deps.offline?.()) return hold(new Error('The connection is down: the recording uploads once it is back.'));
    try { return { ref: await this.deps.upload(blob, name) }; } catch (error) { return hold(error); }
  }

  /** Hears the piece after the pieces before it (their text is its context). */
  private queue(take: Take, piece: TakePiece): void { take.chain = take.chain.then(() => this.hearPiece(take, piece)); }

  private async hearPiece(take: Take, piece: TakePiece): Promise<void> {
    if (take.cancelled || piece.tried) return;
    piece.tried = true;
    if (piece.voiceless) { piece.heard = { text: '' }; this.tell(take, { ms: piece.lengthMs, text: '' }); return; } // 24.11.2026: no recognizer hears a piece without voice (voiced.ts)
    const language = languageHint(take.options.language);
    const span = piece.recognition;
    delete piece.recognition;
    if (this.deps.direct?.ready()) {
      const recognition = span ? new Blob([pcm16Wav([span], PCM_RATE).buffer as ArrayBuffer], { type: 'audio/wav' }) : piece.file.blob;
      const said = await this.deps.direct.hear(recognition, language).catch(() => undefined);
      if (take.cancelled) return;
      if (said !== undefined) {
        const text = isOnlyAccountName(said, accountTerms(accounts.value)) ? '' : said; // 08.12.2026: the plan's made-up login name (hint.ts)
        piece.heard = { text };
        this.tell(take, { ms: piece.lengthMs, text });
        return;
      }
    }
    const stored = await this.storedOf(piece);
    if (take.cancelled) return; // the upload took its time: a take cancelled meanwhile asks nothing (a normal Stop is no cancel)
    if (!('ref' in stored)) {
      piece.error = 'error' in stored ? stored.error : new Error('The connection is down: the recording uploads once it is back.');
      this.tell(take, { ms: piece.lengthMs, error: errorText(piece.error) });
      return;
    }
    const earlier = take.pieces.slice(0, take.pieces.indexOf(piece)).flatMap((other) => other.heard ? [other.heard] : []);
    const before = joinPieces(earlier).text.slice(-BEFORE_CHARS);
    const chatId = take.options.chatId;
    try {
      const heard = await this.deps.transcribe({ fileId: stored.ref.id, ...(span ? this.windowParams() : {}), ...(language ? { language } : {}), ...(chatId ? { chatId } : {}), ...(before ? { before } : {}) });
      piece.heard = markedOf(heard);
      if (heard?.words?.length) piece.words = heard.words;
      if (heard?.planMissed && heard.by && heard.by !== 'plan') piece.missedBy = heard.by;
      if (heard?.fallback) piece.fallback = true;
      this.tell(take, { ms: piece.lengthMs, text: piece.heard.text });
    } catch (error) {
      piece.error = error;
      this.tell(take, { ms: piece.lengthMs, error: errorText(error) });
      // Sent again once the connection is back, before the draft that holds the piece is saved.
      if (piece.lengthMs >= KEEP_TAKE_MS && this.deps.lost?.(error)) {
        const { blob, name } = piece.file;
        void this.deps.upload(blob, name).catch(() => undefined);
      }
    }
  }

  /** The take holding the microphone (or none) – and `dictationLive` with it. */
  private own(take: Take | null): void {
    this.take = take;
    if (take && !take.lost) holding.add(this);
    else holding.delete(this);
    dictationLive.value = holding.size > 0;
  }

  /** F23: a heard piece goes into `heardPieces` while its take is the latest one. */
  private tell(take: Take, piece: HeardPiece): void {
    if (this.heardTake === take) this.heardPieces.value = [...this.heardPieces.value, piece];
  }

  /** Detaches the take (a start or cancel meanwhile leaves it alone), releases the microphone, cuts the last piece; null without audio. */
  private stopTake(): Take | null {
    const take = this.take;
    this.own(null);
    if (!take) return null;
    if (take.mic) take.mic.close();
    else take.abort.abort();
    const tail = take.encoder ? take.cutter.push(take.encoder.flush()) : null; // the resampler's delayed tail
    if (tail) this.addPiece(take, tail, false);
    const last = take.cutter.flush();
    if (last) this.addPiece(take, last, false);
    return take.pieces.length ? take : null;
  }
}

function keptOf(stored: Stored, piece: TakePiece): KeptPiece | null {
  const error = piece.error === undefined ? {} : { error: errorText(piece.error) };
  if ('ref' in stored) return { ref: stored.ref, lengthMs: piece.lengthMs, ...error };
  if ('held' in stored) return { held: stored.held, lengthMs: piece.lengthMs, ...error };
  return null;
}

// ------------------------------------------------------------------ this page

/** Why this browser cannot record, or undefined. */
export function recordingProblem(): string | undefined {
  if (iosStoreTextOnly()) return 'Dictation is unavailable in this app.';
  const supported = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof AudioContext !== 'undefined';
  if (supported) return undefined;
  if (typeof isSecureContext === 'boolean' && !isSecureContext) return 'Open the HTTPS address to dictate: browsers allow the microphone only there.';
  return 'This browser cannot record audio.';
}

/** "Speech model downloading NN %" while this PC's first speech model downloads and no transcription service could hear meanwhile. */
function downloadNote(): string | undefined {
  watchSpeechPulls();
  const current = settings.value;
  if (current?.voice?.localStt) return undefined;
  if (functionCandidates('stt', useValue(current?.routing, 'stt'), models.value).length) return undefined; // a service hears meanwhile
  const pull = Object.values(speechPulls.value).find((entry) => running(entry) && localSpeechModel(entry.id)?.purpose === 'stt');
  if (!pull) return undefined;
  return pull.state === 'unpacking' ? 'Speech model unpacking…' : `Speech model downloading ${pullPercent(pull)} %`;
}

/** Why the mic gives no text on this page right now (reactive), or undefined when it can dictate. */
export function dictationNote(): string | undefined {
  return blockedNote('voice.transcribe') ?? blockedNote('files.upload') ?? dictationProblem() ?? downloadNote();
}

// Native mic-only dictation does not require Web Audio. Calls and recorders still do.
function dictationProblem(): string | undefined {
  return nativeDictationMic() ? undefined : recordingProblem();
}

/** This page's dictation: the browser's microphone (kept live: live-microphone.ts) or the app's native one (phone-audio.ts), the app's rpc, held pieces in this page's IndexedDB. */
export const dictation = new Dictation({
  problem: dictationProblem,
  openMicrophone: (onSamples, signal, onLost) => withPhoneAudio(onSamples, () => liveMicrophone(onSamples, (blocks) => openMicrophone(blocks, { sampleRate: PCM_RATE, blockMs: BLOCK_MS, plain: true, watched: true })), signal, onLost),
  upload: (blob, name) => uploadRef(blob, name),
  transcribe: (params) => rpc.call('voice.transcribe', params),
  now: () => Date.now(),
  // rpc rejects every pending call with 'unavailable' once the connection is closed.
  lost: (error) => error instanceof RpcError && error.code === 'unavailable' && rpc.status.peek() !== 'open',
  offline: () => rpc.status.peek() !== 'open', // a call made now would wait in rpc's queue: hold the piece instead
  hold: (blob, name, owner) => takeStore.hold(blob, name, owner),
  drop: (key) => void takeStore.drop(key),
  notice: (note) => pushToast({ ...note, tone: 'info' }, 8000),
  direct: directHearing(),
});
