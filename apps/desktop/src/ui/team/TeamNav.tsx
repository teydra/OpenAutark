// Settings › Team: the whole organisation as one plain list – people and agents, each under whom they report to – and
// two rows that add to it: New agent opens a chat with the new hire (chat/CreateButtons.tsx); "+" is for a person, who
// joins with the Company ID, shown with its QR in a small window (settings/AddPanel.tsx) where their request is
// accepted. Archived agents stand folded at the end. The person's spaces stand above the list (Spaces.tsx).
// Owns: this list. Never: changes who reports to whom (the profile does).

import { useEffect, useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import type { Person } from '../../shared/model/people.ts';
import { AgentAvatar, Icon } from '../lib/ui.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { go } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { agentName, agents, allAgents, upsertById } from '../lib/store.ts';
import { NewAgentRow } from '../chat/CreateButtons.tsx';
import { AddPanel } from '../settings/AddPanel.tsx';
import { teamAddHelp } from '../settings/connect-text.ts';
import { asksToAddPerson } from '../settings/sections.ts';
import { useLoad } from '../lib/use-load.ts';
import { myIdHere } from '../shell/my-id/door.ts';
import { NotLoaded } from '../shell/NotLoaded.tsx';
import { agentMenu, personMenu } from './menus.ts';
import { agentLine, AgentStatusAvatar, AiTag } from './parts.tsx';
import { statusLabel, teamRows } from './people-model.ts';
import { Spaces } from './Spaces.tsx';
import { ensureSpaces, teamPeople } from './org-state.ts';

function Row(props: { depth: number; avatar: preact.ComponentChildren; name: string; line: string; ai?: boolean; onClick: () => void; menu?: object }) {
  return (
    <button type="button" class="team-row" style={{ '--depth': String(props.depth) }} onClick={props.onClick} {...props.menu}>
      {props.avatar}
      <span class="team-row-text">
        <span class="team-row-name"><span class="row-title">{props.name}</span>{props.ai && <AiTag />}</span>
        {props.line && <span class="row-preview">{props.line}</span>}
      </span>
    </button>
  );
}

function AgentRow({ agent, depth }: { agent: Agent; depth: number }) {
  const menu = useContextMenu(() => agentMenu(agent));
  return <Row depth={depth} ai name={agent.name} line={agent.archivedAt === undefined ? agentLine(agent) : agent.role}
    avatar={<AgentStatusAvatar agent={agent} size={30} />} onClick={() => go.agent(agent.id)} menu={menu} />;
}

function PersonRow({ person, depth }: { person: Person; depth: number }) {
  const status = statusLabel(person);
  const menu = useContextMenu(() => personMenu(person));
  return <Row depth={depth} name={person.id === 'human' ? agentName('human') : person.name}
    line={[person.title, status === 'Active' || person.owner ? '' : status].filter(Boolean).join(' · ')}
    avatar={<AgentAvatar agentId={person.id} size={30} />} onClick={() => go.person(person.id)} menu={menu} />;
}

/** "+": a new person joins with the Company ID – its QR and the requests that come in show in a small window (AddPanel). */
function AddPerson() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" class="team-row team-add" onClick={() => setOpen(true)}>
        <span class="team-add-icon" aria-hidden="true"><Icon name="plus" size={18} /></span>
        <span class="team-row-text">
          <span class="team-row-name"><span class="row-title">Add a person</span></span>
          <span class="row-preview">Company ID and QR for a new person</span>
        </span>
      </button>
      <p class="team-add-hint">{teamAddHelp(myIdHere())}</p>
      {open && <AddPanel kind="person" onClose={() => setOpen(false)} />}
    </>
  );
}

function Archived({ query }: { query: string }) {
  const [open, setOpen] = useState(false);
  useLoad(() => {
    void rpc.call('agents.list', { includeArchived: true }).then((list) => list.forEach((agent) => upsertById(allAgents, agent)), () => undefined);
  }, []);
  const list = allAgents.value.filter((agent) => agent.archivedAt !== undefined && agent.name.toLowerCase().includes(query));
  if (!list.length) return null;
  return (
    <>
      <button type="button" class="team-archived-toggle" aria-expanded={open || !!query} onClick={() => setOpen(!open)}>
        <Icon name={open || query ? 'caret-down' : 'caret-right'} size={12} /><span>Archived ({list.length})</span>
      </button>
      {(open || query) && list.map((agent) => <AgentRow key={agent.id} agent={agent} depth={0} />)}
    </>
  );
}

export function TeamNav(props: { query?: string; showAdd?: boolean }) {
  useEffect(() => { ensureSpaces(); }, []);
  const query = (props.query ?? '').trim().toLowerCase();
  const rows = teamRows(teamPeople.value, agents.value);
  const shown = query
    ? rows.filter((row) => (row.agent ? `${row.agent.name} ${row.agent.role}` : `${row.person!.name} ${row.person!.title}`).toLowerCase().includes(query)).map((row) => ({ ...row, depth: 0 }))
    : rows;
  // the search leads here for the Company ID too: then the row that shows it stands, not "Nobody found"
  const adds = props.showAdd && can('remote.state') && (!query || asksToAddPerson(query));
  return (
    <div class="team-nav">
      {props.showAdd && <Spaces query={query} />}
      {shown.map((row) => row.agent ? <AgentRow key={row.agent.id} agent={row.agent} depth={row.depth} />
        : <PersonRow key={row.person!.id} person={row.person!} depth={row.depth} />)}
      {!shown.length && !(adds && query) && <p class="empty-state team-empty">{query ? 'Nobody found' : <NotLoaded>No agents yet</NotLoaded>}</p>}
      <Archived query={query} />
      {props.showAdd && !query && <NewAgentRow />}
      {adds && <AddPerson />}
    </div>
  );
}
