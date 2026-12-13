// One profile body for chat and Team. It reads identity, instructions and live work from their existing sources.
// Owns: Shared profile controls and SYSTEM.md reads. Never: chooses a chat scope or key.
import { useEffect, useRef, useState } from 'preact/hooks';
import '../../shared/model/agent-core.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Agent } from '../../shared/model/org.ts';
import { AgentAvatar, Icon, IconButton } from '../lib/ui.tsx';
import { agentMap, agentName, agents, conversations, isMobile } from '../lib/store.ts';
import { isPersonSession, people, peopleMap } from '../lib/people.ts';
import { go } from '../lib/router.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { durationText } from '../../shared/text/run-notes.ts';
import { taskTitle } from '../lib/chat-naming.ts';
import { ownRun, presenceOfAgent } from '../lib/working.ts';
import { useDevices } from '../lib/devices.ts';
import { useLoad } from '../lib/use-load.ts';
import { can, session } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { directReachable, openDirect } from '../chat/direct.ts';
import { Markdown } from '../blocks/markdown.tsx';
import { ProfileTextBlocks } from './ProfileTextBlocks.tsx';
import { AgentEditor } from './AgentEditor.tsx';
import { AgentModelPicker } from './AgentModelPicker.tsx';
import { modelShortName } from '../lib/model-name.ts';
import { CallSheet } from '../calls/CallSheet.tsx';
import { callable } from '../chat/call/CallHeader.tsx';
import { MessageSearch } from '../chat/details/MessageSearch.tsx';
import { existingProfileChat, profileSections } from './profile-model.ts';
import { profileLocale, profileWords } from './profile-words.ts';
import { managerOf } from './people-model.ts';
import { pcs, runsOn } from './runs-on.ts';
import { mayEditCompanyProfile, profileDeviceRows, profileRunAccess } from './profile-foundation.ts';

type Member = { kind: 'agent'; agent: Agent } | { kind: 'person'; id: string };

/** Read SYSTEM.md on open, edits and reconnects. Ignore answers superseded by a newer read. */
function useInstructions(agentId: string | undefined, readable: boolean) {
  const [read, setRead] = useState<{ id: string; text: string }>();
  useLoad(() => {
    if (!agentId || !readable) return;
    let alive = true;
    let request = 0;
    const load = () => {
      const current = ++request;
      void rpc.call('agents.instructions', { id: agentId }).then(({ text }) => {
        if (alive && request === current) setRead({ id: agentId, text });
      }, () => undefined);
    };
    load();
    const off = rpc.on('agentCore.changed', (event) => { if (event.agentId === agentId) load(); });
    return () => { alive = false; off(); };
  }, [agentId, readable]);
  return {
    text: readable && read?.id === agentId ? read?.text : undefined,
    saved: (text: string) => { if (agentId && readable) setRead({ id: agentId, text }); },
  };
}

export function Profile(props: { member: Member; conversationId?: string; onClose?: () => void; focusTexts?: boolean }) {
  const words = profileWords();
  const agent = props.member.kind === 'agent' ? props.member.agent : undefined;
  const id = props.member.kind === 'agent' ? props.member.agent.id : props.member.id;
  const person = agent ? undefined : peopleMap.value.get(id);
  const name = agent?.name ?? agentName(id);
  const role = agent?.role ?? person?.title;
  const instructions = useInstructions(agent?.id, can('agents.instructions'));
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [callOpen, setCallOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const callAnchor = useRef<HTMLButtonElement>(null);
  const archived = agent?.archivedAt !== undefined;
  const running = agent ? ownRun(id) : undefined;
  const access = running && profileRunAccess(running);
  const live = access?.opened;
  const companyEditor = mayEditCompanyProfile(session.value);
  const deviceRows = profileDeviceRows(person, id === HUMAN_ID, companyEditor);
  const presence = agent ? presenceOfAgent(agent) : undefined;
  useDevices(!!agent);
  const pc = agent ? runsOn({ deviceId: live ? live.deviceId : agent.deviceId }, pcs.value, { showOnlyPc: true })?.name : undefined;
  const existing = props.conversationId || id === HUMAN_ID ? undefined : existingProfileChat(conversations.value, id);
  const task = live && ((live.taskId && taskTitle(live.taskId)) || live.origin?.label);
  const manager = agent && managerOf(agent.managerId, {
    isAgent: (id) => agentMap.value.has(id), isPerson: (id) => peopleMap.value.has(id), personSession: isPersonSession(),
  });
  const view = profileSections({
    conversationId: props.conversationId, existingChatId: existing?.id, showAgentChat: !archived, locale: profileLocale(),
    canCall: can('calls.start') && !!person && person.status === 'active' && !!existing && callable(existing),
    agent: agent && {
      status: presence ? words[presence.key] : '', instructions: instructions.text, configured: agent.modelPolicy?.pin,
      live, pc, manager, reports: [
        ...agents.value.filter((entry) => entry.managerId === id && entry.archivedAt === undefined)
          .map(({ id, name }) => ({ id, name, kind: 'agent' as const })),
        ...people.value.filter((entry) => entry.managerId === id && entry.status !== 'revoked')
          .map(({ id, name }) => ({ id, name, kind: 'person' as const })),
      ],
    },
  });
  const editable = agent && !archived && companyEditor && can('agents.update') && can('agents.instructions');
  const model = view.model;
  const modelLabel = model && [
    model.choosing ? words.choosing : model.liveName || modelShortName(model.active) || words.auto,
    model.pending && `${modelShortName(model.pending)} (${words.pending})`,
    model.pc && `${words.on} ${model.pc}`,
  ].filter(Boolean).join(' · ');
  const phone = isMobile.value && !!props.conversationId;
  const closeSearch = () => { setSearch(false); setQuery(''); };
  useEffect(() => {
    if (!phone || !search) return;
    return addBackLayer({ open: () => true, close: closeSearch, historyChat: props.conversationId });
  }, [phone, search, props.conversationId]);
  const action = view.action;
  const openChat = async () => {
    if (opening || !action) return;
    if (action.kind === 'search') { setSearch(true); return; }
    if (action.kind === 'open') { go.chat(action.id); return; }
    if (!directReachable()) { if (existing) go.chat(existing.id); return; }
    setOpening(true);
    try { await openDirect(id); } finally { setOpening(false); }
  };
  const ownEditable = id === HUMAN_ID && companyEditor;
  const edit = !editing && !search && (editable || ownEditable) && <IconButton icon="pencil-simple" label={words.edit} size="small" iconSize={phone ? 20 : 16}
    disabled={!ownEditable && instructions.text === undefined} onClick={() => ownEditable ? go.settings('general') : setEditing(true)} />;
  return (
    <section class="profile" aria-label={words.profile}>
      {props.onClose && <div class={`profile-top${phone ? ' phone' : ''}`}>
        <IconButton icon={phone ? 'arrow-left' : 'x'} label={phone ? words.back : words.close} onClick={search && phone ? closeSearch : props.onClose} />
        {phone && edit}
      </div>}
      <div class="profile-scroll">
        {search && action?.kind === 'search' ? <>
          <div class="profile-search-field">
            <label class="details-search">
              <Icon name="magnifying-glass" size={16} />
              <input autoFocus type="search" aria-label={words.search} placeholder={words.search} value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
            </label>
            {!phone && <IconButton icon="arrow-left" label={words.back} onClick={closeSearch} />}
          </div>
          <MessageSearch conversationId={action.id} query={query} onOpen={phone ? props.onClose : undefined} />
        </> : <>
          <div class="profile-identity">
            <AgentAvatar agentId={id} size={80} />
            <h1>{name}</h1>
            {(role || editable || ownEditable) && <div class="profile-role">
              {role && <span>{role}</span>}
              {!phone && edit}
            </div>}
          </div>
          {editing && editable && instructions.text !== undefined ? (
            <AgentEditor agent={agent} instructions={instructions.text} onDone={(saved) => {
              if (saved !== undefined) instructions.saved(saved);
              setEditing(false);
            }} />
          ) : <>
            {view.state && <button type="button" class="profile-row profile-state" onClick={() => go.work(id)}>
              <span class={`profile-dot status-${presence?.key}`} aria-hidden="true" />
              <span><strong>{view.state}</strong>{task && ` · ${task}`}{live && ` · ${durationText(live.startedAt, undefined)}`}{running && !live && access?.forName && ` · ${words.forPrincipal} ${access.forName}`}</span>
              <Icon name="caret-right" size={14} class="profile-end" />
            </button>}
            {action && <button type="button" class="profile-row profile-action" disabled={opening || (action.kind === 'openAgent' && !existing && !directReachable())} onClick={() => void openChat()}><Icon name={action.kind === 'search' ? 'magnifying-glass' : 'chat-circle'} size={18} />
              <span>{action.kind === 'search' ? words.search : words.openChat}</span>
            </button>}
            {view.call && existing && <>
              <button ref={callAnchor} type="button" class="profile-row profile-action" aria-haspopup="dialog" aria-expanded={callOpen} onClick={() => setCallOpen(!callOpen)}>
                <Icon name="phone" size={18} /><span>{words.call}</span>
              </button>
              <CallSheet open={callOpen} onClose={() => setCallOpen(false)} anchor={callAnchor.current} chat={existing} onStarted={go.chat} />
            </>}
            {deviceRows.link?.qrUrl && <section class="profile-row profile-divider profile-device-row" aria-label={words.pairing}>
              <strong>{words.pairing}</strong>
              <img src={deviceRows.link.qrUrl} alt={words.pairing} width={128} height={128} />
            </section>}
            {deviceRows.phoneKey?.update && <label class="profile-row profile-divider profile-device-switch">
              <span>{words.phoneKey}<small>{words.phoneKeyHint}</small></span>
              <input type="checkbox" role="switch" checked={deviceRows.phoneKey.sharing ?? false}
                onChange={(event) => {
                  const value = event.currentTarget.checked;
                  event.currentTarget.checked = deviceRows.phoneKey?.sharing ?? false;
                  void deviceRows.phoneKey?.update?.(value).catch((error) => toastError(error, words.phoneKey));
                }} />
            </label>}
            {view.about && <div class="profile-about profile-divider" aria-label={words.about}>
              {expanded ? <Markdown text={instructions.text ?? ''} /> : <p>{view.about.preview}</p>}
              {view.about.expandable && <button type="button" class="profile-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? words.less : words.more}<Icon name={expanded ? 'caret-up' : 'caret-down'} size={12} />
              </button>}
            </div>}
            {agent && !archived && session.value !== null && can('agents.prompt') && can('agents.setText') &&
              <ProfileTextBlocks agentId={id} name={name} focus={props.focusTexts} />}
            {agent && modelLabel && <div class="profile-divider">
              {archived || !companyEditor || !can('models.setPolicy') ? <span class="profile-row">{modelLabel}</span> :
                <AgentModelPicker agent={agent} label={modelLabel} title={modelLabel} className="profile-row profile-model" row policyOnly />}
            </div>}
            {view.manager && <div class="profile-row profile-divider profile-manager">
              <span>{words.manager}</span>
              {view.manager.kind === 'self'
                ? <ManagerButton id={HUMAN_ID} kind="person" label={words.you} />
                : <ManagerButton id={view.manager.id} kind={view.manager.kind} />}
            </div>}
            {view.reports.length > 0 && <div class="profile-reports profile-divider">
              <span>{words.reports}</span>
              <div>{view.reports.map((report) => <button key={report.id} type="button" class="profile-report" aria-label={report.name} title={report.name} onClick={() => report.kind === 'agent' ? go.agent(report.id) : go.person(report.id)}>
                <AgentAvatar agentId={report.id} size={32} />
              </button>)}</div>
            </div>}
          </>}
        </>}
      </div>
    </section>
  );
}

function ManagerButton(props: { id: string; kind: 'agent' | 'person'; label?: string }) {
  const { id, kind } = props;
  return <button type="button" class="profile-manager-person" onClick={() => kind === 'agent' ? go.agent(id) : go.person(id)}>
    <AgentAvatar agentId={id} size={24} /><span>{props.label ?? agentName(id)}</span><Icon name="caret-right" size={14} />
  </button>;
}
