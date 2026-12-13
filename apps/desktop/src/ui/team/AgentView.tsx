// Team route and its existing management menu; the profile content is shared with the chat.
// Owns: The Team route, management menu and agent lookup. Never: copies an active agent row.

import { useEffect, useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { Header, backCell } from '../lib/header.tsx';
import type { HeaderCell } from '../lib/header.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { allAgents, isMobile, knownAgentMap, upsertById } from '../lib/store.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { back } from '../lib/router.ts';

import { Profile } from './Profile.tsx';
import { AgentBrowser } from './AgentBrowser.tsx';
import { TitleMenu } from './TitleMenu.tsx';
import { agentBrowser, agentMenu } from './menus.ts';
import { ensureSpaces } from './org-state.ts';
import { keptPage } from '../lib/kept-page.ts';
import { phoneFeedbackCells } from '../feedback/cell.tsx';

/** The agent from the store, or (archived / not yet loaded) fetched once. */
export function useAgent(agentId: string): { agent: Agent | undefined; missing: boolean } {
  const fromStore = knownAgentMap.value.get(agentId);
  const [notFound, setNotFound] = useState<string>();
  useEffect(() => {
    if (fromStore) return;
    let alive = true;
    rpc.call('agents.get', { id: agentId })
      .then((agent) => { if (alive) upsertById(allAgents, agent); })
      .catch((error) => { if (alive && error instanceof RpcError && error.code === 'not_found') setNotFound(agentId); });
    return () => { alive = false; };
  }, [agentId, !!fromStore]);
  return { agent: fromStore, missing: !fromStore && notFound === agentId };
}

/** The phone's Back: this page draws the stack's one top row itself (shell/views.ts ownsTopRow). */
function phoneBack(): HeaderCell | undefined {
  return isMobile.value ? backCell(back) : undefined;
}

export function AgentView(props: { agentId: string; focusTexts?: boolean }) {
  const { agent, missing } = useAgent(props.agentId);
  const menu = useContextMenu(() => (agent ? agentMenu(agent) : [])); // a right click on the page opens the agent menu (not over the browser view)
  useEffect(() => { ensureSpaces(); }, []);
  useEffect(() => () => { if (agentBrowser.peek() === props.agentId) agentBrowser.value = null; }, [props.agentId]); // leaving the page ends the browser view

  if (!agent) {
    return (
      <div class="agent-view">
        <Header zone="main" class="agent-header" lead={phoneBack()} title="" cells={phoneFeedbackCells()} />
        <div class="agent-scroll"><div class="agent-column">{missing ? <EmptyState>This agent no longer exists.</EmptyState> : <Spinner />}</div></div>
      </div>
    );
  }

  const archived = agent.archivedAt !== undefined;
  return (
    <div class="agent-view">
      <Header zone="main" class="agent-header" lead={phoneBack()} title={<TitleMenu name={agent.name} sections={() => agentMenu(agent)} />} cells={phoneFeedbackCells()} />
      {!props.focusTexts && agentBrowser.value === agent.id ? <AgentBrowser agentId={agent.id} /> : <div class="agent-scroll" {...keptPage}>
        <div class="agent-column" {...menu}>
          {archived && <p class="agent-archived">Archived</p>}
          <Profile key={agent.id} member={{ kind: 'agent', agent }} focusTexts={props.focusTexts} />
        </div>
      </div>}
    </div>
  );
}
