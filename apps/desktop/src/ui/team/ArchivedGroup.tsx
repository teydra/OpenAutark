// "Archived (n)" at the end of the team sidebar list: a collapsed group of the archived agents, newest first. A row
// opens the agent's page (read-only); its right-click menu (menus.ts agentMenu) offers Restore. Einfach-Runde 2 (30.11.2026,
// point 16): it reads the store's one agent list (lib/store.ts archivedAgents – a filter on `archivedAt`, kept current by
// 'agent.upserted'), so a restored agent leaves it the moment it joins the team, never shown twice. Nothing shows while no
// agent is archived; opening the group only adds rows below it, so nothing above moves.
// Owns: this group. Never: archives or restores by itself (the menu does), loads agents itself or polls.

import { useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { relative } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { archivedAgents, route } from '../lib/store.ts';
import { Avatar, Icon } from '../lib/ui.tsx';
import { agentMenu } from './menus.ts';

function ArchivedRow(props: { agent: Agent; active: boolean }) {
  const { agent } = props;
  const menu = useContextMenu(() => agentMenu(agent));
  return (
    <div class={`team-row archived${props.active ? ' active' : ''}`} {...menu}>
      <span class="team-caret-space" aria-hidden="true" />
      <button type="button" class="team-row-open" aria-current={props.active ? 'page' : undefined} onClick={() => go.agent(agent.id)}>
        <Avatar name={agent.name} avatar={agent.avatar} seed={agent.id} size={30} agent />
        <span class="team-row-text">
          <span class="row-title">{agent.name}</span>
          {agent.archivedAt !== undefined && <span class="row-preview">Archived {relative(agent.archivedAt)}</span>}
        </span>
      </button>
    </div>
  );
}

export function ArchivedGroup() {
  const list = archivedAgents.value;
  const [open, setOpen] = useState(false);
  const current = route.value;
  const activeId = current.view === 'team' ? current.agentId : undefined;
  if (!list.length) return null;
  return (
    <div class="team-space team-archived">
      <button type="button" class="team-archived-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'caret-down' : 'caret-right'} size={12} />
        <span>Archived ({list.length})</span>
      </button>
      {open && list.map((agent) => <ArchivedRow key={agent.id} agent={agent} active={agent.id === activeId} />)}
    </div>
  );
}
