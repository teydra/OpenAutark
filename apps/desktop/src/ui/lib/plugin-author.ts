// Which plugin wrote a line or made a task, as the window shows it. The author id ('ext:plugin:<id>:<title>', shared/model/
// external-contacts.ts) keeps the title the plugin had when it wrote; while the plugin is here its title and icon of now
// show, and once it is removed, or on a device that does not have it, the kept title and the neutral plugin icon.
// A plugin of another person's PC shows so too, whatever plugins are here, and names that person; while this window does not
// know them it says that it runs on another PC.
// Wherever a name stands as plain text the plugin's reads "<title> (plugin)", "<title> (Robin's plugin)" or "<title> (plugin on
// another PC)"; where its icon is drawn the bare title stands with the mark beside it (chat/PluginByline.tsx) – so a plugin
// titled like a person or an agent is never taken for one.
// Every place that names an author gets it from here: agentName (store.ts), memberName and personLabel (chat-naming.ts),
// AgentAvatar (avatar.tsx).
// Owns: that reading. Never: loads the list (boot/plugin-authors.ts fills `pluginsHere`), opens a page, or imports the store –
// the store reads this file.

import { signal } from '@preact/signals';
import type { PluginInfo } from '../../shared/api/methods-plugins.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { externalName, isPluginAuthor, pluginAuthor, pluginOf, pluginOwner } from '../../shared/model/external-contacts.ts';
import { OWNER_ALIAS } from '../../shared/model/people.ts';
import { personName } from './people.ts';

/** The plugins that exist now; empty until the list is here and on a device that may not read it. */
export const pluginsHere = signal<readonly Pick<PluginInfo, 'id' | 'title' | 'icon'>[]>([]);

export interface PluginBy {
  title: string;
  /** As PluginIcon draws it; undefined: the neutral one. */
  icon?: string;
  /** What stands beside the title: "Plugin", and for one of another person's PC "Robin's plugin" or "Plugin on another PC". */
  mark: string;
}

/** The mark of an author id that is a plugin's, begun with `word`; a person this window does not know has no name to give. */
function markOf(authorId: string, word: 'Plugin' | 'plugin'): string {
  const owner = pluginOwner(authorId);
  if (owner === undefined) return word;
  // An owner 'human' stands only where the reader is somebody else (a member's PC): there 'human' is the reader, and the CEO is 'owner'.
  const name = personName(owner === HUMAN_ID ? OWNER_ALIAS : owner);
  return name ? `${name}'s plugin` : `${word} on another PC`;
}

/** The plugin behind an author id, also one whose id cannot be read; undefined for a person, an agent, the app and an outside contact. */
export function pluginBy(authorId: string | undefined): PluginBy | undefined {
  if (!authorId || !isPluginAuthor(authorId)) return undefined;
  const id = pluginOf(authorId);
  const now = id === undefined ? undefined : pluginsHere.value.find((plugin) => plugin.id === id);
  // The title of now goes the way the runtime writes it into an id: one plain line, so its signs cannot pose as another author.
  return { title: externalName(now?.title ? pluginAuthor(now.id, now.title) : authorId) ?? 'Plugin', icon: now?.icon, mark: markOf(authorId, 'Plugin') };
}

/** Its name where only text stands: the title with the mark in brackets; undefined for any other author. */
export function pluginLabel(authorId: string | undefined): string | undefined {
  const plugin = pluginBy(authorId);
  return plugin && `${plugin.title} (${markOf(authorId!, 'plugin')})`;
}
