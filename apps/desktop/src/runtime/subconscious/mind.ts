// The subconscious's mind (03.12.2026, owner: "dass das Ding sich einfach alles merken kann … obwohl es nur ein Luna-Modell ist
// … ein draufkommendes System" – and the calls before a turn should use the cache): one kept conversation per agent on the
// Decisions lane (decision/engine-runner.ts createChatOpener) – Luna on a Codex thread kept loaded, Haiku in a Claude Code
// process kept open, an API model with the conversation replayed as items that only grow at their end.
// It opens with who it is (MIND_SYSTEM), the agent's card with its standing words, a map of where the memory it reads lies (its
// folders, each with its description or its newest titles) and every skill the agent has, numbered (#12) – mind-opening.ts.
// 04.12.2026 (owner: "wenn es Millionen Einträge gibt, wie soll das Unterbewusstsein das handeln?"): no list of entries – in
// company-2 the 388 entries one agent reads were 96,886 characters as a list and only 191 fitted; the map grows with folders,
// not entries. Entries come with the lines: each turn of the agent with content is one line on it – what is new in the chat
// since its last line (the person, colleagues, the agent's own replies), what wakes the turn, what memory gained since (any
// writer – knowledge.upserted, MAX_CHANGES a line), and the word search (look.ts) over what wakes the turn and what people said
// since. Every entry gets a number that holds for the whole conversation; one already shown comes back as its number only, so
// the conversation gathers what matters to this agent now, and that is cached. A small model only has to recognise what is in
// front of it. One answer (MIND_SCHEMA) does it all: the turn's effort, pointers for the turn ("## From my memory": #n with its
// sentence of what it changes – hints.ts), notes to keep (new, or an update of #n) and a keyword thought.
// Measured 23.11.–03.12.2026 in company-2 (7,910 one-shot calls before a turn): on Luna 99.5 % read nothing from the cache,
// 6,124 input tokens a call (median), 13.4 s median; an agent's next call came within 10 min in 66 %, within an hour in 92 %;
// no entry of 610 was ever kept by the subconscious (nothing ran after a turn, and the call before a turn kept nothing).
// A mind lives while its cache does: a new one opens after the cache life of its engine without a line (route-turn.ts
// cacheLife), when its conversation passed MIND_TOKENS, or when the person forgets something (a mind may hold it). At most
// MAX_MINDS live; the one used least recently goes. A failed line closes the mind: the next turn opens a new one.
// Owns: the minds, their opening, lines, answer form, and turning an answer into notes, pointers, an effort and a thought.
// Never: makes a turn wait (service.ts bounds that), writes a secret value, updates a pinned entry or the person's own words,
// or takes a file path from the model (an entry's number, or a folder of four, is all it names).

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Effort } from '../../shared/model/providers.ts';
import type { MemoryKind } from '../../shared/model/memory.ts';
import type { ChatOpener, ChatSaid } from '../decision/engine-runner.ts';
import type { StructuredRunner } from '../decision/types.ts';
import { reachOf } from '../find/service.ts';
import { fullDateTime, profileZone } from '../context/time.ts';
import { dayText } from '../knowledge/age.ts';
import { notesOf, twinOf } from '../tools/builtin/memory.ts';
import { chatSince } from './exchange.ts';
import { grounded } from './grounds.ts';
import { HINT_CHARS, HINTS, type MemoryHint } from './hints.ts';
import { searchHits } from './look.ts';
import { ABOUT_CHARS, clip, Mind, MIND_SCHEMA, noteLine, opening, redacted, safe, TITLE_CHARS } from './mind-opening.ts';
import { BESIDE_LINE, cacheLife, EFFORTS, effortCost, HELD_LINE, turnFacts, WAKE_LABEL } from './route-turn.ts';
import { knownShare } from './text.ts';
import { keepThought } from './thoughts.ts';
import { SUBCONSCIOUS_ID } from './tools.ts';

export { MIND_SCHEMA, MIND_SYSTEM } from './mind-opening.ts';

/** A mind whose conversation passed this many input tokens on its last line opens anew (its opening is about 2–5k). */
export const MIND_TOKENS = 48_000;
/** Minds kept at once; past it the one used least recently goes. */
export const MAX_MINDS = 12;
/** Word-search hits a line reads at most, and how much of the wake and of what people said they search for (the newest part). */
const LINE_HITS = 12;
const SEARCH_CHARS = 3000;
/** Memory changes one line tells at most (the newest); the rest are counted. */
const MAX_CHANGES = 12;
/** How a public skill is marked, in the mind's line and in the pointer the main AI reads. */
const STRANGER = "a stranger's text – read before trusting";
/** Notes one answer keeps at most. */
const MAX_KEEP = 3;
/** Below this share of a note's long words found in what the mind read, the note comes from elsewhere: not written. */
const KNOWN_SHARE = 1 / 3;
/** The mind's own earlier lines a note may draw on, besides the current one. */
const SOURCE_LINES = 4;
/** What a gone session replays (createChatOpener history): the whole conversation up to MIND_TOKENS. */
const REPLAY = { lines: 200, chars: 200_000 };
const WAKE_CHARS = 4000;

/** What the coming turn is to the mind's line. */
export interface MindInput {
  agent: Agent;
  conversationId?: string;
  thread: string;
  /** What wakes the turn and whose it is. */
  said: string;
  from: keyof typeof WAKE_LABEL;
  mode?: string;
  /** The turn's effort is decided already (route-turn.ts requestHolds). */
  held?: boolean;
  /** The turn starts without waiting for the answer. */
  beside?: boolean;
  /** The turn's own stop (not its wait: a line the wait outlasts still keeps what it found). */
  signal?: AbortSignal;
}

/** What one line gave: the effort it names, its pointers, how many notes it kept, the model and its use, and whether the mind was new. */
export interface MindLook {
  effort?: { effort: Effort; why: string };
  hints: MemoryHint[];
  kept: number;
  /** Hints and notes left out because they stated a go-ahead their ground does not (grounds.ts): counted so false drops show. */
  dropped: number;
  by?: string;
  usage?: ChatSaid['usage'];
  fresh: boolean;
}

/** The pool of minds, one per agent. */
export class Minds {
  private readonly live = new Map<string, Mind>();
  private readonly opening = new Map<string, Promise<{ mind: Mind; fresh: boolean }>>();
  private listening = false;
  private readonly deps: { services: () => RuntimeServices; opener: (agentId: string) => ChatOpener | undefined };

  constructor(deps: { services: () => RuntimeServices; opener: (agentId: string) => ChatOpener | undefined }) {
    this.deps = deps;
  }

  /** Whether a model can run a mind now. */
  ready(agentId: string): boolean {
    return this.deps.opener(agentId) !== undefined;
  }

  /** One line on the agent's mind and what its answer gave; notes and the thought are kept here. Undefined when no model runs it or it failed. */
  async look(input: MindInput): Promise<MindLook | undefined> {
    const services = this.deps.services();
    const opener = this.deps.opener(input.agent.id);
    if (!opener || input.signal?.aborted) return undefined;
    this.listen(services);
    let mind: Mind | undefined;
    try {
      const got = await this.mindFor(services, opener, input);
      mind = got.mind;
      if (input.signal?.aborted) return undefined;
      const { line, person } = await this.lineText(services, mind, input);
      if (!mind.chat) throw new Error('the mind has no conversation');
      const said = await mind.chat.say({ input: line, ...(input.signal ? { signal: input.signal } : {}) });
      if (input.signal?.aborted) return undefined;
      mind.lastAt = services.clock.now();
      mind.lines += 1;
      mind.by = said.by;
      mind.tokens = said.usage?.inputTokens ?? mind.tokens + Math.ceil(line.length / 4);
      mind.recent.push({ source: line, person, ...(input.conversationId ? { chat: input.conversationId } : {}) });
      if (mind.recent.length > SOURCE_LINES + 1) mind.recent.shift();
      const answer = readAnswer(said);
      if (!answer) throw new Error('the answer was no JSON object');
      let dropped = 0;
      const drop = () => { dropped += 1; };
      const kept = await this.keep(services, mind, input, answer.keep, drop);
      const hints = hintsOf(services, mind, answer.hints, drop);
      const thought = typeof answer.thought === 'string' ? answer.thought.trim() : '';
      if (thought) { try { keepThought(services, input.agent, thought); } catch { /* a thought is no loss */ } }
      const effort = EFFORTS.find((one) => one === String(answer.effort ?? '').toLowerCase());
      const why = String(answer.why ?? answer.hardest ?? '').replace(/\s+/g, ' ').trim();
      return {
        ...(effort ? { effort: { effort, why } } : {}),
        hints, kept, dropped, ...(said.by ? { by: said.by } : {}), ...(said.usage ? { usage: said.usage } : {}), fresh: got.fresh,
      };
    } catch (error) {
      if (mind) this.drop(mind);
      try { services.log.debug('subconscious mind line failed', { agentId: input.agent.id, error: String(error) }); } catch { /* nothing to report to */ }
      return undefined;
    }
  }

  /** The person's Forget: a mind may hold what was forgotten – every mind opens anew. */
  forgetAll(): void {
    for (const mind of [...this.live.values()]) this.drop(mind);
  }

  /** The app stops: every kept conversation is let go. */
  close(): void {
    this.forgetAll();
  }

  /** How many minds live (tests, the log). */
  size(): number {
    return this.live.size;
  }

  private drop(mind: Mind): void {
    if (this.live.get(mind.agentId) === mind) this.live.delete(mind.agentId);
    try { mind.chat?.close(); } catch { /* gone already */ }
  }

  /** The agent's mind: the live one while its cache lives and it is not full, else a new one (one opening at a time per agent). */
  private async mindFor(services: RuntimeServices, opener: ChatOpener, input: MindInput): Promise<{ mind: Mind; fresh: boolean }> {
    const now = services.clock.now();
    const held = this.live.get(input.agent.id);
    if (held) {
      const engine = held.by ? safe(() => services.catalog.get(held.by!)?.engine, undefined) ?? held.by.split(':')[0] : undefined;
      const cold = held.lines > 0 && now - held.lastAt > cacheLife(engine).ms;
      if (!cold && held.tokens < MIND_TOKENS) return { mind: held, fresh: false };
      this.drop(held);
    }
    const pending = this.opening.get(input.agent.id);
    if (pending) return pending;
    const opened = (async () => {
      const reach = safe(() => reachOf(services, input.agent.id).folders, ['']);
      const mind = new Mind(input.agent.id, reach, now);
      const system = await opening(services, mind, input.agent, input.mode ?? input.agent.mode);
      mind.chat = opener({ purpose: 'subconscious', system, effort: 'low', schema: MIND_SCHEMA, history: REPLAY, label: 'subconscious' });
      mind.chat.open();
      this.live.set(input.agent.id, mind);
      this.trim();
      return { mind, fresh: true };
    })();
    this.opening.set(input.agent.id, opened);
    try { return await opened; } finally { this.opening.delete(input.agent.id); }
  }

  /** At most MAX_MINDS: the ones used least recently go. */
  private trim(): void {
    const minds = [...this.live.values()].sort((a, b) => a.lastAt - b.lastAt);
    for (const mind of minds.slice(0, Math.max(0, minds.length - MAX_MINDS))) this.drop(mind);
  }

  /** Memory written by anyone reaches each mind that reads it, as a change in its next line (the newest last). */
  private listen(services: RuntimeServices): void {
    if (this.listening) return;
    this.listening = true;
    try {
      services.bus.on('knowledge.upserted', (item) => {
        for (const mind of this.live.values()) {
          if (!mind.reads(item.id) || item.expiredAt) continue;
          const known = mind.numbers.has(item.id);
          const fixed = item.pinned || item.kind === 'reference';
          const n = mind.number(item.id, { key: item.id, open: `knowledge.open "note:${item.id}"`, note: item.id, ...(fixed ? { fixed } : {}) });
          mind.changes.delete(item.id);
          mind.changes.set(item.id, { n, line: `${known ? 'changed' : 'written'}: ${noteLine(services, mind.agentId, n, item)}` });
        }
      });
      services.bus.on('knowledge.removed', ({ ids }) => {
        for (const mind of this.live.values()) {
          for (const id of ids) {
            const n = mind.numbers.get(id);
            if (n === undefined) continue;
            mind.entries.delete(n);
            mind.changes.delete(id);
            mind.changes.set(id, { n, line: `forgotten: #${n}` });
          }
        }
      });
    } catch { /* no bus: a mind learns of an entry by the word search alone */ }
  }

  /**
   * The word search's hits as lines: an entry shown before in this conversation by its number only, any other with its number
   * (a note as its title, description, place and day), how it begins, and – a pinned note, the person's words, a secret – never
   * an entry a note may update.
   */
  private async hitLines(services: RuntimeServices, mind: Mind, input: MindInput, text: string): Promise<string[]> {
    const hits = await searchHits(services, { agent: input.agent, thread: input.thread, text, limit: LINE_HITS, ...(input.conversationId ? { conversationId: input.conversationId } : {}), ...(input.mode ? { mode: input.mode } : {}), ...(input.signal ? { signal: input.signal } : {}) });
    const before: number[] = [];
    const fresh: string[] = [];
    for (const hit of hits) {
      const note = /^note:/.test(hit.id) ? hit.id.slice('note:'.length) : undefined;
      const key = note ?? hit.id;
      const had = mind.numbers.get(key);
      if (had !== undefined && mind.entries.has(had) && mind.shown.has(had)) { before.push(had); continue; }
      const item = note ? safe(() => services.knowledge.get(note), undefined) : undefined;
      // a public skill (find/library.ts, after the local hits): a stranger's text, opened by library.open, never a note's to update
      const library = hit.id.startsWith('library:') ? hit.id.slice('library:'.length) : undefined;
      const fixed = library !== undefined || hit.kind === 'reference' || hit.kind === 'secret' || item?.pinned === true || item?.kind === 'reference';
      const open = hit.kind === 'secret' ? redacted(services, hit.handles ?? `secret://${hit.id.slice('secret:'.length)}`)
        : library !== undefined ? `library.open "${library}" – ${STRANGER}` : `knowledge.open "${hit.id}"`;
      const n = mind.number(key, { key, open, ...(note ? { note } : {}), ...(fixed ? { fixed } : {}) });
      mind.shown.add(n);
      const head = hit.head ? ` – begins: ${hit.head}` : '';
      const kind = library !== undefined ? `public skill (${STRANGER})` : hit.kind;
      const origin = library !== undefined && hit.origin ? ` – ${clip(hit.origin, ABOUT_CHARS)}` : '';
      fresh.push(item ? `${noteLine(services, input.agent.id, n, item)}${head}`
        : redacted(services, `#${n} ${kind}: ${clip(hit.title, TITLE_CHARS)}${hit.description ? ` – ${clip(hit.description, ABOUT_CHARS)}` : ''}${origin}${head}`));
    }
    return [
      ...(fresh.length ? ['', 'The word search found for these words:', ...fresh] : []),
      ...(before.length ? ['', `${fresh.length ? 'And' : 'The word search found'}, shown before: ${before.map((n) => `#${n}`).join(', ')}.`] : []),
    ];
  }

  /**
   * One line: the time, what is new in the chat, what wakes the turn, memory changes, the word search's hits, how the coming
   * turn runs. With it the person's own words in it – the only ground a note of a go-ahead stands on (08.12.2026, grounds.ts).
   */
  private async lineText(services: RuntimeServices, mind: Mind, input: MindInput): Promise<{ line: string; person: string }> {
    const zone = safe(() => profileZone(services), undefined);
    const now = services.clock.now();
    const out = [`— ${safe(() => fullDateTime(now, zone), new Date(now).toISOString())} —`];
    let chatHas = '';
    let peopleSaid: string[] = [];
    let person: string[] = [];
    if (input.conversationId) {
      const first = !mind.seen.has(input.conversationId);
      const read = safe(() => chatSince(services, { agentId: input.agent.id, conversationId: input.conversationId!, ...(first ? {} : { afterSeq: mind.seen.get(input.conversationId!) }) }), { lines: [] as string[], person: [] as string[] });
      person = read.person;
      if (read.seq !== undefined) mind.seen.set(input.conversationId, read.seq);
      const title = safe(() => services.chats.get(input.conversationId!)?.title?.trim(), undefined);
      const name = title ? `the chat "${clip(title, 80)}"` : 'its chat';
      if (read.lines.length) {
        out.push('', first ? `${name[0].toUpperCase()}${name.slice(1)}, its newest lines (oldest first):` : `New in ${name} since my last line:`, ...read.lines);
        chatHas = read.lines.join('\n');
        // what people said – not the agent's own replies – is searched with the wake (the label before each line goes)
        const own = `${input.agent.name} (the agent):`;
        peopleSaid = read.lines.filter((line) => !line.startsWith(own)).map((line) => line.slice(line.indexOf(': ') + 2));
      } else out.push('', `Nothing new in ${name}.`);
    }
    const said = input.said.trim();
    const shown = input.from === 'person' && said && chatHas.includes(said.slice(0, 200));
    out.push('', `${WAKE_LABEL[input.from]} ${shown ? '(the line above)' : clip(said, WAKE_CHARS)}`);
    if (input.from === 'person' && !input.conversationId) person = [said]; // no chat to tell whose: the wake is the person's line
    if (mind.changes.size) {
      const all = [...mind.changes.values()];
      const told = all.slice(-MAX_CHANGES);
      out.push('', 'Memory changed since my last line:', ...told.map((change) => change.line),
        ...(all.length > told.length ? [`(and ${all.length - told.length} more – the word search finds them when they matter)`] : []));
      for (const change of told) mind.shown.add(change.n);
      mind.changes.clear();
    }
    const asked = [...peopleSaid, ...(shown ? [] : [said])].join('\n').slice(-SEARCH_CHARS);
    out.push(...await this.hitLines(services, mind, input, asked));
    const coming = input.held ? HELD_LINE : input.beside ? BESIDE_LINE : turnFacts(services, input.agent, input.conversationId);
    const cost = input.held || input.beside ? '' : effortCost(services, input.agent, now);
    out.push('', ...(coming ? [coming] : []), ...(cost ? [cost] : []), 'My answer as one JSON object.');
    return { line: redacted(services, out.join('\n')), person: redacted(services, person.join('\n')) };
  }

  /** The answer's notes, at most MAX_KEEP: each drawn from what I read, an update of its entry or of the note it repeats, else new. */
  private async keep(services: RuntimeServices, mind: Mind, input: MindInput, given: unknown, drop: () => void): Promise<number> {
    if (!Array.isArray(given)) return 0;
    const source = mind.recent.map((line) => line.source).join('\n');
    const person = mind.recent.filter((line) => line.chat === input.conversationId).map((line) => line.person).join('\n'); // an OK said in another chat is for another thing
    let kept = 0;
    for (const raw of given.slice(0, MAX_KEEP)) {
      const note = raw as { n?: unknown; folder?: unknown; kind?: unknown; title?: unknown; text?: unknown } | null;
      const title = typeof note?.title === 'string' ? note.title.trim().slice(0, 160) : '';
      const text = typeof note?.text === 'string' ? note.text.trim() : '';
      if (!title || !text) continue;
      if ((knownShare(source, `${title} ${text}`) ?? 1) < KNOWN_SHARE) continue;
      if (!grounded(`${title}. ${text}`, person)) { drop(); continue; } // a go-ahead stands on the person's own words, nothing else (grounds.ts)
      try {
        const entry = typeof note?.n === 'number' && note.n > 0 ? mind.entries.get(note.n) : undefined;
        if (entry?.fixed) continue; // a pinned entry or the person's own words: the agent or the person changes them
        let path = entry?.note;
        const folder = path ? undefined : folderOf(input, String(note?.folder ?? ''));
        if (folder) path = twinOf(await notesOf(services, folder), title, text)?.id;
        const kind = typeof note?.kind === 'string' ? note.kind as MemoryKind : undefined;
        const from = input.conversationId ? `chat:${input.conversationId}` : input.thread || SUBCONSCIOUS_ID;
        const written = services.knowledge.memoryWrite({
          ...(path ? { path } : { folder: folder! }), title, text, ...(kind ? { kind } : {}), source: from, by: SUBCONSCIOUS_ID,
          ...(path ? addedToPerson(services, path, text, from) : {}),
        });
        if (written.outcome !== 'unchanged') kept += 1;
      } catch (error) {
        try { services.log.debug('subconscious note not kept', { agentId: input.agent.id, error: String(error) }); } catch { /* nothing to report to */ }
      }
    }
    return kept;
  }
}

/**
 * A kept conversation over a one-shot runner (service.ts with a given `runner` – tests, a runner without engines): each line is
 * one call with the stable part as its system prompt and the conversation so far in front of the line, as a gone session's
 * replay brings it.
 */
export function runnerOpener(runner: StructuredRunner): ChatOpener {
  return ({ purpose, system, effort, schema }) => {
    const earlier: string[] = [];
    let closed = false;
    return {
      open() {},
      async say(line) {
        if (closed) throw new Error('This conversation is closed.');
        const prompt = earlier.length ? `Earlier in this conversation, in order:\n${earlier.join('\n\n')}\n\n${line.input}` : line.input;
        const reply = await runner({ purpose, system, prompt, ...(schema ? { schema } : {}), ...(effort ? { effort } : {}), ...(line.signal ? { signal: line.signal } : {}), ...(line.deadlineMs ? { deadlineMs: line.deadlineMs } : {}) });
        earlier.push(`${line.input}\nI answered: ${reply.text.trim() || JSON.stringify(reply.structured ?? '')}`);
        return { text: reply.text, by: reply.by ?? '', kept: false, ...(reply.structured !== undefined ? { structured: reply.structured } : {}), ...(reply.usage ? { usage: reply.usage } : {}) };
      },
      close() { closed = true; },
    };
  };
}

/**
 * A person's note (company/people, one per person, many facts) of which the mind read only the first words: its title, text
 * and source stay and what is new comes below as a dated line (08.12.2026, live: a switchboard number replaced the note's
 * text). Nothing for any other note: the answer rewrites it.
 */
function addedToPerson(services: RuntimeServices, path: string, text: string, source: string): { title?: string; text?: string; source?: string } {
  const old = safe(() => services.knowledge.memoryRead(path), undefined);
  if (!old?.path.startsWith('company/people/')) return {};
  const day = dayText(services.clock.now(), profileZone(services));
  return { title: old.title, text: old.text.includes(text) ? old.text : `${old.text}\n\n${day}, ${source}: ${text}`, source: old.source ?? source };
}

/** A note's folder as the mind names it: one of four, never a path of its own. */
function folderOf(input: MindInput, folder: string): string {
  if (folder === 'agent') return `agents/${input.agent.id}`;
  if (folder === 'chat' && input.conversationId) return `chats/${input.conversationId}`;
  if (folder === 'branch' && input.agent.spaceId) return `branches/${input.agent.spaceId}`;
  return 'company';
}

/** The answer as an object: the engine's parsed answer, else the JSON in its text. */
function readAnswer(said: ChatSaid): Record<string, unknown> | undefined {
  let value = said.structured;
  if (!value || typeof value !== 'object') {
    try { value = JSON.parse(/\{[\s\S]*\}/.exec(said.text)?.[0] ?? ''); } catch { return undefined; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** What a note says – title, description and text – as a hint's ground; '' for no note or one gone. */
function noteText(services: RuntimeServices, id: string | undefined): string {
  const item = id ? safe(() => services.knowledge.get(id), undefined) : undefined;
  return item ? [item.title, item.description ?? '', item.body].join('\n') : '';
}

/**
 * The answer's pointers as hints (hints.ts): an entry the mind knows, with its sentence, at most HINTS, each once. A sentence
 * that states a go-ahead goes unless the note it cites states one too (08.12.2026, grounds.ts: a hint said an OK was passed on,
 * citing a note that said the opposite); an entry that is no note grounds none.
 */
function hintsOf(services: RuntimeServices, mind: Mind, given: unknown, drop: () => void): MemoryHint[] {
  if (!Array.isArray(given)) return [];
  const out = new Map<string, MemoryHint>();
  for (const raw of given) {
    if (out.size >= HINTS) break;
    const pick = raw as { n?: unknown; line?: unknown } | null;
    const entry = typeof pick?.n === 'number' ? mind.entries.get(pick.n) : undefined;
    const line = clip(redacted(services, String(pick?.line ?? '')), HINT_CHARS - 2);
    if (!entry || !line || out.has(entry.key)) continue;
    if (!grounded(line, noteText(services, entry.note))) { drop(); continue; }
    out.set(entry.key, { id: entry.key, line, open: entry.open });
  }
  return [...out.values()];
}
