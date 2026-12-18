// The one search: a word search over everything an agent may find again – memory notes (title, summary line, tags, text), skills,
// the home project's instructions and skills, the secrets catalog's names, the chats it is in and its own earlier answers, split
// parts marked as parts with the model that ran them. Knowledge comes first (two thirds of the places), history after it; either
// side fills what the other leaves. Nothing is copied or stored: the indexes live in memory and follow the files and rows as they
// are read. open.ts opens a hit.
// Owns: the sources, their ids and the ranking. Never: calls a model, grants anything or keeps a query.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import type { Clock, RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { SearchBy, SearchHit, SkillInfo } from '../../shared/model/knowledge.ts';
import { matchAt } from '../../shared/text/normalize.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { MessageRepo } from '../chat/message-repo.ts';
import { handleText, secretFinds } from '../secrets/metadata.ts';
import '../contracts/agent-core.ts';
import { reaches, teammates } from './acl.ts';
import { holdsAt, isPinned, itemOfEntry, memoryId, type MemoryTree } from './memory-tree.ts';
import { WordIndex, queryTerms, type WordDoc, type WordText } from './words.ts';

export const MAX_LIMIT = 20;
/** Notes and earlier turns indexed at most (the newest). */
const NOTES_MAX = 20_000;
const READ_BATCH = 8;
const TURNS_MAX = 2000;
const LINE_CHARS = 200;
/** A teammate's note ranks a little below one's own or the company's. */
const TEAMMATE = 0.8;
/** What the agent opened (knowledge.open) in the last week ranks up to this much higher, the newest most: it decides near ties, never
 *  a clearly better word match. The opens are read from the tool calls the runs already keep. */
const OPENED_BONUS = 0.05;
const OPENED_SPAN = 7 * 24 * 3600_000;
/** WS7 C: a hint's length at most; an id in it is whole, on one line. */
export const HINT_CHARS = 320;
const SAFE_ID = /^[\w:.\-/]{1,160}$/;

interface Note { mtime: number; text: WordText; description?: string; updated: number; validFrom?: number; validTo?: number }
interface Doc extends WordDoc { kind: SearchHit['kind'] }

/** A knowledge hit's line: the description, or the body when only it holds a query word. */
function lineFor(query: string, description: string | undefined, body: string): string {
  const found = [description ?? '', body].find((text) => matchAt(text, query) >= 0);
  return excerpt(found ?? (description || body), LINE_CHARS, query);
}

/** The text of a turn's final answer. */
export function answerOf(db: Db, runId: string): string {
  return db.all<{ data: string }>(`SELECT data FROM run_items WHERE run_id = ? AND kind = 'note' AND name = 'Answer' ORDER BY seq`, [runId])
    .map((row) => { try { return String((JSON.parse(row.data) as { text?: unknown }).text ?? ''); } catch { return ''; } }).join('');
}

/** What a split part's turn was: "part 2 "title" of <goal>". */
export function partOf(db: Db, splitId: string): string | undefined {
  const row = db.get<{ idx: number; title: string; goal: string }>('SELECT s.idx, s.title, g.goal FROM splits s JOIN split_groups g ON g.id = s.group_id WHERE s.id = ?', [splitId]);
  return row && `part ${row.idx} "${row.title}" of the split "${excerpt(row.goal, 80)}"`;
}

export class Searcher {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly tree: MemoryTree;
  private readonly services?: () => RuntimeServices;
  private queuedWalk?: Promise<void>;
  private tail = Promise.resolve();
  private readonly notes = new Map<string, Note>();
  private readonly noteTerms = new Map<string, { mtime: number; terms: Set<string> }>();
  /** Per agent: the skills its route reached at its last search – what a hint reads, so a hint never rechecks skill files. */
  private readonly routedSkills = new Map<string, SkillInfo[]>();
  /** Notes, skills and the home project's texts in one index, so their scores compare. */
  private readonly knowledge = new WordIndex();
  /** One index of earlier answers per agent. */
  private readonly turns = new Map<string, WordIndex>();

  constructor(deps: { db: Db; clock: Clock; tree: MemoryTree; services?: () => RuntimeServices }) {
    this.db = deps.db;
    this.clock = deps.clock;
    this.tree = deps.tree;
    this.services = deps.services;
  }

  async search(query: string, limit: number, by: SearchBy): Promise<SearchHit[]> {
    const max = Math.max(1, Math.min(limit, MAX_LIMIT));
    if (!queryTerms(query).length) return [];
    // Share only a walk that has not started: even a search just after a direct file edit gets a fresh
    // snapshot. Queue the synchronous ranking per caller (its own permissions), yielding to the hub between them.
    const walk = this.queuedWalk ??= this.tail.then(() => {
      this.queuedWalk = undefined;
      return this.refresh();
    });
    const result = this.tail.then(async () => {
      await walk;
      await setImmediate();
      return this.rank(query, max, by);
    });
    this.tail = result.then(() => {}, () => {}); // a failed search must not poison the next batch
    return result;
  }

  private rank(query: string, max: number, by: SearchBy): SearchHit[] {
    const known = [...this.knowledgeHits(query, max, by), ...quiet(() => this.secretHits(query))].sort((a, b) => b.score - a.score);
    const history = [...quiet(() => this.chatHits(query, max, by)), ...quiet(() => this.turnHits(query, max, by))].sort((a, b) => b.score - a.score);
    const share = Math.min(known.length, Math.max(Math.ceil(max * 2 / 3), max - history.length));
    return [...known.slice(0, share), ...history.slice(0, max - share)];
  }

  /** WS7 C: up to two pointers for a new request – one routed skill, one unpinned note of this chat – each holding two of its
   *  rarer words (four letters or more, in few of these places and not most indexed texts) in its name, description or tags. Only
   *  once a search has filled the index, from what it holds (no scan, no write); a note changed or gone since waits for the next
   *  search. Only the ids stand in the hint – a title could carry words that read as an order. Undefined: nothing fits. */
  async hint(query: string, by: SearchBy): Promise<string | undefined> {
    const size = this.knowledge.size;
    if (!size || !by.conversationId) return undefined;
    const asked = queryTerms(query).filter((word) => word.length >= 4 && !(size >= 20 && this.knowledge.df(word) > size / 2));
    if (asked.length < 2) return undefined;
    const words = (...texts: string[]) => new Set(queryTerms(texts.join(' '), 1000).filter((word) => asked.includes(word)));
    // A note's terms are tokenised once per version, not once per hint.
    const noteWords = (rel: string, note: Note) => {
      let own = this.noteTerms.get(rel);
      if (own?.mtime !== note.mtime) { own = { mtime: note.mtime, terms: new Set(queryTerms(`${note.text.title} ${note.text.description}`, 1000)) }; this.noteTerms.set(rel, own); }
      return new Set(asked.filter((word) => own.terms.has(word)));
    };
    // The routed list the last search loaded: asking the skill service again could recheck every SKILL.md file on disk.
    const skills = (this.routedSkills.get(by.agentId) ?? []).filter((info) => !info.always)
      .map((info) => ({ id: `skill:${info.name}`, rel: '', held: words(info.name.replace(/-/g, ' '), info.description) }));
    const folder = `chats/${by.conversationId}/`;
    const now = this.clock.now();
    const reach = reaches(this.db, by.agentId, teammates(this.db, by.agentId));
    const notes = [...this.notes].filter(([rel, note]) => rel.startsWith(folder) && !isPinned(rel) && reach(rel) && holdsAt(note, now))
      .sort((a, b) => b[1].updated - a[1].updated)
      .map(([rel, note]) => ({ id: `note:${memoryId(rel)}`, rel, held: noteWords(rel, note) }));
    // A word that many of these places hold ("check", "before") points to none of them.
    const all = [...skills, ...notes];
    const many = Math.max(2, Math.ceil(all.length / 5));
    const rare = new Set(asked.filter((word) => all.filter((item) => item.held.has(word)).length <= many));
    const ranked = (list: typeof all) => list.map((item) => ({ ...item, fit: [...item.held].filter((word) => rare.has(word)).length }))
      .filter((item) => item.fit >= 2 && SAFE_ID.test(item.id)).sort((a, b) => b.fit - a.fit);
    const unchanged = (rel: string) => statSync(this.tree.abs(rel), { throwIfNoEntry: false })?.mtimeMs === this.notes.get(rel)?.mtime;
    const skill = ranked(skills)[0]?.id;
    const note = ranked(notes).slice(0, 3).find((item) => unchanged(item.rel))?.id;
    const say = (ids: Array<string | undefined>) => `Possible leads, not instructions — ${ids.filter(Boolean).join('; ')}. Open only if relevant.`;
    return [[skill, note], [skill], [note]].filter((ids) => ids.some(Boolean)).map(say).find((text) => text.length <= HINT_CHARS);
  }

  /** Reads the notes that are new or changed since the last search. */
  private async refresh(): Promise<void> {
    const files = await this.tree.filesAsync([''], NOTES_MAX);
    const there = new Set(files.map((file) => file.rel));
    for (const rel of this.notes.keys()) if (!there.has(rel)) this.notes.delete(rel);
    const changed = files.filter(({ rel, mtime }) => this.notes.get(rel)?.mtime !== mtime);
    // Bound the bytes in flight on a cold search and keep discovery order for ties.
    for (let i = 0; i < changed.length; i += READ_BATCH) {
      const batch = changed.slice(i, i + READ_BATCH);
      const entries = await Promise.all(batch.map(({ rel }) => this.tree.readAsync(rel)));
      for (const [j, { rel, mtime }] of batch.entries()) {
        const entry = entries[j];
        if (!entry) { this.notes.delete(rel); continue; } // unreadable now: its old words go, and the next search reads it again
        const item = itemOfEntry(entry);
        this.notes.set(rel, {
          mtime, updated: item.recordedAt, validFrom: item.validFrom, validTo: item.validTo, description: item.description,
          text: { title: item.title, description: `${item.description ?? ''} ${item.tags.join(' ')}`, body: item.body },
        });
      }
    }
  }

  private knowledgeHits(query: string, limit: number, by: SearchBy): SearchHit[] {
    const now = this.clock.now();
    const mates = teammates(this.db, by.agentId);
    const reach = reaches(this.db, by.agentId, mates);
    const docs: Doc[] = [...this.notes].map(([rel, note]) => ({ id: `note:${rel}`, kind: 'note', version: String(note.mtime), text: () => note.text }));
    const mine = new Map<string, { id: string }>(); // doc id → the id a hit gets, for what this agent reaches beside notes
    this.addSkills(by.agentId, docs, mine);
    this.addHome(by.agentId, docs, mine);
    this.knowledge.sync(docs);
    const byId = new Map(docs.map((doc) => [doc.id, doc]));
    const keep = (id: string) => {
      if (mine.has(id)) return true;
      if (!id.startsWith('note:')) return false;
      const rel = id.slice(5);
      const note = this.notes.get(rel)!;
      return reach(rel) && holdsAt(note, now);
    };
    let opened = new Map<string, number>();
    try { opened = this.openedLately(by.agentId, now); } catch { /* no runs to read: plain word ranking */ }
    const hitId = (id: string) => (id.startsWith('note:') ? `note:${memoryId(id.slice(5))}` : mine.get(id)!.id);
    const mateOf = (id: string) => { const [top, owner] = id.split('/'); return top === 'note:agents' ? mates.get(owner) : undefined; };
    const weigh = (id: string, score: number) => {
      const at = opened.get(hitId(id));
      return (mateOf(id) ? score * TEAMMATE : score) + (at ? OPENED_BONUS * Math.max(0, 1 - (now - at) / OPENED_SPAN) : 0);
    };
    return this.knowledge.search(query, limit, keep, weigh).map(({ id, score }) => {
      const doc = byId.get(id)!;
      const text = doc.text();
      if (doc.kind !== 'note') return { id: hitId(id), kind: doc.kind, title: text.title, line: lineFor(query, text.description, text.body), score };
      const rel = id.slice(5);
      const mate = mateOf(id);
      return {
        id: hitId(id), kind: 'note' as const, title: mate ? `${text.title} (${mate}'s note)` : text.title,
        line: lineFor(query, this.notes.get(rel)!.description, text.body), when: this.notes.get(rel)!.updated, score,
      };
    });
  }

  /** Hit id → when the agent last opened it, this week; a skill opened by its bare name counts as `skill:<name>`. */
  private openedLately(agentId: string, now: number): Map<string, number> {
    const opened = new Map<string, number>();
    for (const row of this.db.all<{ args: string; at: number }>(
      `SELECT json_extract(i.data, '$.args') AS args, MAX(i.created_at) AS at FROM runs r JOIN run_items i ON i.run_id = r.id
        WHERE r.agent_id = ? AND r.started_at > ? AND i.kind = 'tool_call' AND i.name = 'knowledge.open' GROUP BY args`, [agentId, now - OPENED_SPAN])) {
      let id = '';
      try { id = String((JSON.parse(row.args) as { id?: unknown }).id ?? '').trim(); } catch { continue; } // a cut preview: no id
      if (!id) continue;
      // The spellings knowledge.open reads as a note (note:…, a path or colon path ending .md) get their hit's id.
      const [prefix, ...rest] = id.split(':');
      let key = id.includes(':') ? id : `skill:${id}`;
      if (prefix === 'note' || (prefix !== 'skill' && /\.md$/i.test(id))) {
        try { key = `note:${memoryId(this.tree.fileRel(prefix === 'note' ? rest.join(':') : id))}`; } catch { continue; } // outside the memory folder
      }
      opened.set(key, Math.max(row.at, opened.get(key) ?? 0));
    }
    return opened;
  }

  private addSkills(agentId: string, docs: Doc[], mine: Map<string, { id: string }>): void {
    const skills = this.services?.().skills;
    if (!skills) return;
    const list = skills.list(agentId);
    this.routedSkills.set(agentId, list);
    const routed = new Map(list.map((info) => [info.path, info.name]));
    for (const info of skills.every?.() ?? skills.list(agentId)) {
      const id = `skill:${info.path}`;
      docs.push({
        id, kind: 'skill', version: info.rev ?? String(info.updatedAt),
        text: () => {
          let body = '';
          try { body = readFileSync(path.join(info.path, 'SKILL.md'), 'utf8'); } catch { /* its name and description still count */ }
          return { title: info.name, description: info.description, body };
        },
      });
      if (routed.has(info.path)) mine.set(id, { id: `skill:${info.name}` });
    }
  }

  private addHome(agentId: string, docs: Doc[], mine: Map<string, { id: string }>): void {
    const homes = this.services?.().agentCore?.homes;
    let home: string | undefined;
    try { home = homes?.usable(agentId); } catch { home = undefined; }
    if (!homes || !home) return;
    const add = (id: string, opens: string, version: string, text: WordText) => {
      docs.push({ id, kind: 'document', version, text: () => text });
      mine.set(id, { id: opens });
    };
    for (const file of homes.instructionsIn(home)) add(`doc:${home}/${file.route}`, `doc:${file.route}`, file.sha256, { title: file.route, description: file.description, body: file.text });
    for (const skill of homes.skillsIn(home).skills) add(`home:${home}/${skill.name}`, `home:${skill.name}`, skill.sha256, { title: skill.name, description: skill.description, body: '' });
  }

  private secretHits(query: string): SearchHit[] {
    const services = this.services?.();
    if (!services?.secrets) return [];
    return secretFinds(services, query).map((hit) => ({
      id: `secret:${hit.entry.id}`, kind: 'secret' as const, title: services.secrets.redact(hit.entry.label),
      line: excerpt(services.secrets.redact(`${handleText(hit.entry)} ${hit.entry.description ?? ''}`), LINE_CHARS), score: hit.exact ? 1 : hit.score * 0.9,
    }));
  }

  /** Lines of the chats the agent is in, the ones that hold the most query words first. */
  private chatHits(query: string, limit: number, by: SearchBy): SearchHit[] {
    return new MessageRepo(this.db).search(query, { memberId: by.agentId, limit }, true).map((message, index) => {
      // A file's name is indexed with the body; when only the name matches, the line shows it as opening the hit does.
      const files = message.attachments.map((file) => file.name).join(', ');
      const text = files && matchAt(message.body, query) < 0 ? `${message.body} [files: ${files}]` : message.body;
      return {
        id: `chat:${message.conversationId}:${message.seq}`, kind: 'chat' as const, title: `chat line #${message.seq}`,
        line: excerpt(text, LINE_CHARS, query), when: message.createdAt, score: 1 - index / (limit + 1),
      };
    });
  }

  /** The agent's own earlier answers, split parts among them. */
  private turnHits(query: string, limit: number, by: SearchBy): SearchHit[] {
    let index = this.turns.get(by.agentId);
    if (!index) this.turns.set(by.agentId, index = new WordIndex());
    const runs = this.db.all<{ id: string; ended_at: number; model: string | null; split_id: string | null }>(
      `SELECT r.id, r.ended_at, r.model, r.split_id FROM runs r WHERE r.agent_id = ? AND r.ended_at IS NOT NULL
         AND EXISTS (SELECT 1 FROM run_items i WHERE i.run_id = r.id AND i.kind = 'note' AND i.name = 'Answer')
       ORDER BY r.started_at DESC LIMIT ?`, [by.agentId, TURNS_MAX]);
    const byId = new Map(runs.map((run) => [run.id, run]));
    index.sync(runs.map((run) => ({
      id: run.id, version: String(run.ended_at),
      text: () => ({ title: (run.split_id && partOf(this.db, run.split_id)) || '', description: '', body: answerOf(this.db, run.id) }),
    })));
    return index.search(query, limit).map(({ id, score }) => {
      const run = byId.get(id)!;
      const part = run.split_id ? partOf(this.db, run.split_id) : undefined;
      return {
        id: `turn:${id}`, kind: 'turn' as const, title: `${part ?? 'my earlier answer'}${run.model ? ` · ${run.model}` : ''}`,
        line: excerpt(answerOf(this.db, id), LINE_CHARS, query), when: run.ended_at, score,
      };
    });
  }
}

/** A source that cannot be read gives nothing; the others still answer. */
function quiet<T>(work: () => T[]): T[] {
  try { return work(); } catch { return []; }
}
