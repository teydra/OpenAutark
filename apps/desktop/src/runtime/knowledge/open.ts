// Opening what the one search found, by its id, page by page: a note (a chat range's note brings its original lines, a range of
// an agent's runtime its turns), a skill (2.1.89: with its pages' names; a page or file by `<skill>/<page>`, an old merged name as
// what it became), a home-project text, a secret's catalog line, the chat lines around a hit or a saved run, one's own or a
// teammate's (run-text.ts). A skill of the home project or of a folder is opened by the tool itself (tools/builtin/find.ts).
// Owns: the ids and the paging. Never: returns a secret value, another chat than the agent's own, a run acl.ts keeps from it, or
// more than one page.

import { readFileSync, statSync } from 'node:fs';
import type { RuntimeServices } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { parseFrontMatter } from '../skills/frontmatter.ts';
import { withoutWindow } from '../skills/skill-file.ts';
import { externalMarker } from '../../shared/text/external.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import type { Row } from '../db/database.ts';
import { SECRET_WHERE, catalogEntries, catalogLine } from '../secrets/metadata.ts';
import { goneLine } from '../context/gone-lines.ts';
import { pluginQuote } from '../../shared/text/plugin-label.ts';
import { dayName, fullDateTime, profileZone } from '../context/time.ts';
import { OWN_COMPANY_RUN } from '../store/runs.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import '../contracts/agent-core.ts';
import { holdsAt, itemOfEntry, type MemoryTree } from './memory-tree.ts';
import { RANGE_NOTE, RUNTIME_NOTE, turnDigest, turnsBetween } from './tagger.ts';
import { noteShut, runReach } from './acl.ts';
import { rowAuthor } from './row-author.ts';
import { RUN_COLUMNS, runStepText, runText, type SavedRunRow } from './run-text.ts';

export const PAGE_CHARS = 6000;
/** The largest file of a skill's folder that opens (a page or a file by its path). */
const FILE_BYTES = 2 * 1024 * 1024;
const GONE = 'This does not exist (any more). Search again with knowledge.find.';
/** Chat lines shown before and after a found one. */
const AROUND = 8;

export interface Opened { text: string; page: number; pages: number }

const gone = (why = GONE): never => { throw new WorkforceError('not_found', why); };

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

/** A plugin's line longer than this goes on in a new line of its quote: a page (pagesOf) then ends between two of them and never
 *  begins in the middle of one, where the "> " would be missing. */
const QUOTED_CHARS = 1400;
const LONG = new RegExp(`[^\\n]{${QUOTED_CHARS}}(?=[^\\n])`, 'gu');

/** The chat lines `from`..`to` as "#12 Name: text" – every line the search indexes, with its files' names, a plugin's as a quote
 *  under its name; the chat must be one the agent is in. */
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
      const files = m.attachments.length ? `[files: ${m.attachments.map((file) => file.name).join(', ')}]` : '';
      const head = `#${m.seq} ${rowAuthor({ name: row.name as string | null, author_kind: m.authorKind, author_id: m.authorId }, 'Person')}:`;
      if (isPluginAuthor(m.authorId)) return { seq: m.seq, line: `${head}\n${pluginQuote(`${m.body}\n${files}`.replace(LONG, '$&\n'))}` };
      return { seq: m.seq, line: `${head} ${m.body}${files && ` ${files}`}` };
    });
}

/** One page of a note. Search hides a note outside its validity; opened by its id it stays readable and every page says so. */
function openNote(services: RuntimeServices, tree: MemoryTree, agentId: string, ref: string, page?: number): Opened {
  const rel = tree.fileRel(ref);
  const entry = tree.read(rel);
  if (!entry || noteShut(services.db, agentId, rel)) return gone();
  const item = itemOfEntry(entry);
  const zone = profileZone(services);
  const now = services.clock.now();
  const head = `${item.title} (note ${rel}; saved ${dayName(item.recordedAt, zone, now)}${item.tags.length ? `; tags: ${item.tags.join(', ')}` : ''})`;
  const range = RANGE_NOTE.exec(rel);
  const runtime = RUNTIME_NOTE.exec(rel);
  // A tagged range of an agent's runtime brings its turns, a teammate's those the reader may open.
  const whose = runReach(services.db, agentId);
  const turns = runtime ? turnsBetween(services.db, runtime[1], Number(runtime[2]), Number(runtime[3])).filter((turn) => whose(turn) !== undefined)
    .map((turn) => `${services.secrets.redact(turnDigest(services.db, turn, zone, runtime![1] !== agentId))}\n  (knowledge.open turn:${turn.id} shows it whole)`).join('\n') : '';
  const lines = range ? `\n\nThe chat lines then:\n${chatLines(services, agentId, range[1], Number(range[2]), Number(range[3])) || goneLine(services, agentId, Number(range[3]), range[1]) || ''}`
    : turns ? `\n\n${runtime![1] === agentId ? 'My' : 'Its'} turns then:\n${turns}` : '';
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
    const chat = rest.slice(0, -1).join(':');
    const rows = chatRows(services, agentId, chat, seq - AROUND, seq + AROUND);
    const at = rows.findIndex((row) => row.seq === seq);
    if (at < 0) return gone(goneLine(services, agentId, seq, chat));
    const lines = rows.map((row) => row.line).join('\n');
    // Without a page: the one the found line starts on – by its row's place, not by a "#n " printed inside another line.
    const start = rows.slice(0, at).reduce((sum, row) => sum + row.line.length + 1, 0);
    let end = 0;
    return paged(lines, page ?? 1 + pagesOf(lines).findIndex((part) => (end += part.length) > start));
  }
  if (prefix === 'turn') {
    const [runId, step] = rest;
    const run = services.db.get<SavedRunRow>(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ? AND ${OWN_COMPANY_RUN}`, [runId]) ?? gone();
    const whose = runReach(services.db, agentId)(run) ?? gone();
    return paged((step === undefined ? runText(services, run, whose) : runStepText(services, run, whose, Number(step))) ?? gone(), page);
  }
  if (prefix === 'doc') {
    const home = services.agentCore?.homes?.usable(agentId);
    const file = home ? services.agentCore!.homes!.instructionsIn(home).find((item) => item.route === value) : undefined;
    return file ? paged(`${externalMarker({ kind: 'project', folder: 'my home project' })}\n\n${file.text}`, page) : gone();
  }
  if (prefix === 'note') return openNote(services, tree, agentId, value, page);
  if (prefix !== 'skill' && /\.md$/i.test(id)) {
    try {
      return openNote(services, tree, agentId, id, page);
    } catch (error) {
      if (!(error instanceof WorkforceError) || error.code !== 'not_found' || !id.includes('/')) throw error; // 2.1.89: else maybe a skill's page, autark/settings.md
    }
  }
  return openSkill(services, agentId, prefix === 'skill' ? value : id, page);
}

const readable = (body: string): string => withoutWindow(body).trim();

/**
 * 2.1.89: a skill by its name, one of its pages by `<skill>/<page>` (`<skill>/<file>` for any other file of its folders). An old
 * name a merged skill took in opens what it became and says so. A skill's own text ends with its pages' names and
 * descriptions – their text loads only when one is opened.
 */
function openSkill(services: RuntimeServices, agentId: string, ref: string, page?: number): Opened {
  const slash = ref.indexOf('/');
  const asked = (slash < 0 ? ref : ref.slice(0, slash)).trim();
  const inner = slash < 0 ? '' : ref.slice(slash + 1).trim();
  const skills = services.skills;
  const resolved = skills.resolve?.(asked, agentId) ?? { name: asked };
  const name = resolved.name;
  const skill = skills.get(name, agentId) ?? gone();
  const pages = skills.pages?.(name, agentId) ?? [];
  const target = inner || resolved.page || '';
  const moved = name === asked ? '' : resolved.page && !inner ? `(${asked} is now the page ${name}/${resolved.page})\n` : `(${asked} is now part of the skill ${name})\n`;
  if (target) {
    const pageName = target.replace(/\.md$/i, '').toLowerCase();
    const found = target.includes('/') ? undefined : pages.find((one) => one.name === pageName);
    const file = found?.file ?? skills.file?.(name, target, agentId);
    if (file) {
      const size = statSync(file).size;
      if (size > FILE_BYTES) throw new WorkforceError('bad_request', `${target} has ${Math.round(size / 1024)} KB; files up to ${FILE_BYTES / 1024 / 1024} MB open here.`);
      const raw = readFileSync(file, 'utf8');
      if (raw.includes('\u0000')) throw new WorkforceError('bad_request', `${target} is not a text file.`);
      const shown = found || /\.md$/i.test(file) ? readable(parseFrontMatter(raw).body) : raw;
      const opened = paged(shown, page);
      const revision = found?.lessonRevision ? `\nLesson revision: ${found.lessonRevision} (lesson.revises when improving it).` : '';
      const head = found ? `Skill ${name}, page ${found.name}, loaded for this work (file: ${file})${revision}` : `Skill ${name}, file ${target} (file: ${file})`;
      return { ...opened, text: `${opened.page === 1 ? `${moved}${head}\n\n` : ''}${opened.text}` };
    }
    if (inner) {
      const names = pages.map((one) => one.name).join(', ');
      throw new WorkforceError('not_found', `The skill ${name} has no page or file ${inner}.${names ? ` Its pages: ${names}.` : ''}`);
    }
  }
  // A correction buried after a long skill would go unseen. Put the first few scope lines up front; the
  // method itself still loads only on demand. Leave the rest in the ordinary page list.
  const first = pages.filter(one => one.lessonRevision).slice(0, 3);
  const scope = first.length
    ? `Saved methods – I open the ones that fit and check the result again:\n${first.map(one => `- knowledge.open ${name}/${one.name} – ${one.description.slice(0, 400)}`).join('\n')}\n\n`
    : '';
  const rest = pages.filter(one => !first.includes(one));
  const list = rest.length
    ? `\n\nPages of ${name} (each opens with knowledge.open ${name}/<page>):\n${rest.map((one) => `- ${one.name}${one.description ? ` – ${one.description}` : ''}`).join('\n')}`
    : '';
  const opened = paged(`${scope}${readable(skill.body)}${list}`, page);
  return { ...opened, text: `${opened.page === 1 ? `${moved}Skill ${name}, loaded – how I work where it fits my task (folder: ${skill.info.path})\n\n` : ''}${opened.text}` };
}
