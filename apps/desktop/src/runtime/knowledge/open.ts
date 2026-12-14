// Opening what the one search found, by its id, page by page: a note (a chat range's note brings its original lines), a skill, a
// home-project text, a secret's catalog line, the chat lines around a hit or an earlier answer of one's own. A skill of the home
// project or of a folder is opened by the tool itself (tools/builtin/find.ts).
// Owns: the ids and the paging. Never: returns a secret value, another chat than the agent's own or more than one page.

import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { externalMarker } from '../../shared/text/external.ts';
import { SECRET_WHERE, catalogEntries, catalogLine } from '../secrets/metadata.ts';
import { dayName, profileZone } from '../context/time.ts';
import '../contracts/agent-core.ts';
import { itemOfEntry, type MemoryTree } from './memory-tree.ts';
import { RANGE_NOTE } from './tagger.ts';
import { answerOf, partOf } from './search.ts';

export const PAGE_CHARS = 6000;
const GONE = 'This does not exist (any more). Search again with knowledge.find.';
/** Chat lines shown before and after a found one. */
const AROUND = 8;

export interface Opened { text: string; page: number; pages: number }

const gone = (): never => { throw new WorkforceError('not_found', GONE); };

/** Pages of at most `max` characters, cut at a line. */
export function pagesOf(text: string, max = PAGE_CHARS): string[] {
  const pages: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current && current.length + line.length + 1 > max) { pages.push(current); current = ''; }
    current = current ? `${current}\n${line.slice(0, max)}` : line.slice(0, max);
  }
  return [...pages, current];
}

function paged(text: string, page = 1): Opened {
  const pages = pagesOf(text);
  const at = Math.min(Math.max(1, page), pages.length);
  return { text: pages[at - 1], page: at, pages: pages.length };
}

/** The chat lines `from`..`to` as "#12 Name: text"; the chat must be one the agent is in. */
export function chatLines(services: RuntimeServices, agentId: string, conversationId: string, from: number, to: number): string {
  if (!services.db.get('SELECT 1 FROM members WHERE conversation_id = ? AND member_id = ? AND left_at IS NULL', [conversationId, agentId])) return gone();
  return services.db.all<{ seq: number; body: string; name: string | null; author_kind: string }>(
    `SELECT m.seq, m.body, m.author_kind, a.name FROM messages m LEFT JOIN agents a ON a.id = m.author_id
     WHERE m.conversation_id = ? AND m.seq BETWEEN ? AND ? AND m.kind = 'text' ORDER BY m.seq`, [conversationId, from, to])
    .map((row) => `#${row.seq} ${row.name ?? (row.author_kind === 'human' ? 'Person' : row.author_kind)}: ${row.body}`).join('\n');
}

function noteText(services: RuntimeServices, tree: MemoryTree, agentId: string, ref: string): string {
  const rel = tree.fileRel(ref);
  const entry = tree.read(rel);
  if (!entry) return gone();
  const item = itemOfEntry(entry);
  const zone = profileZone(services);
  const head = `${item.title} (note ${rel}; saved ${dayName(item.recordedAt, zone, services.clock.now())}${item.tags.length ? `; tags: ${item.tags.join(', ')}` : ''})`;
  const range = RANGE_NOTE.exec(rel);
  const lines = range ? `\n\nThe chat lines then:\n${chatLines(services, agentId, range[1], Number(range[2]), Number(range[3]))}` : '';
  return `${head}\n${item.description ? `${item.description}\n` : ''}\n${item.body}${lines}`;
}

/** Opens one hit of the search (or a skill by its bare name) for `agentId`. */
export function openKnowledge(services: RuntimeServices, tree: MemoryTree, agentId: string, id: string, page?: number): Opened {
  const [prefix, ...rest] = id.split(':');
  const value = rest.join(':');
  if (prefix === 'secret') {
    const entry = catalogEntries(services).find((item) => item.id === value) ?? gone();
    return paged(`${services.secrets.redact(catalogLine(entry, entry.handles, 4000))}\n\n${SECRET_WHERE}`, page);
  }
  if (prefix === 'chat') {
    const seq = Number(rest.at(-1));
    return paged(chatLines(services, agentId, rest.slice(0, -1).join(':'), seq - AROUND, seq + AROUND) || gone(), page);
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
  if (prefix === 'note' || /\.md$/i.test(id)) return paged(noteText(services, tree, agentId, prefix === 'note' ? value : id), page);
  const name = prefix === 'skill' ? value : id;
  const skill = services.skills.get(name, agentId) ?? gone();
  const opened = paged(skill.body, page);
  return { ...opened, text: `${opened.page === 1 ? `Skill ${name}, loaded – how I work where it fits my task (folder: ${skill.info.path})\n\n` : ''}${opened.text}` };
}
