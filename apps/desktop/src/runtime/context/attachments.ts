// Text of attached files for the agent's input (≤ 8000 chars per file): text, PDF, Word, Excel, PowerPoint and
// transcripts of recordings. delta() looks up synchronously (cached text in the files row, else a bounded sync read of a
// text file); prepare() runs ahead of a turn: fetches bytes from another PC (devices/sync/blobs.ts needBlob), extracts
// PDFs and transcribes recordings. An unread one starts in the background and its message stays unseen until next turn.
// A failure never loops: a document with bytes here is "nothing readable"; a recording retries after a growing wait
// (againIn, PACE.work). Recordings are heard only while speech to text is on and hear-any.ts hearable() says so (or a
// service takes the file as it is, ≤ 25 MB), by RuntimeServices.stt.hearFile – no transcript cache here. A recording
// dictated into the message body (meta.dictation) is read as that text; a speaker's own track of a meeting's recording is
// never heard here (its words are in the transcript). For a turn on a model that cannot hear audio,
// prepare() also waits (≤ FILE_RETAKE_WAIT_MS) for a recording's hearing-again with the uncertainty tags (voice/retake.ts
// file(), owner 20.12.2026); the stored text is read with its notes (storedMarked). A model that hears gets the sound itself.
// Owns: the in-memory cache, delta()'s synchronous lookup and the async prepare().
// Never: parses PDFs synchronously, reads more than 64 KB here, transcribes itself or caches unbounded.

import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import type { RuntimeServices, SpeechToText } from '../contracts.ts';
import { needBlob } from '../devices/sync/blobs.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { FileRepo } from '../store/files.ts';
import { isTextMime } from '../files/mime.ts';
import { officeKind } from '../files/office.ts';
import { audioExtension, MAX_AUDIO_BYTES } from '../voice/transcribe.ts';
import { hearAgainIn, mayPass, storedMarked } from '../voice/hear-file.ts';
import { awaitRetakes, retakeFor } from '../voice/retake.ts';
import { hearable, hostDecodes } from '../media/hear-any.ts';
import { MediaRepo } from '../media/repo.ts';
import { dictated } from '../media/dictation.ts';
import { speakerTrack } from '../calls/recording-media.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';

/** Who reads the attachments: the turn's chat and model (one that cannot hear waits for a recording's tagged hearing). */
export interface Reader { conversationId?: string; model?: Pick<ModelInfo, 'engine' | 'model' | 'caps' | 'functions'> }

/** B-078: a dictation's recording – its transcript is the message's own text. */
export const DICTATED = 'dictation – its words are the message text';
/** One person's file beside a meeting's mix. */
export const OWN_TRACK = 'one speaker\'s own track, for editing – the words are in the transcript';

export const FILE_TEXT_CHARS = 8000;
const SYNC_READ_BYTES = 64 * 1024;
const CACHE_ENTRIES = 48;
const TRANSCRIPT_MORE = `media.transcribe with from: ${FILE_TEXT_CHARS} reads on`;
export const NO_TRANSCRIPT = {
  missing: 'no transcript – speech to text is not set up',
  off: 'no transcript – speech to text is turned off',
  large: 'no transcript – the recording is over 25 MB, too long to transcribe; ask for a shorter take',
} as const;

/** What delta() can show for one attachment now. */
export interface AttachmentText {
  text?: string;
  /** Extraction or transcription is running; the message stays unseen until it is done. */
  pending: boolean;
  /** A recording without transcript: why (shown to the agent instead of the text). */
  note?: string;
}

function clip(text: string, more?: string): string {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  return clean.length > FILE_TEXT_CHARS ? `${clean.slice(0, FILE_TEXT_CHARS)}… (truncated${more ? `; ${more}` : ''})` : clean;
}

function extractable(mime: string): boolean {
  return isTextMime(mime) || mime === 'application/pdf' || officeKind(mime) !== undefined; // wave 2: .docx/.xlsx/.pptx like PDFs (files/office.ts)
}

/** Audio and video attachments: transcribed instead of extracted. */
export function isRecording(mime: string): boolean {
  const type = mime.split(';')[0].trim().toLowerCase();
  return type.startsWith('audio/') || type.startsWith('video/');
}

const now = (s: RuntimeServices) => (typeof s.clock?.now === 'function' ? s.clock.now() : Date.now()); // test fakes may have no clock

/** The user-safe reason of a failed transcription, as one short clause. */
function reasonOf(error: unknown): string {
  const message = error instanceof WorkforceError ? error.message.trim().replace(/\.$/, '') : '';
  return message ? `no transcript – ${message.charAt(0).toLowerCase()}${message.slice(1)}` : 'no transcript – the transcription failed';
}

export class AttachmentTexts {
  private readonly services: () => RuntimeServices;
  private readonly cache = new Map<string, string | null>(); // fileId → clipped text of a document ('' = nothing readable, null = its bytes were not here); recordings are stored with the file
  private readonly inflight = new Set<string>();
  private readonly hearing = new Map<string, Promise<void>>(); // fileId → running transcription
  private readonly failed = new Map<string, { note: string; tries: number; until: number }>(); // fileId → why there is no transcript, how often it failed, and when a later turn may try again

  constructor(services: () => RuntimeServices) {
    this.services = services;
  }

  /** Text for a file now, or `pending` while a background extraction/transcription runs. */
  text(file: Attachment): AttachmentText {
    if (isRecording(file.mime)) {
      const known = this.recording(file);
      if (known !== 'transcribe') return known;
      void this.hear(file.fileId);
      return { pending: true };
    }
    if (!extractable(file.mime)) return { pending: false };
    const known = this.cache.get(file.fileId);
    if (typeof known === 'string') return { text: known || undefined, pending: false };
    const s = this.services();
    let cached: string | undefined;
    try { cached = new FileRepo(s.db).cachedText(file.fileId); } catch { cached = undefined; }
    if (cached !== undefined) return { text: this.remember(file.fileId, cached) || undefined, pending: false };
    if (known === null && !existsSync(s.files.path(file.fileId))) return { pending: false }; // tried without its bytes: again once they are here
    if (isTextMime(file.mime)) {
      const read = this.readSync(file.fileId);
      if (read !== undefined) return { text: this.remember(file.fileId, read) || undefined, pending: false };
    }
    this.extractInBackground(file.fileId);
    return { pending: true };
  }

  /**
   * Brings the bytes of the given attachments here, extracts their text (PDFs included) and transcribes recordings so
   * text() finds it. B-080: the missing bytes are pulled all at once – their pulls share one dial of a PC without a
   * live link (devices/mesh.ts keeps one dial per PC in flight), so three images on a sleeping PC cost one dial, not three.
   */
  async prepare(files: Attachment[], reader?: Reader): Promise<void> {
    const s = this.services();
    // A dictation's words are the message's body (synced with the row), a speaker's track's are in the transcript: no bytes needed.
    const wanted = files.filter((file) => !(isRecording(file.mime) && (dictated(s.db, file.fileId) || speakerTrack(s.db, file.fileId))));
    await Promise.all(wanted.map(async (file) => {
      try { if (!existsSync(s.files.path(file.fileId))) await needBlob(s, file.fileId); } catch { /* the read below finds what is missing */ }
    }));
    // Rule 3 (owner 20.12.2026): a reader that cannot hear gets a recording heard again, with notes (voice/retake.ts).
    const retake = reader?.model ? retakeFor(s, reader.model) : undefined;
    const again: Promise<boolean>[] = [];
    for (const file of wanted) {
      const recording = isRecording(file.mime);
      if (recording) {
        // A transcription another turn's delta started is awaited too, so this turn gets the text.
        if (this.hearing.has(file.fileId) || this.recording(file) === 'transcribe') await this.hear(file.fileId);
        if (retake?.wantsFile(file.fileId)) again.push(retake.file(file.fileId, reader?.conversationId));
        continue;
      }
      if (extractable(file.mime) && typeof this.cache.get(file.fileId) !== 'string') await this.read(file.fileId);
    }
    await awaitRetakes(again);
  }

  /** A recording's transcript or the reason it has none, or 'transcribe' when one should run now. */
  private recording(file: Attachment): AttachmentText | 'transcribe' {
    const s = this.services();
    if (dictated(s.db, file.fileId)) return { pending: false, note: DICTATED }; // B-078: its words are the message's own text
    // The text stored with the file – by the hearing on arrival, media.transcribe, an earlier turn or the tagged hearing-again
    // (voice/hear-file.ts, voice/retake.ts): its notes under the words, MARKS_LEGEND explains them (context/render.ts).
    const stored = storedMarked(s.db, file.fileId);
    if (stored) return { text: clip(stored, TRANSCRIPT_MORE), pending: false };
    if (speakerTrack(s.db, file.fileId)) return { pending: false, note: OWN_TRACK };
    if (this.hearing.has(file.fileId)) return { pending: true };
    const failed = this.failed.get(file.fileId);
    if (failed && now(s) < failed.until) return { pending: false, note: failed.note }; // else its wait is over: once more
    const unheard = this.unheard(file, s);
    if (unheard) return { pending: false, note: unheard };
    const stt: SpeechToText | undefined = s.stt; // test fakes may have none
    const state = stt ? stt.state() : 'missing';
    if (state !== 'ready') return { pending: false, note: NO_TRANSCRIPT[state] };
    return 'transcribe';
  }

  /**
   * Why a recording cannot be transcribed, or undefined: B-058 hearable() by the attachment's or the media
   * library's measured length (a long one is heard in part) – else, where the host decodes nothing, a format
   * a transcription service takes as it is, up to 25 MB.
   */
  private unheard(file: Attachment, s: RuntimeServices): string | undefined {
    let probed: number | undefined;
    try { probed = new MediaRepo(s.db).get(file.fileId)?.durationMs; } catch { probed = undefined; }
    const gate = hearable({ mime: file.mime, name: file.name, durationMs: file.durationMs ?? probed }, hostDecodes(s));
    if (gate.ok) return undefined;
    const asIs = audioExtension(file.mime, file.name) !== undefined;
    if (asIs && file.size <= MAX_AUDIO_BYTES) return undefined;
    if (asIs) return NO_TRANSCRIPT.large;
    const reason = gate.reason.trim().replace(/\.$/, '');
    return `no transcript – ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`;
  }

  /** Hears the file through RuntimeServices.stt.hearFile (which stores the text); a failure is remembered with its reason. */
  private hear(fileId: string): Promise<void> {
    const running = this.hearing.get(fileId);
    if (running) return running;
    const s = this.services();
    const job = Promise.resolve()
      .then(() => s.stt.hearFile(fileId, { purpose: 'file' }))
      .then(() => { this.failed.delete(fileId); })
      .catch((error: unknown) => {
        // never "pending" again for this file … unless the failure may pass (busy, no network, a limit): after its wait a later turn tries again (each wait longer).
        const tries = (this.failed.get(fileId)?.tries ?? 0) + 1;
        this.boundedSet(this.failed, fileId, { note: reasonOf(error), tries, until: mayPass(error) ? now(s) + hearAgainIn(tries) : Infinity });
        s.log.debug('attachment transcription failed', { fileId, error: String(error) });
      })
      .finally(() => this.hearing.delete(fileId));
    this.hearing.set(fileId, job);
    return job;
  }

  /** Caches a file's text as the file has it. */
  private remember(fileId: string, text: string): string {
    const value = clip(text);
    this.boundedSet(this.cache, fileId, value);
    return value;
  }

  /** Bounded insert: the oldest entry goes first. */
  private boundedSet<T>(map: Map<string, T>, key: string, value: T): void {
    if (map.size >= CACHE_ENTRIES && !map.has(key)) map.delete(map.keys().next().value as string);
    map.set(key, value);
  }

  private readSync(fileId: string): string | undefined {
    let fd: number | undefined;
    try {
      fd = openSync(this.services().files.path(fileId), 'r');
      const buffer = Buffer.alloc(SYNC_READ_BYTES);
      const bytes = readSync(fd, buffer, 0, buffer.length, 0);
      return new TextDecoder('utf-8').decode(buffer.subarray(0, bytes)).replace(/�+$/u, '');
    } catch {
      return undefined;
    } finally {
      if (fd !== undefined) try { closeSync(fd); } catch { /* already closed */ }
    }
  }

  private extractInBackground(fileId: string): void {
    if (this.inflight.has(fileId)) return;
    this.inflight.add(fileId);
    void this.read(fileId).finally(() => this.inflight.delete(fileId));
  }

  /** The one document read. It asks for the whole stored text, so clip() normalises line endings before it cuts. */
  private async read(fileId: string): Promise<void> {
    const s = this.services();
    try {
      this.remember(fileId, (await s.files.text(fileId)) ?? '');
    } catch (error) {
      // With the bytes here it is nothing readable (no PDF re-parse every turn); without them it is not read yet.
      this.boundedSet(this.cache, fileId, existsSync(s.files.path(fileId)) ? '' : null);
      s.log.debug('attachment text extraction failed', { fileId, error: String(error) });
    }
  }
}
