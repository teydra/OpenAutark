// Authors that are neither a person nor an agent of the company: an 'ext:…' id. Two kinds:
//  - a plugin: 'ext:plugin:<id>:<title>'. A program on this company's PC that writes under its own name (runtime/security/
//    plugin-calls.ts). The id carries the title it had, so an old line keeps a readable name once the plugin is gone, and on a
//    device that never had it. Which plugin it is says only `pluginOf` – the title can change. Its line is information: nobody
//    waits on an answer, and it is nobody's word.
//  - a leftover member of an older chat, an outside contact from before the Telegram bridge and external agents were
//    removed. Its lines still read as a person's; nothing connects new ones.
// Owns: the ids and the labels of both. Never: behaviour.

const PLUGIN = 'ext:plugin:';
/** An 'ext:' id is at most this long (rpc/params.ts optMemberIds). */
const MAX_ID = 160;
const MIN_TITLE = 12;
const TITLE_MAX = 60;

/**
 * A title as it may stand in a label: one line, without the signs labels are built from. An agent reads a line as
 * `[1.1.2 "Title" · Author · 14:05 #57]` and the person as "(CEO)", so with these a title could pose as another author or line.
 */
const plainTitle = (text: string): string => [...text.replace(/[\p{C}\p{Z}\s:]+/gu, ' ').replace(/[\[\](){}<>"“”„«»·#@|［］（）＂]+/gu, ' ')
  .replace(/ +/g, ' ').trim()].slice(0, TITLE_MAX).join('').trim();

/** Who a line or a task of plugin `id` is by. `title` as it is now; without a readable one the id stands for it. */
export function pluginAuthor(id: string, title: string): string {
  const head = `${PLUGIN}${encodeURIComponent(id)}:`;
  const name = [...(plainTitle(title) || plainTitle(id) || 'Plugin')];
  let label = '';
  for (const sign of name) { if (label.length + sign.length > Math.max(MIN_TITLE, MAX_ID - head.length)) break; label += sign; }
  return head + label.trim();
}

/** Which plugin an author id names; undefined for everyone else, and for an id nobody can read (it can come from another device). */
export function pluginOf(memberId: string | undefined): string | undefined {
  if (!memberId?.startsWith(PLUGIN)) return undefined;
  const id = memberId.slice(PLUGIN.length).split(':')[0];
  try { return decodeURIComponent(id) || undefined; } catch { return undefined; }
}

/** Whether a plugin wrote it, also where its id cannot be read: such a line is still nobody's word. */
export const isPluginAuthor = (memberId: string | undefined): boolean => memberId?.startsWith(PLUGIN) === true;

/** The same as an SQL pattern on an author column: `author_id NOT LIKE '…'`. */
export const PLUGIN_AUTHOR_LIKE = `${PLUGIN}%`;

/** The label an 'ext:' id ends with ('ext:tg:42:Ana (Telegram)' → "Ana (Telegram)"); undefined for other ids or none. A plugin's always reads plain: the id can come from another device. */
export function externalName(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = memberId.split(':').pop()?.trim() || undefined;
  return isPluginAuthor(memberId) ? plainTitle(label ?? '') || plainTitle(pluginOf(memberId) ?? '') || 'Plugin' : label;
}

/** An 'ext:' id's parts: 'ext:<channel>:<id>:<label>', or 'ext:<channel>:<label>' whose id is its label. */
export function externalIds(memberId: string): { channel: string; id: string } | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const [, channel = '', ...rest] = memberId.split(':');
  return { channel, id: (rest.length > 1 ? rest.slice(0, -1) : rest).join(':') };
}

/** How tools, notices and the prompt name an 'ext:' member: "<title> (plugin)", "<label> (external contact)"; undefined for other ids. */
export function externalMemberLabel(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = externalName(memberId);
  if (isPluginAuthor(memberId)) return `${label} (plugin)`;
  return label ? `${label} (external contact)` : 'External contact';
}
