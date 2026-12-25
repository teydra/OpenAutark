// Who wrote it, above a plugin's line (MessageItem.tsx) and above a task a plugin started (TaskStart.tsx): its icon, its title
// and the quiet mark "Plugin", or "Plugin on another PC" for one that runs on another person's. Icon and title open Settings › Plugins.
// Owns: these three. Never: which title and icon it has (lib/plugin-author.ts).

import { openPlugins } from '../lib/member-page.ts';
import type { PluginBy } from '../lib/plugin-author.ts';
import { AgentAvatar } from '../lib/ui.tsx';

export function PluginByline(props: { authorId: string; plugin: PluginBy }) {
  return (
    <>
      <AgentAvatar agentId={props.authorId} size={26} onClick={openPlugins} />
      <button type="button" class="author-name" onClick={openPlugins}>{props.plugin.title}</button>
      <span class="author-tag" title="Written by a program, not by a person or an agent">{props.plugin.elsewhere ? 'Plugin on another PC' : 'Plugin'}</span>
    </>
  );
}
