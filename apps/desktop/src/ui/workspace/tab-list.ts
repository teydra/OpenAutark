// The tabs a surface shows now – the tabs of its space (pages.ts tabsOf) – as the strip and the tab list draw them, and
// what an app tab is called there.
// Owns: that list and that naming. Never: which tabs exist (pages.ts) or how they look (TabStrip.tsx, TabsMenu.tsx).

import { agentName, conversationMap } from '../lib/store.ts';
import { APP_KIND_LABEL, tabInfos, type AppEntry, type TabInfo } from './browser-model.ts';
import { browserPages, tabsOf } from './pages.ts';

/** The chat's title for Notes and Video, the file's name for Media, a file or a folder, the agent's name for its browser. */
function appTitle(entry: AppEntry): string {
  if (entry.kind === 'tasks') return APP_KIND_LABEL[entry.kind];
  if (entry.kind === 'agent') return `${agentName(entry.agentId)}'s browser`;
  if (entry.kind === 'notes' || entry.kind === 'video') return conversationMap.value.get(entry.conversationId)?.title || 'Chat';
  if (entry.kind === 'media') return entry.name || entry.path?.split(/[\\/]/).pop() || (entry.fileId ? 'File' : APP_KIND_LABEL.media);
  if (entry.kind === 'file' || entry.kind === 'folder') return entry.path.split(/[\\/]/).filter(Boolean).pop() ?? entry.path;
  if (entry.kind === 'page') return entry.name;
  return 'This PC';
}

/** Read in a render, it follows the space's tabs and main's pages. */
export const tabInfosOf = (space: string): TabInfo[] => tabInfos(tabsOf(space), browserPages.value, appTitle);
