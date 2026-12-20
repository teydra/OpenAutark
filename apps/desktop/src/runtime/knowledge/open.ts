// Opening what the one search found, by its id, page by page: a note (a chat range's note brings its original lines, a range of
// one's own runtime its turns), a skill, a
// home-project text, a secret's catalog line, the chat lines around a hit or an earlier answer of one's own. A skill of the home
// project or of a folder is opened by the tool itself (tools/builtin/find.ts).
// Owns: the ids and the paging. Never: returns a secret value, another chat than the agent's own or more than one page.

import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { externalMarker } from '../../shared/text/external.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import type { Row } from '../db/database.ts';
import { SECRET_WHERE, catalogEntries, catalogLine } from '../secrets/metadata.ts';
import { dayName, fullDateTime, profileZone } from '../context/time.ts';
import '../contracts/agent-core.ts';
import { holdsAt, itemOfEntry, type MemoryTree } from './memory-tree.ts';
import { RANGE_NOTE, RUNTIME_NOTE, turnDigest, turnsBetween } from './tagger.ts';
import { answerOf, partOf } from './search.ts';

export const PAGE_CHARS = 6000;
const GONE = 'This does not exist (any more). Search again with knowledge.find.';
/** Chat lines shown before and after a found one. */
const AROUND = 8;

export interface Opened { text: string; page: number; pages: number }

const gone = (): never => { throw new WorkforceError('not_found', GONE); };

/** Pages of at most `max` characters that together are `text`: cut after a line's end, a long line inside it. */
export function pagesOf(text: string, max = PAGE_CHARS): string[] {
  const pages: string[] = [];
  let at = 0;
  while (text.length - at > max) {
    let end = text.lastIndexOf('\n', at + max - 1) + 1;
    if (end <= at + max / 2) end = at + max - (text.codePointAt(at + max - 1)! > 0xffff ? 1 : 0); // never half a surrogate pair
    pages.push(text.slice(at, end));
    at = end;
  }
  return [...pages, text.slice(at)];
}

function paged(text: string, page = 1): Opened {
  const pages = pagesOf(text);
  const at = Math.min(Math.max(1, page), pages.length);
  return { text: pages[at - 1], page: at, pages: pages.length };
}

/** The chat lines `from`..`to` as "#12 Name: text" – every line the search indexes, with its files' names; the chat must be one the agent is in. */
export function chatLines(services: RuntimeServices, agentId: string, conversationId: string, from: number, to: number): string {
  return chatRows(services, agentId, conversationId, from, to).map((row) => row.line).join('\n');
}

function chatRows(services: RuntimeServices, agentId: string, conversationId: string, from: number, to: number): Array<{ seq: number; line: string }> {
  if (!services.db.get('SELECT 1 FROM members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL', [conversationId, agentId])) return gone();
  return services.db.all<Row>(
    `SELECT m.*, a.name FROM messages m LEFT JOIN agents a ON a.id = m.author_id
     WHERE m.conversation_id = ? AND m.seq BETWEEN ? AND ? AND m.kind <> 'status' ORDER BY m.seq`, [conversationId, from, to])
    .map((row) => {
      const m = toMessage(row);
      const files = m.attachments.length ? ` [files: ${m.attachments.map((file) => file.name).join(', ')}]` : '';
      return { seq: m.seq, line: `#${m.seq} ${row.name ?? (m.authorKind === 'human' ? 'Person' : m.authorKind)}: ${m.body}${files}` };
    });
}

/** One page of a note. Search hides a note outside its validity; opened by its id it stays readable and every page says so. */
function openNote(services: RuntimeServices, tree: MemoryTree, agentId: string, ref: string, page?: number): Opened {
  const rel = tree.fileRel(ref);
  const entry = tree.read(rel);
  if (!entry) return gone();
  const item = itemOfEntry(entry);
  const zone = profileZone(services);
  const now = services.clock.now();
  const head = `${item.title} (note ${rel}; saved ${dayName(item.recordedAt, zone, now)}${item.tags.length ? `; tags: ${item.tags.join(', ')}` : ''})`;
  const range = RANGE_NOTE.exec(rel);
  const runtime = RUNTIME_NOTE.exec(rel);
  // A tagged range of one's own runtime brings its turns; a teammate's shows its summary and tags only.
  const turns = runtime && runtime[1] === agentId
    ? turnsBetween(services.db, agentId, Number(runtime[2]), Number(runtime[3])).map((turn) => `${turnDigest(services.db, turn, zone)}\n  (knowledge.open turn:${turn.id} shows the whole answer)`).join('\n')
    : '';
  const lines = range ? `\n\nThe chat lines then:\n${chatLines(services, agentId, range[1], Number(range[2]), Number(range[3]))}`
    : turns ? `\n\nMy turns then:\n${turns}` : '';
  const opened = paged(`${head}\n${item.description ? `${item.description}\n` : ''}\n${item.body}${lines}`, page);
  if (holdsAt(item, now)) return opened;
  const when = [['from', item.validFrom], ['until', item.validTo]] as const;
  const interval = when.flatMap(([word, at]) => (at === undefined ? [] : [`${word} ${fullDateTime(at, zone)}`])).join(' ');
  const state = item.validTo !== undefined && now >= item.validTo ? 'EXPIRED' : 'NOT YET VALID';
  return { ...opened, text: `${state}, not current (valid ${interval})\n${opened.text}` };
}

/** Opens one hit of the search (or a skill by its bare name) for `agentId`. */
export function openKnowledge(services: RuntimeServices, tree: MemoryTree, agentId: string, id: string, page?: number): Opened {
  const [first, ...rest] = id.split(':');
  const prefix = rest.length ? first : ''; // a reserved word is a prefix only with its colon: a skill may be named chat
  const value = rest.join(':');
  if (prefix === 'secret') {
    const entry = catalogEntries(services).find((item) => item.id === value) ?? gone();
    return paged(`${services.secrets.redact(catalogLine(entry, entry.handles, 4000))}\n\n${SECRET_WHERE}`, page);
  }
  if (prefix === 'chat') {
    const seq = Number(rest.at(-1));
    const rows = chatRows(services, agentId, rest.slice(0, -1).join(':'), seq - AROUND, seq + AROUND);
    const at = rows.findIndex((row) => row.seq === seq);
    if (at < 0) return gone();
    const lines = rows.map((row) => row.line).join('\n');
    // Without a page: the one the found line starts on – by its row's place, not by a "#n " printed inside another line.
    const start = rows.slice(0, at).reduce((sum, row) => sum + row.line.length + 1, 0);
    let end = 0;
    return paged(lines, page ?? 1 + pagesOf(lines).findIndex((part) => (end += part.length) > start));
  }
  if (prefix === 'turn') {
    const run = services.db.get<{ agent_id: string; model: string | null; split_id: string | null; ended_at: number | null }>(
      'SELECT agent_id, model, split_id, ended_at FROM runs WHERE id = ?', [value]);
    if (!run || run.agent_id !== agentId) return gone();
    const what = (run.split_id && partOf(services.db, run.split_id)) || 'my earlier answer';
    const head = `${what}${run.model ? ` · model ${run.model}` : ''}${run.ended_at ? ` · ${dayName(run.ended_at, profileZone(services), services.clock.now())}` : ''}`;
    return paged(`${head}\n\n${answerOf(services.db, value) || gone()}`, page);
  }
  if (prefix === 'doc') {
    const home = services.agentCore?.homes?.usable(agentId);
    const file = home ? services.agentCore!.homes!.instructionsIn(home).find((item) => item.route === value) : undefined;
    return file ? paged(`${externalMarker({ kind: 'project', folder: 'my home project' })}\n\n${file.text}`, page) : gone();
  }
  if (prefix === 'note' || (prefix !== 'skill' && /\.md$/i.test(id))) return openNote(services, tree, agentId, prefix === 'note' ? value : id, page);
  const name = prefix === 'skill' ? value : id;
  const skill = services.skills.get(name, agentId) ?? gone();
  const opened = paged(skill.body, page);
  return { ...opened, text: `${opened.page === 1 ? `Skill ${name}, loaded – how I work where it fits my task (folder: ${skill.info.path})\n\n` : ''}${opened.text}` };
}
