// Chat details › Members (WhatsApp-like): the chat's agents with avatar (→ agent view), role and
// lead marker; right-click (long press) on a row makes the member lead or removes it (the composer's
// model chip picks a member's model). "Add" opens a searchable agent picker. Changing members needs
// chats.members (session.can); without it the list is read-only (open the agent only).
// C8: external agents ('ext:api:' members, connected by an agent) are listed by their label as "External agent";
// removing one ends its access at once.
// F-52: people of the organisation are members too (PeopleMembers.tsx: rows, picker entries).
// B-078 D7: a 1:1 stays two – it has no "Add".
// Owns: member rows and the picker. Never: deletes agents (only membership) or hides historical authors (their
// messages stay in the chat).

import { useRef, useState } from 'preact/hooks';
import { useContextMenu } from '../../lib/context-menu.tsx';
import type { ConversationSummary, Member } from '../../../shared/model/chat.ts';
import { externalAgentName, isExternalAgent } from '../../../shared/model/external-agents.ts';
import { agentMembers } from '../../lib/avatar.tsx';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { agents, knownAgentMap } from '../../lib/store.ts';
import { workingIn } from '../../lib/working.ts';
import { openMemberProfile } from '../../lib/shell-state.ts';
import { toastError } from '../../lib/toasts.ts';
import { AgentAvatar, confirm, Icon, Popover } from '../../lib/ui.tsx';
import type { MenuItem } from '../../lib/ui.tsx';
import { PersonMemberRow, peopleCandidates, personMembers } from './PeopleMembers.tsx';

async function changeMembers(chatId: string, change: { add?: string[]; remove?: string[]; lead?: string }, failTitle: string): Promise<void> {
  try { await rpc.call('chats.members', { id: chatId, ...change }); } catch (error) { toastError(error, failTitle); }
}

function MemberRow(props: { chat: ConversationSummary; member: Member; canEdit: boolean; canRemove: boolean }) {
  const { chat, member } = props;
  const agent = knownAgentMap.value.get(member.memberId);
  const name = agent?.name ?? '';
  const openPage = () => openMemberProfile(chat, member);
  const lead = member.role === 'lead';
  const working = workingIn(chat.id).includes(member.memberId);
  const items: MenuItem[] = [
    { label: 'Open agent', onSelect: openPage },
    ...(!lead && props.canEdit ? [{ label: 'Make lead', description: 'Answers messages without @mention', onSelect: () => void changeMembers(chat.id, { lead: member.memberId }, 'Could not change the lead') }] : []),
    ...(props.canEdit && props.canRemove ? [{
      label: 'Remove from chat', danger: true,
      onSelect: async () => {
        if (await confirm({ title: `Remove ${name}?`, body: 'Earlier messages stay in the chat.', confirmLabel: 'Remove', danger: true })) {
          void changeMembers(chat.id, { remove: [member.memberId] }, 'Could not remove the member');
        }
      },
    }] : []),
  ];
  const menu = useContextMenu(() => [{ items }]);
  return (
    <li class="details-member" {...menu}>
      <AgentAvatar agentId={member.memberId} size={32} working={working} onClick={openPage} />
      <div class="details-member-text">
        <button type="button" class="details-member-name" onClick={openPage}>
          <span>{name}</span>
          {lead && <span class="details-lead" title="Answers messages without @mention">Lead</span>}
        </button>
        <span class="details-member-role">{agent?.role || agent?.team || ''}</span>
      </div>
    </li>
  );
}

/** C8: an external agent – its label, "External agent", and Remove (which ends its access). */
function ExternalRow(props: { chat: ConversationSummary; member: Member; canEdit: boolean }) {
  const name = externalAgentName(props.member.memberId);
  const items: MenuItem[] = !props.canEdit ? [] : [{
    label: 'Remove from chat', danger: true, description: 'Its token stops working',
    onSelect: async () => {
      if (await confirm({ title: `Remove ${name}?`, body: 'Its token stops working at once. Earlier messages stay in the chat.', confirmLabel: 'Remove', danger: true })) {
        void changeMembers(props.chat.id, { remove: [props.member.memberId] }, 'Could not remove the external agent');
      }
    },
  }];
  const menu = useContextMenu(() => [{ items }]);
  return (
    <li class="details-member" {...menu}>
      <span class="details-add-icon" aria-hidden="true"><Icon name="plugs" size={16} /></span>
      <div class="details-member-text">
        <span class="details-member-name">{name}</span>
        <span class="details-member-role">External agent</span>
      </div>
    </li>
  );
}

function AddMember(props: { chat: ConversationSummary }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const present = new Set(agentMembers(props.chat));
  const q = query.trim().toLowerCase();
  const candidates = agents.value
    .filter((agent) => !agent.archivedAt && !present.has(agent.id))
    .filter((agent) => !q || `${agent.name} ${agent.role} ${agent.team ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  const humans = peopleCandidates(props.chat, query); // F-52: people of the organisation
  const add = (id: string) => {
    setOpen(false);
    setQuery('');
    void changeMembers(props.chat.id, { add: [id] }, 'Could not add the member');
  };
  return (
    <>
      <button ref={ref} type="button" class="details-add" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="details-add-icon"><Icon name="user-plus" size={16} /></span>
        <span>Add member</span>
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => { setOpen(false); setQuery(''); }} placement="bottom-start" width={300} class="menu details-picker" label="Add member">
        <input class="input menu-search" type="search" placeholder="Search agents and people" aria-label="Search agents and people" value={query} autoFocus
          onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
          onKeyDown={(event) => { if (event.key === 'Enter' && candidates[0]) add(candidates[0].id); }} />
        <div role="listbox" aria-label="Agents and people" class="details-picker-list">
          {humans.map((person) => (
            <button key={person.id} type="button" role="option" aria-selected="false" class="menu-item" onClick={() => add(person.id)}>
              <AgentAvatar agentId={person.id} size={26} />
              <span class="menu-label"><span>{person.name}</span><small>{person.title || 'Person'}</small></span>
            </button>
          ))}
          {candidates.map((agent) => (
            <button key={agent.id} type="button" role="option" aria-selected="false" class="menu-item" onClick={() => add(agent.id)}>
              <AgentAvatar agentId={agent.id} size={26} />
              <span class="menu-label"><span>{agent.name}</span>{agent.role && <small>{agent.role}</small>}</span>
            </button>
          ))}
          {!candidates.length && !humans.length && <p class="empty-state">{q ? 'No matches' : 'Everyone is in this chat'}</p>}
        </div>
      </Popover>
    </>
  );
}

export function visibleMemberRows(chat: ConversationSummary) {
  const members = chat.members.filter((member) => member.kind === 'agent' && !member.leftAt && knownAgentMap.value.has(member.memberId)); // an agent this device does not know is not listed
  const external = chat.members.filter((member) => member.kind === 'external' && isExternalAgent(member.memberId) && !member.leftAt);
  return { members, external, humans: personMembers(chat) };
}

export function Members(props: { chat: ConversationSummary; rows: ReturnType<typeof visibleMemberRows>; heading: string }) {
  const { chat, rows: { members, external, humans } } = props;
  const canEdit = can('chats.members');
  return (
    <section class="details-section" aria-label="Members">
      <h3 class="details-heading">{props.heading}</h3>
      {canEdit && !chat.settings.direct && <AddMember chat={chat} />}
      <ul class="details-members">
        {members.map((member) => <MemberRow key={member.memberId} chat={chat} member={member} canEdit={canEdit} canRemove={members.length > 1} />)}
        {external.map((member) => <ExternalRow key={member.memberId} chat={chat} member={member} canEdit={canEdit} />)}
        {humans.map((member) => <PersonMemberRow key={member.memberId} chat={chat} member={member} canEdit={canEdit} />)}
      </ul>
    </section>
  );
}
