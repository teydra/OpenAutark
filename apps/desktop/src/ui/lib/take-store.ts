// B-082 (decision 6): a dictation piece whose upload failed (link down, phone offline) waits here – in the page's one
// outbox (lib/outbox.ts, 'held-dictation-v2:<author>:<key>' for chats), so it plays at once and survives a reload. flush() uploads the held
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
import { localAuthor } from './draft-author.ts';
import { Outbox, pageStorage, type Delivered, type Delivery, type KeyValue } from './outbox.ts';

/** A held piece's chip fileId starts with this ('/' never occurs in a file id). */
export const HELD_PREFIX = 'held/';
// Even the chip id identifies its scope. A copied chip cannot claim, play or discard a different draft's bytes.
export function boundPiece(scope: string, chatRef: string, id: string): string {
  return `v2/${encodeURIComponent(scope)}/${encodeURIComponent(chatRef)}/${id}`;
}

export function isHeldFor(key: string, scope: string, chatRef: string): boolean {
  const prefix = boundPiece(scope, chatRef, '');
  return !!scope && !!chatRef && key.startsWith(prefix) && key.length > prefix.length && !key.slice(prefix.length).includes('/');
}

// The old dictation:<key> entries name no author: chat/earlier-unsent.ts gives those of a chat to its field; the others stay.
type Upload = (blob: Blob, name: string, owner: string | undefined, key: string, chatRef?: string) => Promise<FileRef>;
type Accept = (held: HeldTake) => Promise<boolean>;
type Report = (held: HeldTake, ref: FileRef) => unknown; // false: the draft has not been saved; keep the bytes

export interface HeldTake {
  key: string;
  name: string;
  size: number;
  /** When it was held (epoch ms). */
  at: number;
  /** The draft whose chip it is; absent for a field that cannot hold a chip. */
  owner?: string;
  /** A bound piece follows this reference, never its original chat number (owner). */
  chatRef?: string;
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

class AuthorTakes {
  private readonly box: Outbox<Stored>;
  private readonly urls = new Map<string, string>();
  /** Deleted, or handed to a Send: no list shows it and no flush uploads it. */
  private readonly dropped = new Set<string>();
  /** Of those, the ones a Send has: their bytes stay until it drops them itself. */
  private readonly taken = new Set<string>();
  // A Send can claim and return a piece while a previous upload is still in flight.
  private readonly returned = new Map<string, Stored>();
  private readonly delivery: Delivery;
  /** How the last flush() said to upload and to report (the loop's own rounds use it; none before the first flush). */
  private way: { upload: Upload; onUploaded: Report; ready: () => boolean; accept?: Accept } | undefined;
  private seq = 0;
  private readonly now: () => number;

  private readonly scope: string;

  constructor(scope: string, kv: KeyValue | null, now: () => number, chat: boolean) {
    this.scope = scope;
    const prefix = chat ? `held-dictation-v2:${scope}:` : `held-dictation:${scope}:`;
    this.box = new Outbox<Stored>({ prefix, key: (entry) => entry.key, at: (entry) => entry.at,
      valid: (value): value is Stored => valid(value) && (chat
        ? typeof value.chatRef === 'string' && isHeldFor(value.key, scope, value.chatRef)
        : value.chatRef === undefined && !value.key.includes('/')),
    }, kv);
    this.now = now;
    // a dropped piece is passed by, and nothing is tried before a caller said how to upload and report
    this.delivery = this.box.delivery((entry) => this.upload(entry), { list: async () => {
      const way = this.way;
      if (!way?.ready()) return [];
      const list = await this.entries();
      if (!way.accept) return list;
      const ready: Stored[] = [];
      for (const entry of list) if (await way.accept(view(entry))) ready.push(entry);
      return ready;
    }, retain: () => true });
  }

  /** Holds a piece (memory at once, IndexedDB when it can). */
  async hold(blob: Blob, name: string, owner?: string, chatRef?: string): Promise<HeldTake> {
    const at = this.now();
    const id = `${at.toString(36)}-${(++this.seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const key = chatRef ? boundPiece(this.scope, chatRef, id) : id;
    const entry: Stored = { key, name, size: blob.size, at, ...(owner ? { owner } : {}), ...(chatRef ? { chatRef } : {}), blob };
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
    this.taken.add(key);
    const entry = await this.box.get(key);
    return entry?.key === key ? { blob: entry.blob, name: entry.name } : undefined;
  }

  /** A refused line gives a piece back under its own chip; true once storage holds it – until then the line keeps its copy. */
  putBack(key: string, blob: Blob, name: string, owner: string, chatRef?: string): Promise<boolean> {
    this.dropped.delete(key);
    this.taken.delete(key);
    const entry = { key, name, size: blob.size, at: this.now(), owner, ...(chatRef ? { chatRef } : {}), blob };
    this.returned.set(key, entry);
    return this.box.put(entry);
  }

  available(key: string): boolean { return !this.dropped.has(key); }

  /** Every held piece, oldest first. */
  async list(): Promise<HeldTake[]> {
    return (await this.entries()).map(view);
  }

  /** A held piece's audio as an object URL (made once), for its chip's play button. */
  async url(key: string): Promise<string | undefined> {
    const known = this.urls.get(key);
    if (known) return known;
    const entry = await this.box.get(key);
    if (!entry || entry.key !== key || this.dropped.has(key) || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
    const url = URL.createObjectURL(entry.blob);
    this.urls.set(key, url);
    return url;
  }

  /** Deletes a held piece (the person removed its chip, or its take was discarded). */
  async drop(key: string): Promise<void> {
    this.dropped.add(key);
    this.taken.delete(key);
    await this.forget(key);
  }

  /**
   * Uploads the held pieces, oldest first; each uploaded one leaves the store and goes to `onUploaded` (unless it was
   * deleted meanwhile). The first failed upload ends the round: the link is still down. One round at a time, by the
   * outbox's one loop – which, once a caller has said how to upload, also runs it after every (re)connect and after a wait.
   */
  flush(upload: Upload, onUploaded: Report, ready: () => boolean, accept?: Accept): Promise<void> {
    this.way = { upload, onUploaded, ready, accept };
    this.delivery.start();
    return this.delivery.run();
  }

  /** One piece to the PC: 'sent' once uploaded and reported (or deleted meanwhile: the next piece goes on), 'waiting' when
   * the upload failed, its author is not at this page any more, its draft was not saved, or a Send has it. */
  private async upload(entry: Stored): Promise<Delivered> {
    const way = this.way;
    // A take() in flight is the Send's to drop, only once its own copy is safe; a deleted piece holds nobody up.
    const gone = (): Delivered | undefined => {
      if (this.dropped.has(entry.key)) return this.taken.has(entry.key) ? 'waiting' : 'sent';
      const back = this.returned.get(entry.key);
      return back && back !== entry ? 'sent' : undefined;
    };
    if (!way?.ready()) return 'waiting';
    if (gone()) return gone()!;
    try {
      const ref = await way.upload(entry.blob, entry.name, entry.owner, entry.key, entry.chatRef);
      if (gone()) return gone()!;
      if (!way.ready()) return 'waiting';
      if (way.accept && !await way.accept(view(entry))) return 'waiting';
      if (gone()) return gone()!;
      if (!way.ready()) return 'waiting';
      const kept = await way.onUploaded(view(entry), ref) === false;
      if (gone()) return gone()!;
      if (kept || !way.ready()) return 'waiting';
      await this.forget(entry.key);
      return 'sent';
    } catch { return gone() ?? 'waiting'; }
  }

  private async entries(): Promise<Stored[]> {
    return (await this.box.list()).filter((entry) => !this.dropped.has(entry.key));
  }

  private async forget(key: string): Promise<void> {
    this.dropped.add(key);
    this.returned.delete(key);
    const url = this.urls.get(key);
    if (url) { this.urls.delete(key); try { URL.revokeObjectURL(url); } catch { /* gone already */ } }
    await this.box.remove(key);
  }
}

/** Every author has a separate outbox, send loop, object URLs and in-flight claims. A delayed
 * write or handover to Send uses the author captured before the first await. */
export class TakeStore {
  private readonly authors = new Map<string, AuthorTakes>();
  private readonly rounds = new Map<string, { fields: Promise<void>; chats: Promise<void>; both: Promise<void> }>();
  private readonly kv: KeyValue | null;
  private readonly now: () => number;

  constructor(kv: KeyValue | null, now: () => number = Date.now) {
    this.kv = kv;
    this.now = now;
  }

  private for(scope: string, chat = false): AuthorTakes {
    const id = chat ? 'chat/' + scope : scope;
    if (!this.authors.has(id)) this.authors.set(id, new AuthorTakes(scope, scope ? this.kv : null, this.now, chat));
    return this.authors.get(id)!;
  }

  private owner(key: string, scope: string, chatRef?: string): AuthorTakes | undefined {
    if (chatRef === undefined) return key.includes('/') ? undefined : this.for(scope);
    return isHeldFor(key, scope, chatRef) ? this.for(scope, true) : undefined;
  }

  hold(blob: Blob, name: string, owner?: string, scope = localAuthor(), chatRef?: string): Promise<HeldTake> {
    return this.for(scope, !!chatRef).hold(blob, name, owner, chatRef);
  }

  available(held: HeldTake, scope: string): boolean {
    return this.owner(held.key, scope, held.chatRef)?.available(held.key) === true;
  }

  async take(key: string, scope = localAuthor(), chatRef?: string) {
    return this.owner(key, scope, chatRef)?.take(key);
  }

  async drop(key: string, scope = localAuthor(), chatRef?: string) {
    return this.owner(key, scope, chatRef)?.drop(key);
  }

  async putBack(key: string, blob: Blob, name: string, owner: string, scope = localAuthor(), chatRef?: string) {
    return this.owner(key, scope, chatRef)?.putBack(key, blob, name, owner, chatRef) ?? false;
  }

  async list(): Promise<HeldTake[]> {
    const scope = localAuthor();
    const held = await Promise.all([this.for(scope).list(), this.for(scope, true).list()]);
    return scope === localAuthor() ? held.flat().sort((a, b) => a.at - b.at) : [];
  }

  async url(key: string, chatRef?: string): Promise<string | undefined> {
    const scope = localAuthor();
    const url = await this.owner(key, scope, chatRef)?.url(key);
    return scope === localAuthor() ? url : undefined;
  }

  flush(upload: Upload, onUploaded: Report, ready = () => true, accept?: Accept): Promise<void> {
    const scope = localAuthor();
    const here = () => localAuthor() === scope && ready();
    const fields = this.for(scope).flush(upload, onUploaded, here, accept);
    const chats = this.for(scope, true).flush(upload, onUploaded, here, accept);
    const round = this.rounds.get(scope);
    if (round?.fields === fields && round.chats === chats) return round.both;
    const both = Promise.all([fields, chats]).then(() => undefined);
    this.rounds.set(scope, { fields, chats, both });
    return both;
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
