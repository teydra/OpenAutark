// Words for the AI texts' levels and sources (Settings › AI and an agent's system prompt view): where the text that
// stands comes from, as one plain line. Owns: these lines. Never: reads or writes a text.

import type { TextBlock, TextLevel } from '../../shared/api/methods-texts.ts';

/** Where the standard comes from: the app's own text or a newer one fetched from GitHub. */
export function standardSource(block: Pick<TextBlock, 'from' | 'v'>): string {
  const version = block.v !== undefined ? `, version ${block.v}` : '';
  return block.from === 'feed' ? `From Autark's updates on GitHub${version}` : `Autark standard${version}`;
}

/** The line under a company text: which copy stands (a text whose standard is empty, like company-how, has none yet). */
export function companyLine(block: Pick<TextBlock, 'level' | 'from' | 'v' | 'standard'>): string {
  if (block.level === 'standard' && !block.standard) return 'None yet – every agent reads the Autark standard alone';
  return block.level === 'standard' ? standardSource(block) : "Your company's own version";
}

/** The small badge of a text in an agent's view. */
export function levelBadge(level: TextLevel, agentName: string): string {
  return level === 'standard' ? 'Autark standard' : level === 'company' ? 'Company' : `Only ${agentName}`;
}

/** Where a text the agent cannot copy is changed: Settings › Security for an agreement, else Settings › AI. */
export function settingsPageOf(id: string): 'security' | 'ai' {
  return id.startsWith('security/') ? 'security' : 'ai';
}
