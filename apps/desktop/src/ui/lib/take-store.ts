// B-082 (decision 6): a dictation piece whose upload failed (link down, phone offline) waits here – in the page's one
// outbox (lib/outbox.ts, 'dictation:<key>'), so it plays at once and survives a reload. flush() uploads the held
// pieces, oldest first, once the link is back; each one uploaded leaves the store and is reported (composer/voice.ts
// swaps its chip for the uploaded file). In a draft a held piece is an audio chip whose fileId is HELD_PREFIX + key
// (no file id: the runtime never stores it in a draft) and whose type is the piece's own (a WAV – the one format, Einfach-
// Runde 29.11.2026). A chat line sent with a held chip takes the piece (take) into its own entry (chat/pending-sends.ts),
// which uploads it before the line goes, and drops it here once that entry is kept.
// Einfach-Runde 29.11.2026: one send loop (lib/outbox.ts) and one waiting rule (shared/flow/again.ts).
// Owns: the held pieces and their object URLs. Never: hears, keeps a piece after it was uploaded or deleted, or holds
// anything but dictation audio.

import type { Attachment } from '../../shared/model/chat.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { Outbox, pageStorage, type Delivered, type Delivery, type KeyValue } from './outbox.ts';

/** A held piece's chip fileId starts with this ('/' never occurs in a file id). */
export const HELD_PREFIX = 'held/';
const KEY_PREFIX = 'dictation:';

export interface HeldTake {
  key: string;
  name: string;
  size: number;
  /** When it was held (epoch ms). */
  at: number;
  /** The draft whose chip it is; absent for a field that cannot hold a chip. */
  owner?: string;
  /** The piece's type: audio/wav (an older page may have held audio/ogg). */
  mime?: string;
}

interface Stored extends HeldTake { blob: Blob }

function valid(value: unknown): value is Stored {
  const entry = value as Partial<Stored> | null;
  return !!entry && typeof entry.key === 'string' && typeof entry.name === 'string' && typeof entry.at === 'number'
    && typeof Blob !== 'undefined' && entry.blob instanceof Blob && entry.blob.size > 0;
}

const view = ({ blob, ...held }: Stored): HeldTake => ({ ...held, mime: blob.type || 'audio/wav' });

export class TakeStore {
  private readonly box: Outbox<Stored>;
  private readonly urls = new Map<string, string>();
  private readonly dropped = new Set<string>();
  private readonly delivery: Delivery;
  /** How the last flush() said to upload and to report (the loop's own rounds use it; none before the first flush). */
  private way: { upload: (blob: Blob, name: string) => Promise<FileRef>; onUploaded: (held: HeldTake, ref: FileRef) => void } | undefined;
  private seq = 0;
  private readonly now: () => number;

  constructor(kv: KeyValue | null, now: () => number = Date.now) {
    this.box = new Outbox({ prefix: KEY_PREFIX, key: (entry) => entry.key, at: (entry) => entry.at, valid }, kv);
    this.now = now;
    // a dropped piece is passed by, and nothing is tried before a caller said how to upload and report
    this.delivery = this.box.delivery((entry) => this.upload(entry), { list: async () => (this.way ? this.entries() : []) });
  }

  /** Holds a piece (memory at once, IndexedDB when it can). */
  async hold(blob: Blob, name: string, owner?: string): Promise<HeldTake> {
    const at = this.now();
    const key = `${at.toString(36)}-${(++this.seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const entry: Stored = { key, name, size: blob.size, at, ...(owner ? { owner } : {}), blob };
    await this.box.put(entry);
    return view(entry);
  }

  /**
   * A held piece's audio for a sent chat line, which carries it on in its own outbox entry: from here on no flush uploads
   * it and no list shows it; the line drops it once its entry is kept (a page that ends in between still has the piece).
   */
  async take(key: string): Promise<{ blob: Blob; name: string } | undefined> {
    if (this.dropped.has(key)) return undefined;
    this.dropped.add(key);
    const entry = await this.box.get(key);
    return entry && { blob: entry.blob, name: entry.name };
  }

  /** A refused line gives a piece back under its own chip; true once storage holds it – until then the line keeps its copy. */
  putBack(key: string, blob: Blob, name: string, owner: string): Promise<boolean> {
    this.dropped.delete(key);
    return this.box.put({ key, name, size: blob.size, at: this.now(), owner, blob });
  }

  /** Every held piece, oldest first. */
  async list(): Promise<HeldTake[]> {
    return (await this.entries()).map(view);
  }

  /** A held piece's audio as an object URL (made once), for its chip's play button. */
  async url(key: string): Promise<string | undefined> {
    const known = this.urls.get(key);
    if (known) return known;
    const entry = await this.box.get(key);
    if (!entry || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
    const url = URL.createObjectURL(entry.blob);
    this.urls.set(key, url);
    return url;
  }

  /** Deletes a held piece (the person removed its chip, or its take was discarded). */
  async drop(key: string): Promise<void> {
    this.dropped.add(key);
    await this.forget(key);
  }

  /**
   * Uploads the held pieces, oldest first; each uploaded one leaves the store and goes to `onUploaded` (unless it was
   * deleted meanwhile). The first failed upload ends the round: the link is still down. One round at a time, by the
   * outbox's one loop – which, once a caller has said how to upload, also runs it after every (re)connect and after a wait.
   */
  flush(upload: (blob: Blob, name: string) => Promise<FileRef>, onUploaded: (held: HeldTake, ref: FileRef) => void): Promise<void> {
    this.way = { upload, onUploaded };
    this.delivery.start();
    return this.delivery.run();
  }

  /** One piece to the PC: 'sent' once uploaded (or deleted meanwhile), 'waiting' when the upload failed. */
  private async upload(entry: Stored): Promise<Delivered> {
    const way = this.way;
    if (!way || this.dropped.has(entry.key)) return 'sent';
    let ref: FileRef;
    try { ref = await way.upload(entry.blob, entry.name); } catch { return 'waiting'; }
    if (this.dropped.has(entry.key)) return 'sent';
    await this.forget(entry.key);
    way.onUploaded(view(entry), ref);
    return 'sent';
  }

  private async entries(): Promise<Stored[]> {
    return (await this.box.list()).filter((entry) => !this.dropped.has(entry.key));
  }

  private async forget(key: string): Promise<void> {
    const url = this.urls.get(key);
    if (url) { this.urls.delete(key); try { URL.revokeObjectURL(url); } catch { /* gone already */ } }
    await this.box.remove(key);
  }
}

/** A held piece as the draft's audio chip. */
export function heldAttachment(held: HeldTake): Attachment {
  return { fileId: HELD_PREFIX + held.key, name: held.name, mime: held.mime ?? 'audio/wav', size: held.size };
}

/** The held piece's key of a chip's fileId, or undefined for an uploaded file. */
export function heldKey(fileId: string): string | undefined {
  return fileId.startsWith(HELD_PREFIX) ? fileId.slice(HELD_PREFIX.length) : undefined;
}

/** This page's held pieces. */
export const takeStore = new TakeStore(pageStorage);
