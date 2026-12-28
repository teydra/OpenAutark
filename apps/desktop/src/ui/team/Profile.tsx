// One profile body for an agent's page and a person's page: who it is (a person also with their IDs, task 1.1.9), the chats with them, then – for an agent – its
// model and voice, its system prompt, its Activity page and whom it reports to. Everything is edited where it stands. A chat's
// side pane (chat/ChatDetails.tsx) never shows these: they belong to the agent, not to one chat.
// Owns: the profile's layout. Never: chooses a chat scope or key.
import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import type { Agent, Space } from '../../shared/model/org.ts';
import type { ParamsOf } from '../../shared/api/methods.ts';
import { isHealthy } from '../../shared/model/account-order.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { OWNER_ALIAS } from '../../shared/model/people.ts';
import { AgentAvatar, Button, Icon, Select } from '../lib/ui.tsx';
import { accounts, agentName, agents, allAgents, conversations, knownAgentMap, models, settings, upsertById } from '../lib/store.ts';
import { isPersonSession, people, peopleMap, upsertPerson } from '../lib/people.ts';
import { go } from '../lib/router.ts';
import { ownRun, presenceOfAgent } from '../lib/working.ts';
import { useDevices } from '../lib/devices.ts';
import { can, session } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { useRoutePreview } from '../lib/route-preview.ts';
import { withSelf } from '../lib/self-identity.ts';
import { directReachable, openContext, openDirect } from '../chat/direct.ts';
import { modelRow, runningModel, standInWhy, switchRequest } from './agent-model.ts';
import { useModelRequest } from './use-model-request.ts';
import { SystemPrompt } from './AgentTexts.tsx';
import { Inline } from './Inline.tsx';
import { Portrait } from './Portrait.tsx';
import { managerOf, managerOptions, personIds } from './people-model.ts';
import { chatsWith, mayEditCompany, voiceChoices } from './profile-model.ts';
import { activeSpaces, ensureSpaces, spaces } from './org-state.ts';
import { chatTitle, personLabel } from '../lib/chat-naming.ts';
import { pcs, runsOn } from './runs-on.ts';

type Member = { kind: 'agent'; agent: Agent } | { kind: 'person'; id: string };

export function Profile(props: { member: Member; children?: ComponentChildren }) {
  const agent = props.member.kind === 'agent' ? props.member.agent : undefined;
  const id = props.member.kind === 'agent' ? props.member.agent.id : props.member.id;
  const person = agent ? undefined : peopleMap.value.get(id);

  const editable = !!agent && agent.archivedAt === undefined && mayEditCompany(session.value) && can('agents.update');
  const savePerson = async (patch: { name?: string; title?: string }) => {
    try { upsertPerson(await rpc.call('people.save', { id, ...patch })); } catch (error) { toastError(error, 'Could not save'); }
  };
  const personEditable = !!person && can('people.save') && !person.fromEmployer;

  return (
    <section class="profile" aria-label="Profile">
      <div class="profile-scroll">
        <div class="profile-identity">
          {editable ? <Portrait agent={agent} /> : <AgentAvatar agentId={id} size={80} />}
          {agent && editable ? <AgentIdentity agent={agent} />
            : personEditable ? <>
              <Inline class="profile-name" label="Name" required maxLength={80} readOnly={person.owner} value={person.owner ? agentName(id) : person.name} save={(name) => savePerson({ name })} />
              <Inline class="profile-role" label="Title" maxLength={80} value={person.title} save={(title) => savePerson({ title })} />
            </> : <>
              <h1>{agent?.name ?? personLabel(id)}</h1>
              <div class="profile-role">{agent?.role ?? person?.title}</div>
            </>}
        </div>
        {agent && <AgentState agent={agent} />}
        {!agent && <PersonIds id={id} />}
        {id !== HUMAN_ID && <Chats memberId={id} canStart={!!agent && agent.archivedAt === undefined} />}
        {agent && <>
          <Model agent={agent} editable={editable && can('models.setPolicy')} />
          <Voice agent={agent} editable={editable} />
          <SystemPrompt key={agent.id} agent={agent} editable={editable} />
          <button type="button" class="profile-row profile-divider" onClick={() => go.work(agent.id)}>
            <span>Activity</span><Icon name="caret-right" size={14} class="profile-end" />
          </button>
          {can('agents.context') && <button type="button" class="profile-row" onClick={() => openContext(agent.id)}>
            <span>Context</span><Icon name="caret-right" size={14} class="profile-end" />
          </button>}
          <Team agent={agent} editable={editable} />
        </>}
        {props.children}
      </div>
    </section>
  );
}

/** A person's IDs (people-model.ts personIds), each with Copy – the same for one this device does not know (task 1.1.9). */
function PersonIds({ id }: { id: string }) {
  const rows = personIds(id);
  if (!rows.length) return null;
  const copy = (row: { label: string; value: string }) => {
    navigator.clipboard.writeText(row.value).then(() => pushToast({ title: `${row.label} copied` }), (cause: unknown) => toastError(cause, 'Could not copy'));
  };
  return (
    <section class="profile-ids" aria-label="IDs">
      {rows.map((row) => (
        <div key={row.label} class="profile-row profile-field">
          <span>{row.label}</span>
          <span class="profile-id">{row.value}</span>
          <Button variant="ghost" aria-label={`Copy ${row.label}`} onClick={() => copy(row)}>Copy</Button>
        </div>
      ))}
    </section>
  );
}

/** The chats this member and I are both in – a click opens it; with none yet, one row opens the default 1:1 (the runtime makes it). */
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
      <Inline class="profile-role" label="Role" maxLength={80} value={agent.role} save={(role) => patchAgent(agent.id, { role })} />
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

/** One row: the model the agent runs on right now (agent-model.ts runningModel), under it why while it only stands in; a pick is asked of the agent and shows once it runs. */
function Model(props: { agent: Agent; editable: boolean }) {
  const { agent } = props;
  const pin = agent.modelPolicy?.pin;
  const now = ownRun(agent.id);
  const last = useModelRequest(agent.id, true)?.part;
  const ready = accounts.value.filter((account) => isHealthy(account, Date.now(), pin)).map((account) => account.id).join(); // a used-up plan stays in models.value
  const next = useRoutePreview(agent.id, undefined, [pin, last?.runId, models.value, settings.value, ready]);
  const running = runningModel({ now: now?.model, pin, last: last?.model, next: next?.modelId, standIn: next?.standIn });
  const { value, options, more } = modelRow(models.value, running, [now, last].find((run) => run?.model === running)?.modelName);
  const save = (model: string) => {
    void rpc.call('models.setPolicy', switchRequest(agent.id, agent.modelPolicy, model)).catch((error) => toastError(error, 'Could not save the model'));
  };
  return (<>
    <div class="profile-row profile-divider profile-field">
      <span>Model</span>
      {props.editable ? <Select class="set-select" label="Model" value={value} options={options} more={more} placeholder="–" onChange={save} />
        : <span>{[...options, ...more.options].find((entry) => entry.value === value)?.label ?? '–'}</span>}
    </div>
    {next?.standIn && running === next.modelId && <div class="profile-why">{standInWhy(next.reason)}</div>}
  </>);
}

/** The voice it speaks with in calls and speech files (its speed stays); no row while the company has no voice for calls. */
function Voice({ agent, editable }: { agent: Agent; editable: boolean }) {
  const voice = voiceChoices(agent, agents.value, settings.value?.voice?.engine, accounts.value);
  if (!voice) return null;
  return (
    <div class="profile-row profile-field">
      <span>Voice</span>
      {editable ? <Select class="set-select" label="Voice" value={voice.value} options={voice.options} placeholder="Default"
        onChange={(name) => { void patchAgent(agent.id, { voice: { ...agent.voice, name } }); }} />
        : <span>{voice.options.find((option) => option.value === voice.value)?.label ?? 'Default'}</span>}
    </div>
  );
}

const spaceLabel = (space: Space) => `${space.name}${space.kind === 'private' ? ' · Private' : ''}${space.archivedAt === undefined ? '' : ' (archived)'}`;

/** The space the agent stands in (Spaces.tsx makes them); no row while there is none to choose. An archived private space
 *  stays named, greyed out: its agents stay private until the person moves them. */
function SpaceRow({ agent, editable }: { agent: Agent; editable: boolean }) {
  useEffect(() => { ensureSpaces(); }, []);
  const list = activeSpaces();
  const current = spaces.value.find((space) => space.id === agent.spaceId && (space.archivedAt === undefined || space.kind === 'private'));
  if (editable ? !list.length && !current : !current) return null;
  const options = [{ value: '', label: 'None' },
    ...(current?.archivedAt !== undefined ? [{ value: current.id, label: spaceLabel(current), disabled: true }] : []),
    ...list.map((space) => ({ value: space.id, label: spaceLabel(space) }))];
  return (
    <div class="profile-row profile-field">
      <span>Space</span>
      {editable ? <Select class="set-select space-select" label="Space" value={current?.id ?? ''} options={options} onChange={(spaceId) => { void patchAgent(agent.id, { spaceId: spaceId || null }); }} />
        : <span>{current && spaceLabel(current)}</span>}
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
      <SpaceRow agent={agent} editable={editable} />
      {reports.length > 0 && <div class="profile-reports">
        <span>Direct reports</span>
        <div>{reports.map((report) => <button key={report.id} type="button" class="profile-report" aria-label={report.name} title={report.name} onClick={() => go.agent(report.id)}>
          <AgentAvatar agentId={report.id} size={32} />
        </button>)}</div>
      </div>}
    </>
  );
}
