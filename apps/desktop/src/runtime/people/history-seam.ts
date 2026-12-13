// The one seam for "what a person who joins a chat later reads of its past" (Rebuild B step 1, binding item 2, 12.12.2026).
//
// The person-facing rule is gone: no chat has a "People added later see" setting any more – no selector, no chats.update
// key – and a group never promises privacy. What stays until Rebuild A is only the PC-side guard that already protected a
// person's device: a person (not the owner, not a CEO) who joins reads from their join, unless the chat is marked
// settings.history 'full' (set by the runtime only – a task's room, tasks/thread.ts – or left over from before; nothing
// writes it from a screen or an RPC now). That guard is access control on the data a PC hands out, so it is NOT weakened
// before A's key-backed scope exists: the same answers as before, from this file only.
//
// EXACT CUTOVER (A, "scope = key"; the day A's company key opens a company chat for every member): set
// HISTORY_RULE_ENDS_WITH_KEY_SCOPE to true – nothing else. Then every reader below answers "the whole past" and the key
// is the only thing that decides who reads a line:
//   * visibleFrom / chatAccess / mayReadMessage (people/access.ts) read it through readsWholePast;
//   * mayReadFile (people/access.ts) reads it through readsWholePastJson;
//   * companySince's SQL (COMPANY_SINCE in people/access.ts) reads it through READS_WHOLE_PAST_SQL;
//   * the sync filter for messages (devices/sync/tables.ts) calls mayReadMessage, so it follows.
// Nothing else in the code names the rule: no second scope, no role filter, no copy. After the cutover this file, the
// stored 'history' mark and settings.history in shared/model/people.ts go in one removal.
//
// Owns: the answer to "does this chat show its whole past to a later joiner". Never: a screen, a setting, a write.

import type { ConversationSettings } from '../../shared/model/chat.ts';

/** false until A's key-backed scope lands (see the cutover above); then true. */
export const HISTORY_RULE_ENDS_WITH_KEY_SCOPE = false;

/** The chat shows its whole past to whoever may read it (before A: marked 'full'; after A: always). */
export function readsWholePast(settings: Pick<ConversationSettings, 'history'>): boolean {
  return HISTORY_RULE_ENDS_WITH_KEY_SCOPE || settings.history === 'full';
}

/** readsWholePast for a settings column as stored (JSON text); an unreadable one is the default (from the join). */
export function readsWholePastJson(settingsJson: unknown): boolean {
  if (HISTORY_RULE_ENDS_WITH_KEY_SCOPE) return true;
  try { return (JSON.parse(String(settingsJson)) as ConversationSettings).history === 'full'; } catch { return false; }
}

/** SQL condition on a conversations row with alias c: the same answer as readsWholePast. */
export const READS_WHOLE_PAST_SQL = HISTORY_RULE_ENDS_WITH_KEY_SCOPE ? '1 = 1' : `json_extract(c.settings, '$.history') = 'full'`;
