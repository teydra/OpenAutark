// Media library service: keeps one `media` row (+ media_fts) per stored file, links it to the
// working chat for a CEO's own 1:1 or an invite-only meeting when there are several CEOs, otherwise the first chat
// to show it (attachments and fileIds in its ```ui blocks,
// e.g. agent outputs stored by media/outputs.ts), probes header facts in the background (image
// size, duration, video size, PDF pages – one file at a time, event-driven), lists/searches media
// by name, description and tags and stores human/agent descriptions, emitting media.upserted for
// every visible change. Descriptions are never generated automatically: agents describe media
// when they look at them (the media.describe tool asks them to).
// MM6: what still uses a file and deleting it on the person's request (media/delete.ts). R41: the Media list's thumbnails (media/thumbs.ts).
// B-078: a probe whose blob is not here yet pulls it from a linked PC and tries again a few times, further apart
// (againIn with PACE.link, shared/flow/again.ts) until the blob exists; a person's recording becomes the message's text (dictation.ts).
// B-080 F4: bytes a pull brings later are probed when they land (arrived, devices/sync/blobs.ts onArrival), and at
// start every row still waiting for its probe whose bytes are here is probed once – no timer of its own.
// 17.11.2026 (task_d4pdwppg): a heavy video gets a light preview copy in the background (media/preview.ts) once its probe knows its size.
// Owns: the hook → row step, message → chat links and the probe queue. Never: changes FileStore
// behaviour or blob bytes, throws out of onFileStored (it runs inside every upload), or blocks an
// upload on a probe.

import { existsSync } from 'node:fs';
import type { Message } from '../../shared/model/chat.ts';
import type { MediaFilter, MediaInfo, MediaPatch, MediaThumb } from '../../shared/model/media.ts';
import type { MediaUses } from '../../shared/model/media-uses.ts';
import type { FileRef } from '../../shared/model/system.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { MediaApi } from '../rpc/extras.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import { ownChats } from '../chat/own-pair.ts';
import { FileRepo } from '../store/files.ts';
import { deleteFile, usesOf } from './delete.ts';
import { MediaLibrary } from './library.ts';
import { blockFileIds } from './outputs.ts';
import { countPdfPages, type PdfPageCounter } from './pdf-pages.ts';
import { kindOf, needsProbe, probeFile } from './probe.ts';
import { MediaRepo } from './repo.ts';
import { blobHere, Dictation } from './dictation.ts';
import { VoiceRetake } from '../voice/retake.ts';
import { againIn, PACE } from '../../shared/flow/again.ts';
import { PreviewMaker } from './preview.ts';
import { MediaThumbs } from './thumbs.ts';

const FILE_ID = /^[a-f0-9]{64}$/;
/** How often a probe waits for a missing blob (each wait longer, shared/flow/again.ts PACE.link). */
const BLOB_TRIES = 5;

// MM6 additions to the RPC side of the library (rpc/extras.ts MediaApi; handlers/media.ts).
declare module '../rpc/extras.ts' {
  interface MediaApi {
    /** What still uses a stored file (media.uses); of a message in one of `theirs` only its ids. */
    uses(fileId: string, theirs?: (chat: string) => boolean): MediaUses;
    /** Deletes the file and the confirmed messages that show it; 'conflict' while anything else uses it (media.delete). */
    delete(fileId: string, options?: { messageIds?: string[] }): Promise<void>;
    /** R41: the kept thumbnail of an image or a video's poster frame, made on the first ask (media/thumbs.ts); null when it has none. */
    thumb?(fileId: string): Promise<MediaThumb | null>;
  }
}

export interface MediaServiceDeps {
  /** Late-bound services; db, bus, clock, log, paths and host are usable already in the constructor. */
  services: () => RuntimeServices;
  /** PDF page counter (default: pdf.js, imported on the first PDF). */
  pdfPages?: PdfPageCounter;
  /** Timer for the waits while a blob is missing (tests pass their own; default an unref'd setTimeout). */
  later?: (fn: () => void, ms: number) => void;
}

export class MediaService implements MediaApi {
  private readonly deps: MediaServiceDeps;
  private readonly library: MediaLibrary;
  private readonly repo: MediaRepo;
  private readonly queue = new Set<string>(); // file ids waiting for their probe
  private readonly waits = new Map<string, number>(); // file id → tries while its blob was missing
  private running?: Promise<void>;
  /** B-080 F4: the first drain first queues the rows still waiting for a probe whose bytes are here. */
  private scanAtStart = true;
  /** B-078: a person's recording becomes the message's text (media/dictation.ts). */
  readonly dictation: Dictation;
  /** 20.12.2026: a voice message heard again, tagged, for an agent whose model cannot hear (voice/retake.ts). */
  readonly retake: VoiceRetake;
  /** 17.11.2026: the light preview copy of heavy videos (media/preview.ts). */
  private readonly previews: PreviewMaker;
  /** R41: thumbnails for the Media list (media/thumbs.ts). */
  private readonly thumbs: MediaThumbs;

  constructor(deps: MediaServiceDeps) {
    this.deps = deps;
    const s = deps.services();
    // Secrets are bound later by the composition root; read them through the getter.
    this.library = new MediaLibrary({ db: s.db, bus: s.bus, clock: s.clock, get secrets() { return deps.services().secrets; } });
    this.repo = new MediaRepo(s.db);
    this.previews = new PreviewMaker({ services: deps.services, emit: (info) => this.library.emit(info) });
    this.thumbs = new MediaThumbs({ services: deps.services, get: (fileId) => this.library.get(fileId) });
    s.bus.on('message.created', (message) => this.linkMessage(message));
    s.bus.on('message.updated', (message) => this.linkMessage(message));
    this.dictation = new Dictation({ services: deps.services, ...(deps.later ? { later: deps.later } : {}) });
    this.retake = new VoiceRetake(deps.services);
    this.running = this.drain(); // after the composition: the rows whose probe never ran (see scanAtStart)
  }

  /** B-080 F4: the bytes of `fileId` landed here (a pull, devices/sync/blobs.ts) – its row is probed when it waits for that. */
  arrived(fileId: string): void {
    try {
      const info = this.repo.get(fileId);
      if (info && needsProbe(info)) this.enqueue(fileId);
      else if (info?.kind === 'video') this.previews.consider(fileId);
    } catch (error) {
      this.safeLog('media arrival not probed', { id: fileId, error: String(error) });
    }
  }

  /**
   * Called by the FileStore hook (media/hook.ts) after every successful put/putPath, also for
   * content that was already stored (same sha256) – idempotent upsert. Returns at once; the
   * probe runs later.
   */
  onFileStored(file: FileRef, ctx?: { conversationId?: string }): void {
    try {
      if (this.previews.owns(file.id)) return; // a video's own preview copy is no medium of its own
      // A tool copy may never appear in a message. With several CEOs, scope one made in a chat that is not every CEO's
      // (a CEO's own, an invite-only meeting) before even its first event, but never turn another group's incidental
      // copies into searchable media for every agent in it.
      const id = ctx?.conversationId;
      const own = id ? ownChats(this.deps.services()) : undefined;
      const closed = id && own?.several && (own.inChat(id) || isRestricted(this.deps.services().chats.get(id)?.settings ?? {}));
      this.record(file, closed ? id : undefined);
    } catch (error) {
      this.safeLog('media row not recorded', { id: file.id, error: String(error) });
    }
  }

  list(filter: MediaFilter = {}, without: readonly string[] = []): MediaInfo[] {
    return this.library.list(filter, { kind: 'owner', without });
  }

  describe(fileId: string, patch: MediaPatch, by: string): MediaInfo {
    return this.library.describe(fileId, patch, by);
  }

  get(fileId: string): MediaInfo | undefined {
    return this.library.get(fileId);
  }

  uses(fileId: string, theirs?: (chat: string) => boolean): MediaUses {
    return usesOf(this.deps.services(), fileId, theirs);
  }

  async delete(fileId: string, options: { messageIds?: string[] } = {}): Promise<void> {
    this.queue.delete(fileId); // no probe for a file that is going
    await deleteFile(this.deps.services(), fileId, options.messageIds);
    this.thumbs.forget(fileId);
  }

  thumb(fileId: string): Promise<MediaThumb | null> {
    return this.thumbs.thumb(fileId);
  }

  /** Resolves once every queued probe has finished (tests, orderly shutdown). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
    await this.previews.idle();
  }

  // ------------------------------------------------------------------ internals

  private record(file: FileRef, conversationId: string | undefined): void {
    const now = this.deps.services().clock.now();
    const created = this.repo.insert({
      fileId: file.id, name: file.name, mime: file.mime, kind: kindOf(file.mime), conversationId,
      width: file.width, height: file.height, durationMs: file.durationMs, now,
    });
    // Reusing bytes for a tool must not claim an existing global file. An actual message
    // or generation still links a previously unlinked row (linkMessage, storeForRun).
    const info = this.repo.get(file.id);
    if (!info) return;
    if (created) this.library.emit(info);
    if (needsProbe(info)) this.enqueue(file.id);
    else if (info.kind === 'video') this.previews.consider(file.id);
  }

  /** Attachments and block files of a message belong to its chat unless an earlier chat claimed them. */
  private linkMessage(message: Message): void {
    try {
      const ids = new Set((message.attachments ?? []).map((attachment) => attachment.fileId));
      if (message.state === 'final' && message.kind === 'text') for (const id of blockFileIds(message.body)) ids.add(id);
      if (!ids.size) return;
      const s = this.deps.services();
      for (const fileId of ids) {
        if (!FILE_ID.test(fileId)) continue;
        if (!this.repo.get(fileId)) {
          // Stored before the library existed (or imported without the hook): record it now.
          const file = new FileRepo(s.db).get(fileId);
          if (file) this.record(file, message.conversationId);
          continue;
        }
        if (!this.repo.link(fileId, message.conversationId, s.clock.now())) continue;
        const info = this.repo.get(fileId);
        if (info) this.library.emit(info);
      }
    } catch (error) {
      this.safeLog('media link failed', { messageId: message.id, error: String(error) });
    }
  }

  private enqueue(fileId: string): void {
    this.queue.add(fileId);
    this.running ??= this.drain();
  }

  /** One probe at a time; `running` is cleared in the same tick the queue is seen empty. */
  private async drain(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve)); // let the upload finish first
    if (this.scanAtStart) { this.scanAtStart = false; this.queueStored(); this.previews.queueStored(); }
    for (;;) {
      const next = this.queue.values().next();
      if (next.done) { this.running = undefined; return; }
      this.queue.delete(next.value);
      try {
        await this.probe(next.value);
      } catch (error) {
        this.safeLog('media probe failed', { id: next.value, error: String(error) });
      }
    }
  }

  /** Header facts (size, duration, pages), stored with one event when something visible changed. */
  private async probe(fileId: string): Promise<void> {
    const s = this.deps.services();
    const info = this.repo.get(fileId);
    if (!info || !s.files || !needsProbe(info)) return;
    if (!(await blobHere(s, fileId))) { this.waitForBlob(fileId); return; }
    this.waits.delete(fileId);
    const facts = await probeFile({ path: s.files.path(fileId), mime: info.mime, size: info.size ?? 0 }, { pdfPages: this.deps.pdfPages ?? countPdfPages });
    if (!this.repo.setFacts(fileId, facts, s.clock.now())) return;
    const next = this.repo.get(fileId);
    if (next) this.library.emit(next);
    if (next?.kind === 'video') this.previews.consider(fileId); // its size and length are known now
  }

  /** B-080 F4: once at start – each row still waiting for its probe whose bytes are here (no pull for the others). */
  private queueStored(): void {
    try {
      const s = this.deps.services();
      if (!s.files) return;
      const rows = s.db.all<{ file_id: string }>(`SELECT file_id FROM media WHERE (kind IN ('audio', 'video') AND duration_ms IS NULL)
        OR (kind = 'image' AND width IS NULL) OR (mime LIKE 'application/pdf%' AND pages IS NULL)`);
      for (const { file_id: id } of rows) {
        const info = this.repo.get(id);
        if (!info || !needsProbe(info)) continue;
        let here = false;
        try { here = existsSync(s.files.path(id)); } catch { here = false; }
        if (here) this.queue.add(id);
      }
    } catch (error) {
      this.safeLog('waiting media not queued', { error: String(error) });
    }
  }

  /** A blob not here yet (stored on another PC): probed again later, further apart each time, a few times. */
  private waitForBlob(fileId: string): void {
    const tries = this.waits.get(fileId) ?? 0;
    if (tries >= BLOB_TRIES) { this.waits.delete(fileId); return; }
    this.waits.set(fileId, tries + 1);
    const later = this.deps.later ?? ((fn: () => void, ms: number) => { const timer = setTimeout(fn, ms); (timer as { unref?: () => void }).unref?.(); });
    later(() => this.enqueue(fileId), againIn(tries + 1, PACE.link));
  }

  private safeLog(message: string, data: Record<string, unknown>): void {
    try { this.deps.services().log.warn(message, data); } catch { /* never throw from the hook */ }
  }
}
