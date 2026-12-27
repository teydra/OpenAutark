// Keeps the names and icons of plugins current for everything they write: the list of plugins/plugins.ts is held for as long as
// the page lives and handed to lib/plugin-author.ts. The bar holds the same list, but on the phone only while its tabs show,
// so not inside an open chat.
// Owns: that hand-over. Never: how an author is named (lib/plugin-author.ts).

import { effect, untracked } from '@preact/signals';
import { pluginsHere } from '../lib/plugin-author.ts';
import { can } from '../lib/session.ts';
import { plugins, pluginsLoad } from '../plugins/plugins.ts';

/** From startup on (main.tsx). A device that may not read the list shows the title each line keeps. */
export function followPluginAuthors(): void {
  effect(() => { pluginsHere.value = plugins.value ?? []; });
  effect(() => (can('plugins.list') ? untracked(() => pluginsLoad.hold()) : undefined));
}
