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
// 16.1.20 (24.12.2026): a take belongs to the person who recorded it (HearOptions.author, lib/draft-author.ts). Its pieces are uploaded and
// heard only while that person is connected here, else held under their name; leave() closes the microphone and holds everything
// said so far when somebody else is at this page. A take the person cancelled (cancel, discard) is the other case: its held pieces go.
// Owns: the take's microphone lifetime, its pieces and their format, the "can this page dictate" note and the take's
// notices (its notes and the "can this page dictate" line: dictation-notes.ts). Never: API keys or provider calls, audio sent anywhere but the runtime's blob store, the Android
// app's port (dictation-direct.ts) or this page's held pieces, a mic left open after finish/keep/cancel/leave, a voiceless piece to a recognizer.

import { signal, untracked } from '@preact/signals';
import type { ResultOf } from '../../shared/api/methods.ts';
import type { HeardBy } from '../../shared/api/methods-app.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { languageHint } from '../../shared/voice/conversation.ts';
import { accountTerms, isOnlyAccountName } from '../../shared/voice/hint.ts';
import type { MarkedText, TextMarks } from '../../shared/voice/marks.ts';
import type { SpokenPiece, TakeSound } from '../../shared/voice/stamps.ts';
import { androidVoiceSpan, pcmHasVoice } from '../../shared/voice/voiced.ts';
import { pcm16Wav, WAV_HEADER_BYTES } from '../../shared/voice/wav.ts';
import { AndroidPieces } from './android-pieces.ts';
import { directHearing, type DirectHearing } from './dictation-direct.ts';
import { dictationProblem, fallbackNote, SMALL_MODEL_NOTE, TOO_LONG_NOTE } from './dictation-notes.ts';
import { authorConnected, checkAuthor, localAuthor } from './draft-author.ts';
import { MAX_FILE_BYTES, uploadRef } from './files.ts';
import { liveMicrophone } from './live-microphone.ts';
import { openMicrophone } from './microphone.ts';
import type { Microphone } from './microphone.ts';
import { LevelHistory, meterLevel, PCM_RATE, Pcm16Encoder, rms } from './pcm.ts';
import { withPhoneAudio, type DictationSamples } from './phone-audio.ts';
import { RpcError, rpc } from './rpc.ts';
import { supportsVoicedWindow } from './session.ts';
import { accounts } from './store.ts';
import { takeName } from './take-name.ts';
import { PieceCutter, joinPieces, type Piece } from './take-pieces.ts';
import { takeStore, type HeldTake } from './take-store.ts';
import { markedOf, stamped } from './take-text.ts';
import { pushToast } from './toasts.ts';

export { dictationNote, fallbackNote, recordingProblem, SMALL_MODEL_NOTE, TOO_LONG_NOTE } from './dictation-notes.ts';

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
  /** `author` here and below: whose take it is (HearOptions.author); nothing goes out under anybody else. */
  upload(blob: Blob, name: string, author?: string): Promise<FileRef>;
  transcribe(params: { fileId: string; language?: string; chatId?: string; before?: string; voicedWindow?: true }, author?: string): Promise<ResultOf<'voice.transcribe'>>;
  now(): number;
  /** The transcription call was lost with the connection, not answered (absent: never). */
  lost?(error: unknown): boolean;
  /** The author cannot be reached for now (link down, somebody else here): a piece is held at once instead of waiting (absent: never). */
  offline?(author?: string): boolean;
  /** Holds a piece whose upload failed until the link is back (absent: such a piece is lost). */
  hold?(blob: Blob, name: string, owner?: string, author?: string): Promise<HeldTake>;
  /** Deletes a held piece (its take was discarded). */
  drop?(key: string, author?: string): void;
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

/** How a take is heard: the language hint, the chat as context, the draft its held pieces belong to, who records it. */
export interface HearOptions {
  language?: string;
  chatId?: string;
  owner?: string;
  /** localAuthor() as the take began (absent: this page's connection, whoever it is – the recorder's live words). */
  author?: string;
  /** false: pieces are only stored while recording (nothing can hear right now); finish() still hears them. */
  hear?: boolean;
}

type Stored = { ref: FileRef } | { held: HeldTake } | { error: unknown };

/** A piece's file as it goes up, or a whole take's `sound`: always a 16 kHz WAV (see the header). */
export interface TakeFile { blob: Blob; name: string }

/** `stored`: its upload, started at once – or only once needed while the phone hears by itself (storedOf). `holding`: its one place in this page (holdPiece). */
interface TakePiece { file: TakeFile; recognition?: Uint8Array; lengthMs: number; sound?: TakeSound; words?: SpokenPiece['words']; owner?: string; author?: string; stored?: Promise<Stored>; holding?: Promise<Stored>; tried: boolean; voiceless?: true; heard?: MarkedText; error?: unknown; missedBy?: Exclude<HeardBy, 'plan'>; fallback?: true }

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
  /** Takes whose finish() or keep() has not answered yet, and the take behind each answer: what leave() has to hold. */
  private readonly ending = new Set<Take>();
  private readonly ended = new WeakMap<object, Take>();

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

  /** Stops the take and waits for its last pieces ('' when nothing was recorded or heard); `language` is a hint ("de", "en-US"); `sound`: the take's sound comes along (a voice message; 'quiet': one too long for a file just stays away). */
  async finish(language?: string, { chatId, sound }: { chatId?: string; sound?: boolean | 'quiet' } = {}): Promise<DictationResult> {
    const take = this.stopTake();
    if (!take) return { text: '' };
    if (language !== undefined) take.options.language = language;
    if (chatId) take.options.chatId = chatId; // context for a listening model
    return this.end(take, () => this.resultOf(take, sound));
  }

  private async resultOf(take: Take, sound?: boolean | 'quiet'): Promise<DictationResult> {
    for (const piece of take.pieces) this.queue(take, piece);
    await take.chain;
    if (take.cancelled) return { text: '' }; // left meanwhile (leave): its pieces are held, its words go nowhere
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
      const stored = await this.storedOf(piece);
      if (take.cancelled) return { text: '' };
      const entry = keptOf(stored, piece);
      if (entry) kept.push(entry); else lost += 1;
    }
    if (!joined.text && failure !== undefined) throw new TakeNotTranscribed(failure, kept, lost);
    const whole = sound && joined.text && !kept.length && !lost ? await this.soundOf(take, sound === 'quiet') : undefined;
    return { ...joined, ...(kept.length ? { kept } : {}), ...(lost ? { lost } : {}), ...(whole ? { sound: whole } : {}) };
  }

  /** Runs a stopped take to its answer; until then, and by that answer afterwards, leave() finds it. */
  private async end<T extends object>(take: Take, answer: () => Promise<T>): Promise<T> {
    this.ending.add(take);
    try {
      const result = await answer();
      this.ended.set(result, take);
      return result;
    } catch (error) {
      if (error instanceof Error) this.ended.set(error, take);
      throw error;
    } finally { this.ending.delete(take); }
  }

  /** The take's voiced pieces as one file; none, and a notice, when it is larger than a file of a message may be (about eleven minutes). */
  private async soundOf(take: Take, quiet: boolean): Promise<TakeFile | undefined> {
    const spoken = take.pieces.filter((piece) => !piece.voiceless).map((piece) => piece.file.blob);
    if (!spoken.length) return undefined;
    if (spoken.reduce((bytes, blob) => bytes + blob.size, 0) > MAX_FILE_BYTES) { if (!quiet) this.deps.notice?.(TOO_LONG_NOTE); return undefined; }
    const pcm = await Promise.all(spoken.map(async (blob) => new Uint8Array(await blob.slice(WAV_HEADER_BYTES).arrayBuffer())));
    return this.fileOf(pcm, new Date(take.startedAt), 1);
  }

  /** Stops the take and stores its pieces without hearing them (audio attachments): what saved, and how many voiced pieces did not (a piece without voice is no loss). */
  async keep(): Promise<{ kept: KeptPiece[]; lost: number }> {
    const take = this.stopTake();
    if (!take) return { kept: [], lost: 0 };
    return this.end(take, async () => {
      const stored = await Promise.all(take.pieces.map(async (piece) => ({ entry: keptOf(await this.storedOf(piece), piece), voiced: !piece.voiceless })));
      return { kept: stored.flatMap(({ entry }) => (entry ? [entry] : [])), lost: stored.filter(({ entry, voiced }) => !entry && voiced).length };
    });
  }

  /**
   * Whoever recorded is not at this page any more (composer/voice.ts): the microphone closes, nothing more is heard or uploaded, and every
   * voiced piece is held under its author – a short one, an uploaded one and one already heard too, since no field gets its words now.
   * It means the running take and all that still end; with `of`, a finish()'s or keep()'s answer (or error), the take behind that.
   */
  async leave(of?: object): Promise<void> {
    const takes: Take[] = [];
    if (of) {
      const take = this.ended.get(of);
      if (take) takes.push(take);
    } else {
      this.starts += 1;
      const running = this.stopTake();
      takes.push(...this.ending, ...(running ? [running] : []));
      this.heardTake = null; // nobody else sees its words
      this.heardPieces.value = [];
    }
    const pieces = takes.flatMap((take) => { take.cancelled = true; return take.pieces.filter((piece) => !piece.voiceless); });
    await Promise.all(pieces.map((piece) => (piece.stored = this.holdPiece(piece, new Error('The recording waits for the person who recorded it.'), true))));
  }

  // A queued request may reach a different runtime after reconnect.
  private windowParams(author?: string): { voicedWindow?: true } {
    return supportsVoicedWindow() && !this.deps.offline?.(author) ? { voicedWindow: true } : {};
  }

  /** Hears one stored file again ("Transcribe again" on a kept piece); `author`: whose recording it is. */
  async hear(fileId: string, options: { language?: string; chatId?: string; author?: string } = {}): Promise<MarkedText> {
    const language = languageHint(options.language);
    const heard = await this.deps.transcribe({ fileId, ...this.windowParams(options.author), ...(language ? { language } : {}), ...(options.chatId ? { chatId: options.chatId } : {}) }, options.author);
    return markedOf(heard);
  }

  /** Discards the take (its held pieces too); a start still opening the microphone gives up, too. */
  cancel(): void {
    this.starts += 1;
    const take = this.take;
    this.own(null);
    if (!take) return;
    if (take.mic) take.mic.close();
    else take.abort.abort();
    this.forget(take);
  }

  /** Discards the stopped takes of `chatId` whose answer is still awaited ("Cancel transcription"): a later leave() must not bring them back. */
  discard(chatId: string): void {
    for (const take of [...this.ending]) {
      if (take.options.chatId !== chatId) continue;
      this.ending.delete(take);
      this.forget(take);
    }
  }

  /** The person gave the take up: nothing more of it is heard, and what this page holds of it goes. */
  private forget(take: Take): void {
    take.cancelled = true;
    for (const piece of take.pieces) void piece.stored?.then((stored) => { if ('held' in stored) this.deps.drop?.(stored.held.key, piece.author); });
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
    const entry: TakePiece = { file, lengthMs: piece.ms, sound: piece.sound, owner: take.options.owner, author: take.options.author, tried: false, ...(voiced ? {} : { voiceless: true as const }) };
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
    return piece.stored ??= this.store(piece);
  }

  /** Uploads a piece; with the link down (or the upload failing) a piece worth keeping is held in this page. */
  private async store(piece: TakePiece): Promise<Stored> {
    if (this.deps.offline?.(piece.author)) return this.holdPiece(piece, new Error('The connection is down: the recording uploads once it is back.'));
    try { return { ref: await this.deps.upload(piece.file.blob, piece.file.name, piece.author) }; } catch (error) { return this.holdPiece(piece, error); }
  }

  /** Holds a piece in this page under its author, once, whoever asks for it; one too short to keep only with `all` (leave). `error`: why, when it is not held. */
  private holdPiece(piece: TakePiece, error: unknown, all = false): Promise<Stored> {
    if (!piece.holding && (!this.deps.hold || (!all && piece.lengthMs < KEEP_TAKE_MS))) return Promise.resolve({ error });
    return piece.holding ??= (async (): Promise<Stored> => {
      try { return { held: await this.deps.hold!(piece.file.blob, piece.file.name, piece.owner, piece.author) }; } catch { return { error }; }
    })();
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
      const heard = await this.deps.transcribe({ fileId: stored.ref.id, ...(span ? this.windowParams(piece.author) : {}), ...(language ? { language } : {}), ...(chatId ? { chatId } : {}), ...(before ? { before } : {}) }, piece.author);
      piece.heard = markedOf(heard);
      if (heard?.words?.length) piece.words = heard.words;
      if (heard?.planMissed && heard.by && heard.by !== 'plan') piece.missedBy = heard.by;
      if (heard?.fallback) piece.fallback = true;
      this.tell(take, { ms: piece.lengthMs, text: piece.heard.text });
    } catch (error) {
      piece.error = error;
      this.tell(take, { ms: piece.lengthMs, error: errorText(error) });
      // The PC may have let the file go: with the link down the piece is held and goes up once its author is connected again, else it goes up now.
      if (!take.cancelled && piece.lengthMs >= KEEP_TAKE_MS && this.deps.lost?.(error)) {
        const { blob, name } = piece.file;
        if (this.deps.hold && this.deps.offline?.(piece.author)) piece.stored = this.holdPiece(piece, error);
        else void this.deps.upload(blob, name, piece.author).catch(() => undefined);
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

/** This page's dictation: the browser's microphone (kept live: live-microphone.ts) or the app's native one (phone-audio.ts), the app's rpc, held pieces in this page's IndexedDB. */
export const dictation = new Dictation({
  problem: dictationProblem,
  openMicrophone: (onSamples, signal, onLost) => withPhoneAudio(onSamples, () => liveMicrophone(onSamples, (blocks) => openMicrophone(blocks, { sampleRate: PCM_RATE, blockMs: BLOCK_MS, plain: true, watched: true })), signal, onLost),
  upload: (blob, name, author) => uploadRef(blob, name, undefined, undefined, author === undefined ? undefined : { beforeCall: () => checkAuthor(author) }),
  transcribe: async (params, author) => {
    if (author !== undefined) checkAuthor(author);
    return rpc.call('voice.transcribe', params);
  },
  now: () => Date.now(),
  // rpc rejects every pending call with 'unavailable' once the connection is closed.
  lost: (error) => error instanceof RpcError && error.code === 'unavailable' && rpc.status.peek() !== 'open',
  // A call made now would wait in rpc's queue and could go out as somebody else: hold the piece instead.
  offline: (author) => (author === undefined ? rpc.status.peek() !== 'open' : author !== untracked(localAuthor) || !authorConnected()),
  hold: (blob, name, owner, author) => takeStore.hold(blob, name, owner, author),
  drop: (key, author) => void takeStore.drop(key, author),
  notice: (note) => pushToast({ ...note, tone: 'info' }, 8000),
  direct: directHearing(),
});
