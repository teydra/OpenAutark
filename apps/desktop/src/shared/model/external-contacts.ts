// Authors that are neither a person nor an agent of the company: an 'ext:…' id. Two kinds:
//  - a plugin: 'ext:plugin:<id>:<title>'. A program on a PC of this device's own person that writes under its own name
//    (runtime/security/plugin-calls.ts). The id carries the title it had, so an old line keeps a readable name once the plugin
//    is gone, and on a device that never had it. Which plugin it is says only `pluginOf` – the title can change. Its line is
//    information: nobody waits on an answer, and it is nobody's word.
//    One of another person's PC names that person too: 'ext:plugin:<id>@<person>:<title>'. A plugin is a folder on a PC, so
//    the same id there is another program: `pluginOf` names none for it, and it counts as no plugin of this PC. The sync
//    writes it so on arrival, and plain again on a device of that person (`authorFrom`).
//  - a leftover member of an older chat, an outside contact from before the Telegram bridge and external agents were
//    removed. Its lines still read as a person's; nothing connects new ones.
// Owns: the ids and the labels of both. Never: behaviour.

import { HUMAN_ID } from '../ids.ts';
import { isPersonId } from './people.ts';

const PLUGIN = 'ext:plugin:';
/** An 'ext:' id is at most this long (rpc/params.ts optMemberIds). */
const MAX_ID = 160;
const MIN_TITLE = 12;
const TITLE_MAX = 60;
/** '@' and a person's id at its longest (people.ts): every title leaves room for it, so an id comes home as it left. */
const PERSON_ROOM = 45;
/** A plugin's id is a folder's name, and that has at most so many signs. */
const FOLDER_MAX = 255;

/**
 * A title as it may stand in a label: one line, without the signs labels are built from. An agent reads a line as
 * `[1.1.2 "Title" · Author · 14:05 #57]` and the person as "(CEO)", so with these a title could pose as another author or line.
 */
const plainTitle = (text: string): string => [...text.replace(/[\p{C}\p{Z}\s:]+/gu, ' ').replace(/[\[\](){}<>"“”„«»·#@|［］（）＂]+/gu, ' ')
  .replace(/ +/g, ' ').trim()].slice(0, TITLE_MAX).join('').trim();

/** Who a line or a task of plugin `id` is by. `title` as it is now; without a readable one the id stands for it. */
export const pluginAuthor = (id: string, title: string): string => written(id, title);

/** `person`: whose plugin it is, when it is not one of this device's own person. Its '@' stands in no encoded id. */
function written(id: string, title: string, person?: string): string {
  const key = PLUGIN + encodeURIComponent(id);
  const name = [...(plainTitle(title) || plainTitle(id) || 'Plugin')];
  let label = '';
  for (const sign of name) { if (label.length + sign.length > Math.max(MIN_TITLE, MAX_ID - key.length - 1 - PERSON_ROOM)) break; label += sign; }
  return `${key}${person === undefined ? '' : `@${person}`}:${label.trim()}`;
}

/** What a plugin's author id says: its id ('' when nobody can read it), whose it is when it names someone, and its title. */
function parts(memberId: string): { id: string; person?: string; title: string } {
  const [key = '', ...rest] = memberId.slice(PLUGIN.length).split(':');
  const at = key.indexOf('@');
  let id = '';
  try { id = decodeURIComponent(at < 0 ? key : key.slice(0, at)); } catch { /* nobody can read it */ }
  return { id, ...(at < 0 ? {} : { person: key.slice(at + 1) }), title: rest.at(-1) ?? '' };
}

/** Which plugin of this device's own person an author id names; undefined for everyone else, for a plugin of another person's PC, and for an id nobody can read. */
export function pluginOf(memberId: string | undefined): string | undefined {
  if (!memberId || !isPluginAuthor(memberId)) return undefined;
  const { id, person } = parts(memberId);
  return person === undefined ? id || undefined : undefined;
}

/** Whose plugin it is, when it runs on another person's PC; undefined for a plugin of this device's own person and for everyone else. */
export const pluginOwner = (memberId: string | undefined): string | undefined =>
  (memberId && isPluginAuthor(memberId) ? parts(memberId).person : undefined);

/** What a plugin's lines in one chat are counted by: the plugin, and whose it is when it is another person's, whatever its title says now. Other authors as they are. */
export const pluginKey = (memberId: string): string =>
  pluginOf(memberId) ?? (isPluginAuthor(memberId) ? memberId.split(':', 3).join(':') : memberId);

/**
 * What a plugin's limits over all chats and tasks are counted by: a plugin of this device's own person by itself, all plugins
 * of another person together. Which plugins run on their PC only that PC says, so an id nobody saw yet brings no new count.
 */
export const pluginLimitKey = (memberId: string): string => {
  const owner = pluginOwner(memberId);
  return owner === undefined ? pluginKey(memberId) : `${PLUGIN}@${owner}`;
};

/**
 * An author id that arrived from a device of the person `from`, as it stands here: written anew by this file's own rules,
 * whatever came. A plugin of theirs names them. One they have from somebody else keeps that person, and is plain again when
 * it is `self`, this device's own. Without `self` they are not believed about anyone else: every plugin is theirs.
 */
export function authorFrom(memberId: string, from: string, self?: string): string {
  if (!isPluginAuthor(memberId)) return memberId;
  const { id, person, title } = parts(memberId);
  const whose = self !== undefined && person !== undefined && (person === HUMAN_ID || isPersonId(person)) ? person : from;
  return written(id.length > FOLDER_MAX ? '' : id, title, whose === self ? undefined : whose);
}

/** Whether a plugin wrote it, also where its id cannot be read: such a line is still nobody's word. */
export const isPluginAuthor = (memberId: string | undefined): boolean => memberId?.startsWith(PLUGIN) === true;

/** The same as an SQL pattern on an author column: `author_id NOT LIKE '…'`. */
export const PLUGIN_AUTHOR_LIKE = `${PLUGIN}%`;

/** The label an 'ext:' id ends with ('ext:tg:42:Ana (Telegram)' → "Ana (Telegram)"); undefined for other ids or none. A plugin's always reads plain: the id can come from another device. */
export function externalName(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = memberId.split(':').pop()?.trim() || undefined;
  return isPluginAuthor(memberId) ? plainTitle(label ?? '') || plainTitle(parts(memberId).id) || 'Plugin' : label;
}

/** An 'ext:' id's parts: 'ext:<channel>:<id>:<label>', or 'ext:<channel>:<label>' whose id is its label. */
export function externalIds(memberId: string): { channel: string; id: string } | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const [, channel = '', ...rest] = memberId.split(':');
  return { channel, id: (rest.length > 1 ? rest.slice(0, -1) : rest).join(':') };
}

/** How tools, notices and the prompt name an 'ext:' member: "<title> (plugin)", "<title> (plugin on another PC)", "<label> (external contact)"; undefined for other ids. */
export function externalMemberLabel(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = externalName(memberId);
  if (isPluginAuthor(memberId)) return `${label} ${pluginOwner(memberId) === undefined ? '(plugin)' : '(plugin on another PC)'}`;
  return label ? `${label} (external contact)` : 'External contact';
}
