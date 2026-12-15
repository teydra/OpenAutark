// One profile body for an agent's page, a person's page and the side of a 1:1 chat: who it is, then – for an agent – its
// model, its system prompt, its Activity page and whom it reports to. Everything is edited where it stands.
// Owns: the profile's layout. Never: chooses a chat scope or key.
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Agent } from '../../shared/model/org.ts';
import type { ParamsOf } from '../../shared/api/methods.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { OWNER_ALIAS } from '../../shared/model/people.ts';
import { AgentAvatar, Icon, IconButton, Select } from '../lib/ui.tsx';
import { agentName, agents, allAgents, conversations, isMobile, knownAgentMap, models, settings, upsertById } from '../lib/store.ts';
import { isPersonSession, people, peopleMap, upsertPerson } from '../lib/people.ts';
import { go } from '../lib/router.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { presenceOfAgent } from '../lib/working.ts';
import { useDevices } from '../lib/devices.ts';
import { can, session } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { isChatModel } from '../lib/model-fit.ts';
import { AUTO } from '../lib/route-preview.ts';
import { withSelf } from '../lib/self-identity.ts';
import { directReachable, openDirect } from '../chat/direct.ts';
import { MessageSearch } from '../chat/details/MessageSearch.tsx';
import { switchRequest } from './agent-model.ts';
import { SystemPrompt } from './AgentTexts.tsx';
import { Inline } from './Inline.tsx';
import { Portrait } from './Portrait.tsx';
import { managerOf, managerOptions } from './people-model.ts';
import { chatsWith, mayEditCompany } from './profile-model.ts';
import { chatTitle } from '../lib/chat-naming.ts';
import { pcs, runsOn } from './runs-on.ts';

type Member = { kind: 'agent'; agent: Agent } | { kind: 'person'; id: string };

export function Profile(props: { member: Member; conversationId?: string; onClose?: () => void; children?: ComponentChildren }) {
  const agent = props.member.kind === 'agent' ? props.member.agent : undefined;
  const id = props.member.kind === 'agent' ? props.member.agent.id : props.member.id;
  const person = agent ? undefined : peopleMap.value.get(id);
  const phone = isMobile.value && !!props.conversationId;
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState('');
  const closeSearch = () => { setSearch(false); setQuery(''); };
  useEffect(() => {
    if (!phone || !search) return;
    return addBackLayer({ open: () => true, close: closeSearch, historyChat: props.conversationId });
  }, [phone, search, props.conversationId]);

  const editable = !!agent && agent.archivedAt === undefined && mayEditCompany(session.value) && can('agents.update');
  const savePerson = async (patch: { name?: string; title?: string }) => {
    try { upsertPerson(await rpc.call('people.save', { id, ...patch })); } catch (error) { toastError(error, 'Could not save'); }
  };
  const personEditable = !!person && can('people.save') && !person.fromEmployer && !props.conversationId;

  return (
    <section class="profile" aria-label="Profile">
      {props.onClose && <div class={`profile-top${phone ? ' phone' : ''}`}>
        <IconButton icon={phone ? 'arrow-left' : 'x'} label={phone ? 'Back' : 'Close'} onClick={search && phone ? closeSearch : props.onClose} />
      </div>}
      <div class="profile-scroll">
        {search && props.conversationId ? <>
          <div class="profile-search-field">
            <label class="details-search">
              <Icon name="magnifying-glass" size={16} />
              <input autoFocus type="search" aria-label="Search in this chat" placeholder="Search in this chat" value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
            </label>
            {!phone && <IconButton icon="arrow-left" label="Back" onClick={closeSearch} />}
          </div>
          <MessageSearch conversationId={props.conversationId} query={query} onOpen={phone ? props.onClose : undefined} />
        </> : <>
          <div class="profile-identity">
            {editable ? <Portrait agent={agent} /> : <AgentAvatar agentId={id} size={80} />}
            {agent && editable ? <AgentIdentity agent={agent} />
              : personEditable ? <>
                <Inline class="profile-name" label="Name" required maxLength={80} readOnly={person.owner} value={person.owner ? agentName(id) : person.name} save={(name) => savePerson({ name })} />
                <Inline class="profile-role" label="Title" maxLength={80} value={person.title} save={(title) => savePerson({ title })} />
              </> : <>
                <h1>{agent?.name ?? agentName(id)}</h1>
                <div class="profile-role">{agent?.role ?? person?.title}</div>
              </>}
          </div>
          {agent && <AgentState agent={agent} />}
          {props.conversationId ? <button type="button" class="profile-row profile-action" onClick={() => setSearch(true)}>
            <Icon name="magnifying-glass" size={18} /><span>Search in this chat</span>
          </button> : id !== HUMAN_ID && <Chats memberId={id} canStart={!!agent && agent.archivedAt === undefined} />}
          {agent && <>
            <Model agent={agent} editable={editable && can('models.setPolicy')} />
            <SystemPrompt key={agent.id} agent={agent} editable={editable} />
            <button type="button" class="profile-row profile-divider" onClick={() => go.work(agent.id)}>
              <span>Activity</span><Icon name="caret-right" size={14} class="profile-end" />
            </button>
            <Team agent={agent} editable={editable} />
          </>}
          {props.children}
        </>}
      </div>
    </section>
  );
}

/** Every chat this member is in – a click opens it; with none yet, one row opens the default 1:1 (the runtime makes it). */
function Chats({ memberId, canStart }: { memberId: string; canStart: boolean }) {
  const chats = chatsWith(conversations.value, memberId);
  const start = !chats.length && canStart && directReachable();
  if (!chats.length && !start) return null;
  return (
    <section class="profile-chats" aria-label="Chats">
      {chats.map((chat) => (
        <button key={chat.id} type="button" class="profile-row" onClick={() => go.chat(chat.id)}>
          <Icon name="chat-circle" size={18} /><span>{chatTitle(chat)}</span>
        </button>
      ))}
      {start && <button type="button" class="profile-row profile-action" onClick={() => { void openDirect(memberId); }}>
        <Icon name="chat-circle" size={18} /><span>Start a direct chat</span>
      </button>}
    </section>
  );
}

function patchAgent(id: string, patch: ParamsOf<'agents.update'>['patch']): Promise<void> {
  return rpc.call('agents.update', { id, patch }).then((agent) => upsertById(allAgents, agent), (error) => toastError(error, 'Could not save'));
}

function AgentIdentity({ agent }: { agent: Agent }) {
  return (
    <>
      <Inline class="profile-name" label="Name" required maxLength={80} value={agent.name} save={(name) => patchAgent(agent.id, { name })} />
      <Inline class="profile-role" label="Role" maxLength={120} value={agent.role} save={(role) => patchAgent(agent.id, { role })} />
    </>
  );
}

/** One line while there is something to say: not free, or on another PC. */
function AgentState({ agent }: { agent: Agent }) {
  useDevices();
  const presence = presenceOfAgent(agent);
  const where = runsOn(agent, pcs.value);
  const line = [agent.archivedAt !== undefined ? 'Archived' : presence.key === 'idle' ? '' : presence.label, where && !where.here ? `on ${where.name}` : ''].filter(Boolean).join(' · ');
  return line ? <div class="profile-row profile-state"><span class={`profile-dot status-${presence.key}`} aria-hidden="true" />{line}</div> : null;
}

function Model(props: { agent: Agent; editable: boolean }) {
  const { agent } = props;
  const pin = agent.modelPolicy?.pin && agent.modelPolicy.pin !== 'auto' ? agent.modelPolicy.pin : '';
  const options = [
    { value: '', label: AUTO },
    ...models.value.filter((model) => model.id === pin || (model.available && isChatModel(model))).map((model) => ({ value: model.id, label: model.name })),
  ];
  const save = (model: string) => {
    void rpc.call('models.setPolicy', switchRequest(agent.id, agent.modelPolicy, model, 'next')).catch((error) => toastError(error, 'Could not save the model'));
  };
  return (
    <div class="profile-row profile-divider profile-field">
      <span>Model</span>
      {props.editable ? <Select class="set-select" label="Model" value={pin} options={options} onChange={save} />
        : <span>{options.find((option) => option.value === pin)?.label ?? pin}</span>}
    </div>
  );
}

function Team({ agent, editable }: { agent: Agent; editable: boolean }) {
  // Whom they report to from this connection's side: no manager is the top (you; on a person's device the CEO).
  const personSession = isPersonSession();
  const ref = managerOf(agent.managerId, { isAgent: (id) => knownAgentMap.value.has(id), isPerson: (id) => peopleMap.value.has(id), personSession });
  const id = ref.kind === 'self' ? '' : ref.id;
  const value = ref.kind === 'self' ? (personSession ? HUMAN_ID : '') : id === OWNER_ALIAS ? '' : id;
  const options = managerOptions(agent.id, withSelf(people.value, settings.value?.profile), agents.value)
    .filter((option) => option.value !== (personSession ? OWNER_ALIAS : HUMAN_ID))
    .map((option) => (option.value ? option : { value: '', label: personSession ? agentName(OWNER_ALIAS) : 'You' }));
  const reports = agents.value.filter((entry) => entry.managerId === agent.id && entry.archivedAt === undefined);
  return (
    <>
      <div class="profile-row profile-divider profile-field">
        <span>Reports to</span>
        {editable ? <Select class="set-select" label="Reports to" value={value} options={options} onChange={(managerId) => { void patchAgent(agent.id, { managerId: managerId || null }); }} />
          : <span>{options.find((option) => option.value === value)?.label}</span>}
        {id && <button type="button" class="profile-report" aria-label={agentName(id)} title={agentName(id)} onClick={() => ref.kind === 'agent' ? go.agent(id) : go.person(id)}>
          <AgentAvatar agentId={id} size={24} />
        </button>}
      </div>
      {reports.length > 0 && <div class="profile-reports">
        <span>Direct reports</span>
        <div>{reports.map((report) => <button key={report.id} type="button" class="profile-report" aria-label={report.name} title={report.name} onClick={() => go.agent(report.id)}>
          <AgentAvatar agentId={report.id} size={32} />
        </button>)}</div>
      </div>}
    </>
  );
}
