// Who wrote a chat line, for the texts knowledge keeps or shows of old lines (tagger.ts, run-text.ts, open.ts,
// people-facts.ts).
// Owns: that name from a joined row (messages with agents.name), and the row's words for a text of one line per row. Never:
// reads the database.

import { wordsOf } from '../../shared/text/plugin-label.ts';
import { externalMemberLabel, isPluginAuthor } from '../../shared/model/external-contacts.ts';

export interface AuthorRow { name: string | null; author_kind: string; author_id?: string }

/** The agent's name, `person` for a person, "Build Watch (plugin)" for a plugin, else the kind of author. */
export function rowAuthor(row: AuthorRow, person: string): string {
  if (row.name !== null && row.name !== undefined) return row.name;
  if (row.author_kind === 'human') return person;
  return isPluginAuthor(row.author_id) ? externalMemberLabel(row.author_id!)! : row.author_kind;
}

/** A row's words before they are cut to one line: a plugin's hold no other kind of line break and no sign nobody sees. */
export const rowWords = (row: AuthorRow & { body: string }): string => wordsOf(row.author_id ?? '', row.body);
