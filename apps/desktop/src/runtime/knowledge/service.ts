// Memory: a folder tree of Markdown notes (memory-tree.ts, <data>/memory). The files are the only truth: any app may edit them, they
// travel between the person's PCs as files, and a note's one summary line and tags make it findable. search() is the one search over
// notes, skills, secrets, chats and saved runs (search.ts); a note's id is its path ('/' written ':').
// Owns: reading and writing notes. Never: a list of memory in a prompt, a second copy of a note in the database, a model call.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Bus } from '../bus.ts';
import type { Clock, KnowledgeService, Logger, RuntimeServices } from '../contracts.ts';
import type { RootEvent, RootWatcher } from '../root/watcher.ts';
import type { OwnWrites } from '../root/text-doc.ts';
import type { Db } from '../db/database.ts';
import type { KnowledgeItem, KnowledgeListFilter, RecallPiece, SearchBy, SearchHit } from '../../shared/model/knowledge.ts';
import type { MemoryFile, MemoryWriteInput, MemoryWriteResult } from '../../shared/model/memory.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { agentReach } from './acl.ts';
import { forgetBlobsBelow, noteBlobs, scanChanged } from './memory-blobs.ts';
import {
  MEMORY_ENTRY, MemoryTree, PINNED_DIR, folderOfScope, folderOfWholeScope, holdsAt, itemOfEntry, memoryId, sameEntry, scopeOfPath, unpinnedPath, withPinned, type MemoryEntry,
} from './memory-tree.ts';
import { normalScopeId } from './scope-id.ts';
import { openKnowledge, type Opened } from './open.ts';
import { Searcher } from './search.ts';
import { Tagger } from './tagger.ts';
import { PeopleFacts } from './people-facts.ts';
import { forgetPersonNote, keepPersonNote, syncPersonMemory } from './pc-memory.ts';

/** Pinned notes read per place for a prompt at most. */
const PINNED_READ = 200;

export interface KnowledgeServiceOptions {
  db: Db;
  clock: Clock;
  log?: Logger;
  bus?: Bus;
  /** Replaces known secret values with handles before anything is stored. */
  redact?: (text: string) => string;
  /** The memory tree; default <folder of the database file>/memory (an in-memory database: a temporary folder). */
  root?: string;
  /** Told about the store's own writes (the data folder watcher): their events are no outside edit. */
  writes?: OwnWrites;
  /** The runtime, for what the search reads beside the notes (skills, secrets, home project); without it: notes, chats, answers. */
  services?: () => RuntimeServices;
  /** Gap b4 G6: this PC's folder of person notes beside the companies (pc-memory.ts); undefined: none here. */
  personMemory?: () => string | undefined;
}

export class KnowledgeStore implements KnowledgeService {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly log?: Logger;
  private readonly bus?: Bus;
  private readonly redact: (text: string) => string;
  readonly tree: MemoryTree;
  private rootDir?: string;
  private readonly searcher: Searcher;
  private readonly services?: () => RuntimeServices;
  private unwatch?: () => void;
  private tagger?: Tagger;
  private facts?: PeopleFacts;
  private readonly personMemory?: () => string | undefined;

  constructor(options: KnowledgeServiceOptions) {
    this.personMemory = options.personMemory;
    this.db = options.db;
    this.clock = options.clock;
    this.log = options.log;
    this.bus = options.bus;
    this.redact = options.redact ?? (text => text);
    this.rootDir = options.root;
    this.services = options.services;
    this.tree = new MemoryTree(() => (this.rootDir ??= this.defaultRoot()), options.writes);
    this.searcher = new Searcher({ db: this.db, clock: this.clock, tree: this.tree, services: options.services });
  }

  /** The tree's folder. */
  get memoryRoot(): string {
    return this.tree.root;
  }

  /** Keeps the record of the stored files that notes name in step with direct edits (also those made while the app was closed)
   *  and starts tagging chats. */
  startMemory(watcher?: Pick<RootWatcher, 'register'>): Promise<void> {
    this.unwatch ??= watcher?.register(MEMORY_ENTRY, (event) => this.outsideChange(event));
    if (this.services && this.bus && !this.tagger) { this.tagger = new Tagger(this.services); this.tagger.start(); } // chat lines and runtime get tags (tagger.ts)
    if (this.services && this.bus && !this.facts) { this.facts = new PeopleFacts(this.services); this.facts.start(); } // people facts as they come (people-facts.ts)
    this.withPersonMemory((pc) => {
      const { brought, kept } = syncPersonMemory(this.tree.root, pc);
      if (brought || kept) this.log?.info('memory.person_notes', { brought, kept });
    });
    return scanChanged(this.db, this.tree.root, this.clock.now());
  }

  /** Runs `step` with this PC's person-notes folder, if there is one; a failure there never fails the memory itself. */
  private withPersonMemory(step: (pc: string) => void): void {
    try {
      const pc = this.personMemory?.();
      if (pc) step(pc);
    } catch (error) {
      this.log?.warn('memory.person_notes_failed', { error: (error as Error).message.slice(0, 200) });
    }
  }

  stopMemory(): void {
    this.unwatch?.();
    this.unwatch = undefined;
    this.tagger?.stop();
    this.tagger = undefined;
    this.facts?.stop();
    this.facts = undefined;
  }

  /** The one search: what fits `query` of everything `by.agentId` can reach, best first. openKnowledge (open.ts) opens a hit's id. */
  search(query: string, limit: number, by: SearchBy): Promise<SearchHit[]> {
    return this.searcher.search(query, limit, by);
  }

  /** WS7 C: a new request's pointers (one skill, one note of its chat) as one line, from what the search already holds. */
  hint(query: string, by: SearchBy): Promise<string | undefined> {
    return this.searcher.hint(query, by);
  }

  /** The earlier pieces a fresh turn starts with (knowledge/recall.ts). */
  recall(focus: string, by: SearchBy, options?: { limit?: number; until?: number }): Promise<RecallPiece[]> {
    return this.searcher.recall(focus, by, options);
  }

  /** One page of what a search hit's id (or a skill's name) stands for. */
  open(agentId: string, id: string, page?: number): Opened {
    if (!this.services) throw new WorkforceError('unavailable', 'Opening is not available here.');
    return openKnowledge(this.services(), this.tree, agentId, id, page);
  }

  /** The notes of a folder (paths), newest first. */
  memoryFiles(folder: string): string[] {
    return this.tree.files([this.tree.rel(folder)]).map((file) => file.rel);
  }

  memoryRead(file: string): MemoryFile | undefined {
    const entry = this.tree.read(this.tree.fileRel(file));
    if (!entry) return undefined;
    const { by: _by, confidence: _confidence, untrusted: _untrusted, extra: _extra, ...shared } = entry;
    return shared;
  }

  /** Creates or updates a note: `path`, else the note of this title in `folder`. An unchanged note stays as it is. */
  memoryWrite(input: MemoryWriteInput & { by?: string }): MemoryWriteResult {
    const title = this.redact(input.title.trim());
    const text = this.redact(input.text.trim());
    if (!title || !text) throw new WorkforceError('bad_request', 'A memory note needs a title and a text.');
    if (text.includes('\0')) throw new WorkforceError('bad_request', 'The text holds a NUL character (U+0000), which makes a note unreadable. Remove it and write the note again. Nothing was changed.');
    const rel = input.path ? this.tree.fileRel(input.path) : this.tree.slot(this.tree.rel(input.folder ?? 'company'), title);
    if (input.pinned !== undefined) this.pinTarget(rel, input.pinned); // before anything is written
    const old = this.tree.read(rel);
    // A file that is there but cannot be read is not a new note: writing would destroy what it holds.
    if (!old && this.tree.exists(rel)) throw new WorkforceError('conflict', `${rel} is there but cannot be read as a note (not UTF-8 text, or too large), so it was not replaced. Save it as UTF-8 text, or write to another path.`);
    if (!old && /(^|\/)[._]/.test(rel)) throw new WorkforceError('bad_request', `Names starting with "_" or "." are reserved: search never sees a note in ${rel}. Choose another folder or file name. Nothing was changed.`);
    const description = input.description === undefined ? old?.description : this.redact(input.description.replace(/\s+/g, ' ').trim()) || undefined;
    const kind = input.kind ?? old?.kind;
    const tags = input.tags ?? old?.tags;
    const source = input.source ?? old?.source;
    const validTo = input.validTo ?? (old?.validTo !== undefined && old.validTo > this.clock.now() ? old.validTo : undefined); // a rewrite revives an expired note
    const by = input.by ?? old?.by;
    const next: Omit<MemoryEntry, 'path'> = {
      ...old, validTo: undefined, title, text, description,
      ...(kind ? { kind } : {}),
      ...(tags ? { tags } : {}),
      ...(source ? { source: this.redact(source) } : {}),
      ...(validTo !== undefined ? { validTo } : {}),
      ...(by ? { by } : {}),
      updated: this.clock.now(),
    };
    if (old && sameEntry(old, next)) return { path: rel, outcome: 'unchanged' };
    this.tree.write(rel, next);
    this.noteBlobs(rel);
    this.bus?.emit('knowledge.upserted', itemOfEntry({ ...next, path: rel }));
    this.withPersonMemory((pc) => keepPersonNote(this.tree.root, pc, rel));
    return { path: rel, outcome: old ? 'updated' : 'created', ...(old && old.text !== text ? { replaced: old.text } : {}) };
  }

  memoryForget(file: string): { removed: boolean } {
    const rel = this.tree.fileRel(file);
    if (!this.tree.exists(rel)) {
      if (this.tree.exists(rel.replace(/\.md$/i, ''))) throw new WorkforceError('bad_request', 'This is a folder. Forget its notes one by one.');
      return { removed: false };
    }
    this.tree.remove(rel);
    this.noteBlobs(rel);
    this.bus?.emit('knowledge.removed', { ids: [memoryId(rel)] });
    this.withPersonMemory((pc) => forgetPersonNote(pc, rel));
    return { removed: true };
  }

  /** memoryForget by item id (the person's "Forget" in the window). */
  forget(id: string): { ids: string[] } {
    if (!this.memoryForget(id).removed) throw new WorkforceError('not_found', 'This note no longer exists.');
    return { ids: [memoryId(this.tree.fileRel(id))] };
  }

  /** Current notes of a place, newest file first: the walk's one order, so the pages add up. */
  async list(filter: KnowledgeListFilter & { kinds?: readonly string[]; hides?: (rel: string) => boolean }): Promise<KnowledgeItem[]> {
    const limit = Math.min(filter.limit ?? 50, 500);
    const offset = filter.offset ?? 0;
    const scopeId = filter.scope && filter.scopeId ? normalScopeId(filter.scope, filter.scopeId) ?? filter.scopeId : filter.scopeId;
    const scope = filter.scope as KnowledgeItem['scope'] | undefined;
    const fits = (item: KnowledgeItem) => (!scope || item.scope === scope) && (!scopeId || item.scopeId === scopeId)
      && (!filter.kind || item.kind === filter.kind) && (!filter.kinds?.length || filter.kinds.includes(item.kind))
      && (filter.pinned === undefined || item.pinned === filter.pinned) && (filter.before === undefined || item.recordedAt < filter.before);
    const folder = !scope || scope === 'global' ? '' : !scopeId ? folderOfWholeScope(scope) : folderOfScope(scope, scopeId);
    const out: KnowledgeItem[] = [];
    for (const { rel } of await this.tree.filesAsync([folder])) {
      if (out.length >= offset + limit) break;
      if (filter.hides?.(rel)) continue; // before the page is counted
      const entry = await this.tree.readAsync(rel);
      const item = entry && itemOfEntry(entry);
      if (item && fits(item)) out.push(item);
    }
    return out.slice(offset);
  }

  /** The notes in the agent's pinned/ folders (company, its branch, its own, this chat), oldest first per place. */
  pinned(agentId: string, conversationId?: string): KnowledgeItem[] {
    const { spaceId } = agentReach(this.db, agentId);
    const now = this.clock.now();
    const places = [folderOfScope('global', undefined), ...(spaceId ? [folderOfScope('space', spaceId)] : []), folderOfScope('agent', agentId), ...(conversationId ? [folderOfScope('conversation', conversationId)] : [])];
    return places.flatMap((place) => this.tree.files([`${place}/${PINNED_DIR}`], PINNED_READ)
      .flatMap(({ rel }) => { const entry = this.tree.read(rel); return entry && holdsAt(entry, now) ? [itemOfEntry(entry)] : []; })
      .sort((a, b) => a.recordedAt - b.recordedAt || (a.id < b.id ? -1 : 1))).slice(0, PINNED_READ);
  }

  /** Moves a note into or out of its place's pinned/ folder (its id follows the path). */
  pin(id: string, pinned: boolean): KnowledgeItem {
    const rel = this.tree.fileRel(id);
    const old = this.tree.read(rel);
    if (!old) throw new WorkforceError('not_found', 'This note no longer exists.');
    const target = this.pinTarget(rel, pinned);
    if (target === rel) return itemOfEntry(old);
    this.tree.move(rel, target);
    // A topic folder has no pinned/ of its own: the note keeps its folder's name, so a write there finds it again.
    if (pinned && withPinned(target, false) !== rel) this.tree.write(target, { ...old, extra: { ...old.extra, folder: path.posix.dirname(rel) } });
    this.noteBlobs(rel);
    this.noteBlobs(target);
    this.bus?.emit('knowledge.removed', { ids: [memoryId(rel)] });
    const item = itemOfEntry({ ...old, path: target });
    this.bus?.emit('knowledge.upserted', item);
    return item;
  }

  /** Where pinning or unpinning puts `rel`; refused where no prompt reads a pin, a conflict when another note lies there. */
  private pinTarget(rel: string, pinned: boolean): string {
    if (pinned && !['global', 'space', 'agent', 'conversation'].includes(scopeOfPath(rel).scope)) {
      throw new WorkforceError('bad_request', 'A pinned note reaches the prompt only for the company, a branch, an agent or a chat (company/, branches/<space>/, agents/<id>/, chats/<chat>/). Nothing was changed.');
    }
    const target = pinned ? withPinned(rel, true) : unpinnedPath(rel, this.tree.read(rel));
    if (target !== rel && this.tree.exists(target)) throw new WorkforceError('conflict', `There already is a note ${target}. Nothing was changed.`);
    return target;
  }

  private defaultRoot(): string {
    const file = this.db.get<{ file: string }>(`SELECT file FROM pragma_database_list WHERE name = 'main'`)?.file;
    if (file) return path.join(path.dirname(file), MEMORY_ENTRY);
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-')); // a database without a folder (tests)
    process.once('exit', () => { try { rmSync(scratch, { recursive: true, force: true }); } catch { /* the system's temp folder */ } });
    return scratch;
  }

  /** Never stops a memory write. */
  private noteBlobs(rel: string): void {
    try {
      noteBlobs(this.db, rel, this.tree.exists(rel) ? this.tree.raw(rel) : undefined, this.clock.now());
    } catch (error) {
      this.log?.warn('memory: the stored files of a note were not recorded', { file: rel, error: String(error) });
    }
  }

  /** The watcher reports a change in the tree ('' = the tree itself). */
  private outsideChange(event: RootEvent): void {
    if (!event.parts || event.parts.some((part) => part.startsWith('.'))) return;
    const rel = event.parts.join('/');
    if (/\.md$/i.test(rel)) this.noteBlobs(rel);
    else if (rel && !existsSync(this.tree.abs(rel))) {
      try { forgetBlobsBelow(this.db, rel); } catch { /* the next start looks again */ } // a folder went
    }
  }
}
