// The one search: a word search over everything an agent may find again – memory notes (title, summary line, tags, text), skills,
// the home project's instructions and skills, the secrets catalog's names, the chats it is in and the saved runs' answers: its own
// and (2.1.133) its teammates', as acl.ts runReach lets it, each named as whose it is, split parts marked as parts, with the model
// that ran them. Knowledge comes first (half of the places), history after it; either side fills what the other leaves. Nothing is
// copied or stored: the indexes live in memory and follow the files and rows as they are read. open.ts opens a hit.
// Owns: the sources, their ids and the ranking. Never: calls a model, grants anything or keeps a query.

import { statSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import type { Clock, RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { RecallLine, RecallPiece, SearchBy, SearchHit, SkillInfo } from '../../shared/model/knowledge.ts';
import type { Message } from '../../shared/model/chat.ts';
import { foldText, matchAt } from '../../shared/text/normalize.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { MessageRepo } from '../chat/message-repo.ts';
import { profileZone } from '../context/time.ts';
import { FOCUS_WORDS, focusWords, fuse, RANGE_LINES, RECALL_FETCH, type Vote } from './recall.ts';
import { skillDocs } from './skill-docs.ts';
import { KEY_LINES, NOTHING_LATER, RANGE_NOTE, RUNTIME_NOTE, turnDigest, turnsBetween } from './tagger.ts';
import { handleText, secretFinds } from '../secrets/metadata.ts';
import '../contracts/agent-core.ts';
import { reaches, runReach, teammates, type RunPlace } from './acl.ts';
import { holdsAt, isPinned, itemOfEntry, memoryId, type MemoryTree } from './memory-tree.ts';
import { WordIndex, queryTerms, type WordDoc, type WordText } from './words.ts';

export const MAX_LIMIT = 20;
/** Notes and saved runs indexed at most (the newest; all agents' runs share one index). An older run is still found by the note its
 *  range got (tagger.ts), which opens with its turns. */
const NOTES_MAX = 20_000;
const READ_BATCH = 8;
const TURNS_MAX = 6000;
/** Runs read and indexed in one go: about 40 ms; the first search of a session has them all to read. */
const TURNS_BATCH = 100;
const LINE_CHARS = 200;
/** A teammate's note or run ranks a little below one's own or the company's. */
const TEAMMATE = 0.8;
/** What the agent opened (knowledge.open) in the last week ranks up to this much higher, the newest most: it decides near ties, never
 *  a clearly better word match. The opens are read from the tool calls the runs already keep. */
const OPENED_BONUS = 0.05;
const OPENED_SPAN = 7 * 24 * 3600_000;
/** WS7 C: a hint's length at most; an id in it is whole, on one line. */
export const HINT_CHARS = 320;
const SAFE_ID = /^[\w:.\-/]{1,160}$/;
/** A chat line recall passes on holds at least this many of the focus's rarer words: one shared word is chance. */
const MIN_LINE_WORDS = 2;

interface Note { mtime: number; text: WordText; description?: string; updated: number; validFrom?: number; validTo?: number }
interface Doc extends WordDoc { kind: SearchHit['kind'] }
interface SavedRun extends RunPlace { id: string; ended_at: number; model: string | null }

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

/** What a hit and an opened run call it; `whose` as runReach says it. */
export function runName(db: Db, run: RunPlace, whose: string): string {
  const part = run.split_id ? partOf(db, run.split_id) : undefined;
  if (whose === 'mine') return part ?? 'my earlier answer';
  return part ? `${whose}'s ${part}` : `${whose}'s earlier answer`;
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
  /** Every agent's saved answers in one index; who may find which is decided per search (turnHits). */
  private readonly turns = new WordIndex();
  /** Per skill: its folder's mtime and the pages it held then. */
  private readonly skillPages = new Map<string, { at: number; files: string[] }>();

  constructor(deps: { db: Db; clock: Clock; tree: MemoryTree; services?: () => RuntimeServices }) {
    this.db = deps.db;
    this.clock = deps.clock;
    this.tree = deps.tree;
    this.services = deps.services;
  }

  async search(query: string, limit: number, by: SearchBy): Promise<SearchHit[]> {
    const max = Math.max(1, Math.min(limit, MAX_LIMIT));
    if (!queryTerms(query).length) return [];
    return this.afterWalk(async () => this.rank(query, max, by, await this.savedRuns()));
  }

  /** Recall (knowledge/recall.ts): the earlier pieces most likely to belong to `focus`, best first, at most `limit`. `until`: only
   *  what existed then (the recall benchmark replays earlier moments). */
  async recall(focus: string, by: SearchBy, options: { limit?: number; until?: number } = {}): Promise<RecallPiece[]> {
    if (!queryTerms(focus).length) return [];
    return this.afterWalk(() => this.recallNow(focus, by, Math.max(1, Math.min(options.limit ?? RECALL_FETCH, MAX_LIMIT)), options.until ?? Infinity));
  }

  /** Share only a walk that has not started: even a search just after a direct file edit gets a fresh snapshot. Queue the
   *  synchronous ranking per caller (its own permissions), yielding to the hub between them. */
  private afterWalk<T>(work: () => T | Promise<T>): Promise<T> {
    const walk = this.queuedWalk ??= this.tail.then(() => {
      this.queuedWalk = undefined;
      return this.refresh();
    });
    const result = this.tail.then(async () => {
      await walk;
      await setImmediate();
      return work();
    });
    this.tail = result.then(() => {}, () => {}); // a failed search must not poison the next batch
    return result;
  }

  private rank(query: string, max: number, by: SearchBy, runs: SavedRun[]): SearchHit[] {
    const known = [...this.knowledgeHits(query, max, by), ...quiet(() => this.secretHits(query))].sort((a, b) => b.score - a.score);
    // Half for knowledge, and runs and chat lines in turn (their scores do not compare: a chat line's is only its place). Graded blind
    // on 36 past queries of a real company, 8 hits each: 37 useful hits, 32 with two thirds for knowledge and history by score.
    const history = inTurn(quiet(() => this.turnHits(query, max, by, runs)), quiet(() => this.chatHits(query, max, by)));
    const share = Math.min(known.length, Math.max(Math.ceil(max / 2), max - history.length));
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

  /** The knowledge index synced for `by`, and what it may find there: its notes it reaches that hold now, its skills and home. */
  private scope(by: SearchBy) {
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
    return { now, reach, byId, keep, hitId, mateOf, weigh };
  }

  private knowledgeHits(query: string, limit: number, by: SearchBy): SearchHit[] {
    const { byId, keep, hitId, mateOf, weigh } = this.scope(by);
    return this.knowledge.search(query, limit, keep, weigh).map(({ id, score }) => {
      const doc = byId.get(id)!;
      const text = doc.text();
      if (doc.kind !== 'note') return { id: hitId(id), kind: doc.kind, title: text.title, line: lineFor(query, text.description, text.body), score };
      const rel = id.slice(5);
      const mate = mateOf(id);
      // A tagged range's description holds the situations the tagger imagined for later ("Later: …"): its line is what happened.
      const tagged = RANGE_NOTE.test(rel) || RUNTIME_NOTE.test(rel);
      return {
        id: hitId(id), kind: 'note' as const, title: mate ? `${text.title} (${mate}'s note)` : text.title,
        line: lineFor(query, tagged ? undefined : this.notes.get(rel)!.description, text.body), when: this.notes.get(rel)!.updated, score,
      };
    });
  }

  /** Recall's ranking: the knowledge index searched with the focus's rarer words and the agent's own lines weighted by rarity vote
   *  together (recall.ts fuse); a line inside a tagged range votes for that range. Never a pinned note or an always-on skill (the
   *  turn has them already), never a range the tagger marked as nothing for later, nor a line in one. */
  private recallNow(focus: string, by: SearchBy, limit: number, until: number): RecallPiece[] {
    const { now, reach, byId, keep, hitId, mateOf, weigh } = this.scope(by);
    const always = new Set((this.routedSkills.get(by.agentId) ?? []).filter((info) => info.always).map((info) => `skill:${info.path}`));
    const nothing = (rel: string) => this.notes.get(rel)?.description?.trim() === NOTHING_LATER;
    const usable = (rel: string) => { const note = this.notes.get(rel); return !!note && !isPinned(rel) && !nothing(rel) && note.updated <= until; };
    const words = focusWords(focus, (word) => this.knowledge.found(word), this.knowledge.size);
    const query = words.join(' ');
    const known = words.length ? this.knowledge.search(query, 30, (id) => keep(id) && !always.has(id) && (!id.startsWith('note:') || usable(id.slice(5))), weigh, FOCUS_WORDS) : [];
    const ranges = new Map<string, Array<{ from: number; to: number; rel: string }>>();
    for (const [rel, note] of this.notes) {
      const range = RANGE_NOTE.exec(rel);
      if (!range || !reach(rel) || !holdsAt(note, now) || note.updated > until) continue;
      if (!ranges.has(range[1])) ranges.set(range[1], []);
      ranges.get(range[1])!.push({ from: Number(range[2]), to: Number(range[3]), rel });
    }
    const matched = new Map<string, RecallLine[]>();
    const lone = new Map<string, Message>();
    const lineVotes: Vote[] = [];
    for (const { message, words: held } of quiet(() => new MessageRepo(this.db).weighted(focus, { memberId: by.agentId, limit: 40 }))) {
      if (message.createdAt > until || held < MIN_LINE_WORDS) continue;
      const range = ranges.get(message.conversationId)?.find((r) => message.seq >= r.from && message.seq <= r.to);
      if (range && nothing(range.rel)) continue;
      const line: RecallLine = { messageId: message.id, conversationId: message.conversationId, seq: message.seq };
      let piece = `line:${message.id}`;
      if (range && usable(range.rel)) {
        piece = `note:${range.rel}`;
        matched.set(piece, [...(matched.get(piece) ?? []), line]);
      } else lone.set(piece, message);
      lineVotes.push({ piece, rank: lineVotes.length });
    }
    const fused = fuse([known.map(({ id }, rank) => ({ piece: id, rank })), lineVotes]);
    const pieces: RecallPiece[] = [];
    for (const [key, score] of [...fused].sort((a, b) => b[1] - a[1])) {
      if (pieces.length >= limit) break;
      const piece = quiet(() => {
        const one = this.pieceOf(key, query || focus, matched.get(key) ?? [], lone.get(key), { byId, hitId, mateOf, agentId: by.agentId });
        return one ? [{ ...one, score: Number(score.toFixed(4)) }] : [];
      })[0];
      if (piece) pieces.push(piece);
    }
    return pieces;
  }

  /** One recalled piece, ready but for rendering its chat lines (context/fresh-start.ts does, with the turn's labels). */
  private pieceOf(key: string, query: string, matched: RecallLine[], lone: Message | undefined,
    { byId, hitId, mateOf, agentId }: { byId: Map<string, Doc>; hitId: (id: string) => string; mateOf: (id: string) => string | undefined; agentId: string }): Omit<RecallPiece, 'score'> | undefined {
    if (lone) {
      return { id: `chat:${lone.conversationId}:${lone.seq}`, kind: 'line', title: `chat line #${lone.seq}`, text: '', when: lone.createdAt,
        lines: [{ messageId: lone.id, conversationId: lone.conversationId, seq: lone.seq }] };
    }
    const doc = byId.get(key);
    if (!doc) return undefined;
    const text = doc.text();
    if (doc.kind !== 'note') return { id: hitId(key), kind: doc.kind === 'skill' ? 'skill' : 'document', title: text.title, text: text.description.trim() || excerpt(text.body, 300, query), lines: [] };
    const rel = key.slice(5);
    const note = this.notes.get(rel)!;
    const summary = note.text.body.split('\n')[0]?.trim() ?? '';
    const mate = mateOf(key);
    const title = mate ? `${note.text.title} (${mate}'s note)` : note.text.title; // as a find hit says it: not read as one's own
    const range = RANGE_NOTE.exec(rel);
    if (range) {
      const [, conversationId, from, to] = range;
      const keys = [...(KEY_LINES.exec(note.text.body)?.[1].matchAll(/#(\d+)/g) ?? [])].map((m) => Number(m[1]));
      const rows = this.db.all<{ id: string; seq: number; chars: number }>(
        `SELECT id, seq, length(body) AS chars FROM messages WHERE conversation_id = ? AND seq BETWEEN ? AND ? AND state = 'final' AND kind IN ('text', 'answer') AND body != ''`,
        [conversationId, Number(from), Number(to)]);
      const bySeq = new Map(rows.map((row) => [row.seq, row]));
      // Key lines first, then the matching ones (a task line or one that is only a file's name matched too, but is no line to show);
      // a range tagged before key lines existed shows its longest lines.
      const picked = [...keys.filter((seq) => bySeq.has(seq)).map((seq) => ({ seq, key: true })),
        ...matched.filter((line) => bySeq.has(line.seq)).map((line) => ({ seq: line.seq, key: false }))];
      if (!picked.length) picked.push(...rows.toSorted((a, b) => b.chars - a.chars).slice(0, 2).map((row) => ({ seq: row.seq, key: false })));
      const first = new Map<number, boolean>(); // a key line that also matched stays a key line
      for (const line of picked) if (!first.has(line.seq)) first.set(line.seq, line.key);
      const lines = [...first].slice(0, RANGE_LINES).sort((a, b) => a[0] - b[0])
        .map(([seq, isKey]) => ({ messageId: bySeq.get(seq)!.id, conversationId, seq, ...(isKey ? { key: true } : {}) }));
      return { id: hitId(key), kind: 'range', title: note.text.title, text: summary, lines, when: note.updated };
    }
    const runtime = RUNTIME_NOTE.exec(rel);
    // Unasked, a teammate's runtime range brings its summary only – knowledge.open shows its turns; one's own brings its best turns.
    if (runtime && runtime[1] !== agentId) return { id: hitId(key), kind: 'runtime', title, text: summary, lines: [], when: note.updated };
    if (runtime) {
      const zone = quiet(() => { const services = this.services?.(); return services ? [profileZone(services)] : []; })[0];
      const wanted = queryTerms(query, 1000);
      // The turns that hold the most of the focus's words, in their order.
      const turns = turnsBetween(this.db, runtime[1], Number(runtime[2]), Number(runtime[3])).map((turn) => turnDigest(this.db, turn, zone))
        .map((digest, at) => { const folded = foldText(digest); return { digest, at, fit: wanted.filter((word) => folded.includes(word)).length }; });
      const best = turns.toSorted((a, b) => b.fit - a.fit || a.at - b.at).slice(0, 2).sort((a, b) => a.at - b.at).map((turn) => turn.digest);
      return { id: hitId(key), kind: 'runtime', title: note.text.title, text: [summary, ...best].join('\n'), lines: [], when: note.updated };
    }
    const description = note.description?.trim();
    const body = excerpt(note.text.body, 700, query);
    return { id: hitId(key), kind: 'note', title, text: description && !body.includes(description) ? `${description}\n${body}` : body, lines: [], when: note.updated };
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
    const found = skillDocs(skills, agentId, this.skillPages);
    this.routedSkills.set(agentId, found.routed);
    docs.push(...found.docs);
    for (const [id, hit] of found.mine) mine.set(id, hit);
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

  /** The finished runs that gave an answer, newest first, with the index holding exactly them. Called one at a time (afterWalk). */
  private async savedRuns(): Promise<SavedRun[]> {
    try {
      const runs = this.db.all<SavedRun>(
        `SELECT r.id, r.agent_id, r.conversation_id, r.task_id, r.split_id, r.ended_at, r.model FROM runs r WHERE r.ended_at IS NOT NULL
           AND EXISTS (SELECT 1 FROM run_items i WHERE i.run_id = r.id AND i.kind = 'note' AND i.name = 'Answer')
         ORDER BY r.started_at DESC LIMIT ?`, [TURNS_MAX]);
      const docs = runs.map((run) => ({
        id: run.id, version: String(run.ended_at),
        text: () => ({ title: (run.split_id && partOf(this.db, run.split_id)) || '', description: '', body: answerOf(this.db, run.id) }),
      }));
      while (!this.turns.sync(docs, TURNS_BATCH)) await setImmediate();
      return runs;
    } catch { return []; } // as quiet() below: the other sources still answer
  }

  /** The saved answers of the agent and its teammates; the best of them stands level with the best chat line. */
  private turnHits(query: string, limit: number, by: SearchBy, runs: SavedRun[]): SearchHit[] {
    const byId = new Map(runs.map((run) => [run.id, run]));
    const whose = runReach(this.db, by.agentId);
    const hits = this.turns.search(query, limit, (id) => { const run = byId.get(id); return !!run && whose(run) !== undefined; },
      (id, score) => (byId.get(id)!.agent_id === by.agentId ? score : score * TEAMMATE));
    return hits.map(({ id, score }) => {
      const run = byId.get(id)!;
      return {
        id: `turn:${id}`, kind: 'turn' as const, title: `${runName(this.db, run, whose(run)!)}${run.model ? ` · ${run.model}` : ''}`,
        line: excerpt(answerOf(this.db, id), LINE_CHARS, query), when: run.ended_at, score: score / (hits[0].score || 1),
      };
    });
  }
}

/** The best of each in turn; an answer that also stands in the chat comes once, as whichever ranks first. */
function inTurn(turns: SearchHit[], chats: SearchHit[]): SearchHit[] {
  const seen = new Map<string, SearchHit['kind']>();
  return Array.from({ length: Math.max(turns.length, chats.length) }, (_, i) => [turns[i], chats[i]]).flat().filter((hit) => {
    if (!hit || (seen.get(hit.line) ?? hit.kind) !== hit.kind) return false;
    seen.set(hit.line, hit.kind);
    return true;
  });
}

/** A source that cannot be read gives nothing; the others still answer. */
function quiet<T>(work: () => T[]): T[] {
  try { return work(); } catch { return []; }
}
