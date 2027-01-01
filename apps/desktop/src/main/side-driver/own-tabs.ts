// 26.12.2026: which tabs of the person's browser are an agent's to close (driver.ts): one it opened itself, that the person
// did not take over (workspace-browser.ts marks that in side-tabs.json, so it holds over a restart) and no other agent
// works in (known while the app runs). Another tab closes in Trust AI mode, else only when the person asked for it.
// Owns: who worked where. Never: imports electron, opens or closes a tab.

import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { SideBrowserCall } from '../../shared/model/side-browser.ts';
import type { SideTabsLike } from './surface.ts';

type Page = ReturnType<SideTabsLike['sideTabs']>['pages'][number];

/** An open names the agent's other tabs once this many are still open in that space. */
const LEFTOVERS_FROM = 2;

export class OwnTabs {
  /** The agents that worked in each tab (opened a page, acted, ran a script): a second one there makes it shared. */
  private readonly workers = new Map<string, Map<string, string>>();

  /** Notes that `agent` worked in `tab`; true when another agent does too. */
  worked(tab: string, agent: SideBrowserCall['agent']): boolean {
    const by = this.workers.get(tab) ?? new Map<string, string>();
    this.workers.set(tab, by.set(agent.id, agent.name));
    return by.size > 1;
  }

  closed(tab: string): void { this.workers.delete(tab); }

  /** Why \`page\` is not \`agentId\`'s to close; nothing when it is. */
  refusal(page: Page, agentId: string): string | undefined {
    if (!page.opener || page.opener.agentId === HUMAN_ID) return 'You did not open this tab: it is the person\'s.';
    if (page.opener.agentId !== agentId) return `You did not open this tab: ${page.opener.agentName || 'another agent'} did.`;
    if (page.used) return 'The person has used this tab since you opened it: it is theirs now.';
    for (const [id, name] of this.workers.get(page.id) ?? []) if (id !== agentId) return `${name} works in this tab too.`;
    return undefined;
  }

  /** The agent's other own tabs in \`space\`, when there are enough to say so. */
  leftovers(pages: Page[], space: string, current: string, agentId: string): string[] | undefined {
    const ids = pages.filter((page) => (page.space ?? GLOBAL_SPACE) === space && page.id !== current && !this.refusal(page, agentId)).map((page) => page.id);
    return ids.length >= LEFTOVERS_FROM ? ids : undefined;
  }
}
