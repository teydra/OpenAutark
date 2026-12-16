// Settings › Team: the whole organisation as one plain list – people and agents, each under whom they report to – and
// two fields to add one (Enter adds it and opens its page). Archived agents stand folded at the end.
// Owns: this list. Never: changes who reports to whom (the profile does).

import { useEffect, useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import type { Person } from '../../shared/model/people.ts';
import { AgentAvatar, Icon } from '../lib/ui.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { go } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { can } from '../lib/session.ts';
import { agentName, agents, allAgents, upsertById } from '../lib/store.ts';
import { upsertPerson } from '../lib/people.ts';
import { useLoad } from '../lib/use-load.ts';
import { notLoaded } from '../shell/connection-line.ts';
import { agentMenu, personMenu } from './menus.ts';
import { agentLine, AgentStatusAvatar, AiTag } from './parts.tsx';
import { statusLabel, teamRows } from './people-model.ts';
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

/** One field: what is typed and confirmed with Enter is added. */
function Add(props: { placeholder: string; add: (value: string) => Promise<unknown> }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: Event) => {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    try { await props.add(value.trim()); setValue(''); } catch (error) { toastError(error, 'Could not add'); } finally { setBusy(false); }
  };
  return (
    <form class="team-add" onSubmit={(event) => { void submit(event); }}>
      <input class="input" type="text" value={value} maxLength={80} aria-label={props.placeholder} placeholder={props.placeholder} disabled={busy}
        onInput={(event) => setValue(event.currentTarget.value)} />
    </form>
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
  return (
    <div class="team-nav">
      {shown.map((row) => row.agent ? <AgentRow key={row.agent.id} agent={row.agent} depth={row.depth} />
        : <PersonRow key={row.person!.id} person={row.person!} depth={row.depth} />)}
      {!shown.length && <p class="empty-state team-empty">{query ? 'Nobody found' : notLoaded.value ?? 'No agents yet'}</p>}
      <Archived query={query} />
      {props.showAdd && !query && can('agents.create') && <Add placeholder="New agent – its role" add={async (role) => {
        const agent = await rpc.call('agents.create', { role });
        upsertById(allAgents, agent);
        go.agent(agent.id);
      }} />}
      {props.showAdd && !query && can('people.save') && <Add placeholder="New person – their name" add={async (name) => {
        const person = await rpc.call('people.save', { name, title: '', managerId: 'human' });
        upsertPerson(person);
        go.person(person.id);
      }} />}
    </div>
  );
}
