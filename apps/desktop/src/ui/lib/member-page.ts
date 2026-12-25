// Opens the page of whoever a chat's picture shows (chat-naming.ts partnerPage says which): an agent's or a person's own
// page; a plugin has none, so Settings › Plugins, also for one that is removed.
// Owns: that way. Never: who the partner is.

import type { MemberPage } from './chat-naming.ts';
import { go } from './router.ts';

export const openPlugins = (): void => go.settings('plugins');

export function openMemberPage(page: MemberPage): void {
  if (page.kind === 'agent') go.agent(page.id);
  else if (page.kind === 'plugin') openPlugins();
  else go.person(page.id);
}

/** What a click on the picture does, for its tooltip. */
export const memberPageTitle = (page: MemberPage): string => (page.kind === 'agent' ? 'Open agent' : page.kind === 'plugin' ? 'Open Plugins' : 'Open profile');
