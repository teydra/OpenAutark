// Display helpers for chats: the one text shortening (cut, excerpt), derived titles, list previews, @mention parsing,
// and (B-050 K2) the title each viewer sees (displayTitle: a two-member room is named after the other member).
// Owns: pure string rules shared by runtime (stored previews/titles) and UI (rendering).
// Never: imports outside src/shared; never invents names (falls back to member names only).

import type { ConversationSettings } from '../model/chat.ts';
import { isHumanActor } from '../model/people.ts';
import { linkWords } from './clean.ts';
import { foldText, matchAt } from './normalize.ts';
import { specFor, type UiBlock } from '../blocks/catalog.ts';
import { parseAppInfo, parseUiFence } from '../blocks/parse.ts';

/** Caller and app text are external data. An agent sees them only via the live call tool, never as a chat name. */
export function isPrivatePhoneCall(settings?: ConversationSettings): boolean {
  return settings?.meeting === 'restricted' && !!settings.source;
}

/** Only linked-device calls limit the turn's tools. A forwarded line keeps its history private too. */
export function isLinkedDeviceCall(settings?: ConversationSettings): boolean {
  return isPrivatePhoneCall(settings) && settings?.source?.kind !== 'forwarded';
}

/** The name a private call has wherever others could read it. */
export const PRIVATE_CALL_TITLE = 'Private phone call';

/** Cuts to `max` characters, ending in "…" (no space before it) when the text was longer. */
export function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…` : text;
}

/** Collapses whitespace and cuts to `max` characters (with an ellipsis when cut); a search preview starts shortly before `query`'s word. */
export function excerpt(text: string, max = 80, query = ''): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = query ? matchAt(flat, query) : -1;
  if (at <= 40) return cut(flat, max); // two preview lines still show the word
  const space = flat.indexOf(' ', at - 40);
  return cut(`…${flat.slice(space >= 0 && space < at ? space + 1 : at - 40)}`, max);
}

const word = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim() : undefined);

/** What an ask asks, in its own words: its title or question, else the line its type is read by. */
function askWords(block: UiBlock): string {
  const first = (list: unknown, key: 'label' | 'text'): string | undefined => {
    const item = Array.isArray(list) ? (list[0] as unknown) : undefined;
    return word(item) ?? word((item as Record<string, unknown> | undefined)?.[key]);
  };
  const own = word(block.title) ?? word(block.question) ?? word(block.instructions) ?? word(block.label) ?? word(block.action)
    ?? word(block.script) ?? first(block.fields, 'label') ?? first(block.items, 'text') ?? first(block.bullets, 'text');
  if (own) return own;
  return block.type === 'record' ? 'Recording' : block.type === 'review' ? 'Please take a look' : 'A question';
}

/**
 * A ```ui fence in one line. An ask reads as what it asks, never as its type: a person read "[choice]" as the chat's last
 * message (18.11.2026 a quick question; 10.12.2026 a first setup, where the question was longer than the old pattern took).
 * Any other block stays a bracketed label: its title, else its type.
 */
function uiLine(inner: string): string {
  const result = parseUiFence(inner)[0];
  if (result?.ok) {
    const { block } = result;
    return specFor(block.type)?.kind === 'ask' ? askWords(block) : `[${word(block.title) ?? block.type}]`;
  }
  // Broken or half-written JSON: read the words straight from the source.
  const found = /"(?:title|question|prompt|instructions)"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(inner)?.[1]?.replace(/\\(["\\])/g, '$1').replace(/\\n/g, ' ');
  const type = result?.type ?? /"type"\s*:\s*"([a-z_]{1,20})"/.exec(inner)?.[1];
  if (result?.ask || (type && specFor(type)?.kind === 'ask')) return word(found) ?? 'A question';
  return `[${word(found) ?? type ?? 'ui'}]`;
}

/**
 * Drops emphasis, strike-through and code markers of one line, nothing else: "5 * 3", "my_file_name", "~$5" and a backslash
 * escape ("\*", read later by the UI's plainPreview) stay as written.
 */
function unmark(line: string): string {
  return line.split(/(\\[!-/:-@[-`{-~])/)
    .map((part, index) => index % 2 ? part : part
      .replace(/(\*\*|__|~~)(?=\S)(.*?\S)\1/g, '$2')
      .replace(/(^|[^\p{L}\p{N}])[*_](?=\S)(.*?\S)[*_](?![\p{L}\p{N}])/gu, '$1$2')
      .replace(/\*{2,}|`+/g, ''))
    .join('');
}

/** A line's words as they show: an image goes, a link is its label (before the line is chosen and cut – a long address must not eat the words after it). */
function visibleWords(line: string): string {
  return line.replace(/(?<!\\)!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/(?<!\\)\[[^\]\n]*\]\([^)\n]*\)/g, (link) => linkWords(link));
}

/**
 * Plain one-line preview of a message body: an ask block reads as its question, other fenced blocks become a short label
 * (their title or type), markdown markers are dropped, the first non-empty line is used.
 */
export function previewText(body: string, attachments: Array<{ name: string }> = [], max = 120): string {
  const withoutFences = body.replace(/```(\w*)([^\n]*)\n([\s\S]*?)(```|$)/g, (_all, lang: string, info: string, inner: string) => {
    if (lang === 'ui') return `\n${uiLine(inner)}\n`;
    if (lang === 'mermaid') return '\n[diagram]\n';
    if (lang === 'app') {
      const app = parseAppInfo(info); // an app the person has to use (todo) is an ask: its title, not a label
      return app.todo ? `\n${app.title ?? 'A question'}\n` : `\n[${app.title ?? 'app'}]\n`;
    }
    return `\n${inner.split('\n')[0] ?? ''}\n`;
  });
  const line = withoutFences
    .split(/\r?\n/)
    .map(part => unmark(visibleWords(part.replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|>\s?|\d+\.\s+)/, ''))).trim())
    .find(Boolean);
  if (line) return excerpt(line, max);
  return excerpt(attachments.map(file => file.name).join(', '), max);
}

/** Title for an unnamed chat derived from its first human message. */
export function deriveTitle(body: string, max = 60): string {
  return previewText(body, [], max);
}

/**
 * Name shown for a chat: an explicit title wins; otherwise the agent members' names
 * (1:1 → that agent's name). Returns '' when nothing is known (the UI shows its own label).
 */
export function chatName(title: string, titleNamed: boolean, agentNames: string[]): string {
  if (titleNamed && title.trim()) return title.trim();
  if (title.trim()) return title.trim();
  return agentNames.filter(Boolean).join(', ');
}

/** B-050 K2: the other member of a two-member room seen by `viewerId` (one of the two); else undefined. */
export function counterpartId(active: ReadonlyArray<{ memberId: string }>, viewerId: string): string | undefined {
  if (active.length !== 2 || !active.some((member) => member.memberId === viewerId)) return undefined;
  return active.find((member) => member.memberId !== viewerId)?.memberId;
}

/** True when `title` only lists names of `names` ("Tom", "Ada, Tom" – the auto title of older chats, a seed named after its agent): it names no topic. */
export function onlyNames(title: string, names: readonly string[]): boolean {
  const parts = title.split(',').map((part) => part.trim());
  return Boolean(title.trim()) && parts.every((part) => part && names.includes(part));
}

/**
 * B-050 K2: the chat's title as `viewerId` sees it (`active`: its active members; `nameOf`: a
 * member's display name, undefined when unknown). The default 1:1 (settings.direct) is named by its
 * members only, and so is a two-member room whose title only lists their names (onlyNames – else an
 * agent would read its own name as the topic); the stored title is then the fallback when no name is known.
 * - Two members, the viewer one of them: the other's name, with " · title" when a title exists.
 * - Two members, the viewer not one of them: the title, else both names ("Mara & Tom").
 * - Any other room (also a default 1:1 others joined, K1): the title, else the names of the members
 *   other than the viewer.
 * Returns '' when nothing is known (the UI shows its own label).
 */
export function displayTitle(
  chat: { title: string; titleNamed: boolean; settings?: ConversationSettings },
  active: ReadonlyArray<{ memberId: string }>,
  viewerId: string,
  nameOf: (id: string) => string | undefined,
): string {
  const stored = chat.title.trim();
  if (isPrivatePhoneCall(chat.settings)) return isHumanActor(viewerId) ? stored : PRIVATE_CALL_TITLE;
  const names = (ids: string[]) => ids.map((id) => nameOf(id)?.trim()).filter((name): name is string => Boolean(name));
  const ids = active.map((member) => member.memberId);
  const title = chat.settings?.direct || (ids.length === 2 && onlyNames(stored, names(ids))) ? '' : stored;
  if (active.length === 2) {
    const other = counterpartId(active, viewerId);
    if (other === undefined) return title || names(ids).join(' & ') || stored;
    const name = nameOf(other)?.trim() || '';
    if (!title) return name || stored;
    return name ? `${name} · ${title}` : title;
  }
  return title || names(ids.filter((id) => id !== viewerId)).join(', ') || stored;
}

/**
 * Finds `@Name` mentions in a body against candidate members (names may contain spaces).
 * Longest names are tried first so "@Anna Lena" beats "@Anna". Matching is folded
 * (case/diacritics-insensitive) and requires a word boundary after the name. An '@' counts
 * only at the start or after a character that cannot be part of an e-mail address's local
 * part, so "info@karl-weber.de" names nobody.
 */
export function findMentions(body: string, candidates: Array<{ id: string; name: string }>): string[] {
  if (!body.includes('@')) return [];
  const folded = foldText(body);
  const sorted = candidates.filter(c => c.name.trim()).map(c => ({ id: c.id, name: foldText(c.name.trim()) })).sort((a, b) => b.name.length - a.name.length);
  const found = new Set<string>();
  let index = folded.indexOf('@');
  while (index >= 0) {
    if (index > 0 && /[\p{L}\p{N}._%+-]/u.test(folded.charAt(index - 1))) { index = folded.indexOf('@', index + 1); continue; }
    const rest = folded.slice(index + 1);
    for (const candidate of sorted) {
      if (rest.startsWith(candidate.name) && !/^[\p{L}\p{N}_]/u.test(rest.slice(candidate.name.length))) {
        found.add(candidate.id);
        break;
      }
    }
    index = folded.indexOf('@', index + 1);
  }
  return [...found];
}
