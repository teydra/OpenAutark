// The chat side panel's Context (CEO 15.12.2026 "Seitenbereich öffnen"): what an agent of this chat was last sent, beside
// its messages on the desktop, as the bottom sheet on the phone. A 1:1 shows its agent; a group picks one of its agents.
// Owns: which agent the panel shows. Never: draws the context itself (team/ContextView.tsx).

import { useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { knownAgentMap } from '../lib/store.ts';
import { EmptyState } from '../lib/ui.tsx';
import { ContextView } from '../team/ContextView.tsx';

/** The chat's active agents, its 1:1 partner first. */
export const contextAgents = (chat: Pick<ConversationSummary, 'members'>): string[] =>
  chat.members.filter((member) => member.kind === 'agent' && !member.leftAt).map((member) => member.memberId);

export function ChatContext({ chat }: { chat: ConversationSummary }) {
  const agents = contextAgents(chat);
  const [picked, pick] = useState<string>();
  const id = picked && agents.includes(picked) ? picked : agents[0];
  if (!id) return <EmptyState>No agent in this chat.</EmptyState>;
  return (
    <div class="chat-context">
      {agents.length > 1 && (
        <select aria-label="Agent" value={id} onChange={(event) => pick((event.currentTarget as HTMLSelectElement).value)}>
          {agents.map((agent) => <option key={agent} value={agent}>{knownAgentMap.value.get(agent)?.name ?? agent}</option>)}
        </select>
      )}
      <ContextView key={id} agentId={id} />
    </div>
  );
}
