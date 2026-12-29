// What a dictation take is made of (lib/dictation.ts runs it): how it is heard and through what, its pieces and where each one is
// stored, what a finished take gives, and the two ways it fails: nothing was heard, or a newer start or a cancel came first.
// Owns: these types and errors, and which piece is worth keeping. Never: a microphone, an upload, a take that runs.

import type { ResultOf } from '../../shared/api/methods.ts';
import type { HeardBy } from '../../shared/api/methods-app.ts';
import type { FileRef } from '../../shared/model/system.ts';
import type { MarkedText, TextMarks } from '../../shared/voice/marks.ts';
import type { SpokenPiece, TakeSound } from '../../shared/voice/stamps.ts';
import type { DirectHearing } from './dictation-direct.ts';
import type { Microphone } from './microphone.ts';
import type { Pcm16Encoder } from './pcm.ts';
import type { DictationSamples } from './phone-audio.ts';
import type { PieceCutter } from './take-pieces.ts';
import type { HeldTake } from './take-store.ts';

/** A piece at least this long is kept when it was not heard (B-082: from 1 s on). */
export const KEEP_TAKE_MS = 1000;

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
  upload(blob: Blob, name: string, author?: string, chatRef?: string): Promise<FileRef>;
  transcribe(params: { fileId: string; language?: string; chatId?: string; before?: string; voicedWindow?: true }, author?: string, chatRef?: string): Promise<ResultOf<'voice.transcribe'>>;
  now(): number;
  /** The transcription call was lost with the connection, not answered (absent: never). */
  lost?(error: unknown): boolean;
  /** The author cannot be reached for now (link down, somebody else here): a piece is held at once instead of waiting (absent: never). */
  offline?(author?: string): boolean;
  /** Holds a piece whose upload failed until the link is back (absent: such a piece is lost). */
  hold?(blob: Blob, name: string, owner?: string, author?: string, chatRef?: string): Promise<HeldTake>;
  /** Deletes a held piece (its take was discarded). */
  drop?(key: string, author?: string, chatRef?: string): void;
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

/** Something that listens by itself at this PC while the take is recorded (settings/claude-ear.ts); live-ear.ts asks it. */
export interface LiveEar {
  /** Before the microphone opens. false: it does not listen, and the take is heard the usual way; DictationCancelled: nothing else hears, the person is being asked. */
  start(): Promise<boolean>;
  /** Its words ('' when it heard none). */
  stop(): Promise<string>;
  cancel(): void;
  /** Neither it nor anything else heard the take; `kept`: the recording is still there. */
  missed(kept: boolean): void;
}

/** How a take is heard: the language hint, the local preview key and original chat reference, the draft its held pieces belong to, who records it. */
export interface HearOptions {
  language?: string;
  /** Local preview and cancellation only. Never sent as transcription context. */
  chatId?: string;
  chatRef?: string;
  owner?: string;
  /** localAuthor() as the take began (absent: this page's connection, whoever it is – the recorder's live words). */
  author?: string;
  /** false: pieces are only stored while recording (nothing can hear right now); finish() still hears them. */
  hear?: boolean;
  /** Listens beside the recording: its words are the take's; the pieces are heard only when it has none. */
  live?: LiveEar;
}

export type Stored = { ref: FileRef } | { held: HeldTake } | { error: unknown };

/** A piece's file as it goes up: always a 16 kHz WAV. A whole take's `sound`: that too, or Ogg Opus (audio/ogg) once it is long (ogg-opus.ts). */
export interface TakeFile { blob: Blob; name: string; author?: string }

/** `stored`: its upload, started at once – or only once needed while the phone hears by itself (storedOf). `holding`: its one place in this page (holdPiece). */
export interface TakePiece { file: TakeFile; recognition?: Uint8Array; lengthMs: number; sound?: TakeSound; words?: SpokenPiece['words']; owner?: string; author?: string; chatRef?: string; stored?: Promise<Stored>; holding?: Promise<Stored>; tried: boolean; voiceless?: true; heard?: MarkedText; error?: unknown; missedBy?: Exclude<HeardBy, 'plan'>; fallback?: true }

export interface Take {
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

export function errorText(cause: unknown): string {
  return cause instanceof Error && cause.message ? cause.message : 'The transcription failed.';
}

export function keptOf(stored: Stored, piece: TakePiece): KeptPiece | null {
  const error = piece.error === undefined ? {} : { error: errorText(piece.error) };
  if ('ref' in stored) return { ref: stored.ref, lengthMs: piece.lengthMs, ...error };
  if ('held' in stored) return { held: stored.held, lengthMs: piece.lengthMs, ...error };
  return null;
}
