// Chat details › Members, the people part (F-52): the humans of the chat besides you (people of the
// organisation, and on a person's device the CEO), each with title and – where membership may be
// changed here – Remove from chat; and the people the Add picker offers. No history setting (12.12.2026): a person who is added
// reads by the one rule of runtime/people/history-seam.ts, and a group never promises privacy.
// B-041: a known person's avatar and name open their page (#/team/person/<id>).
// Owns: those rows and the candidate list. Never: shows a person's other chats, or sets what a later joiner reads.

import { useRef, useState } from 'preact/hooks';
import type { ConversationSummary, Member } from '../../../shared/model/chat.ts';
import type { Person } from '../../../shared/model/people.ts';
import { openMemberProfile } from '../../lib/shell-state.ts';
import { rpc } from '../../lib/rpc.ts';
import { colleagues, peopleMap } from '../../lib/people.ts';
import { toastError } from '../../lib/toasts.ts';
import { AgentAvatar, confirm, Icon, Menu } from '../../lib/ui.tsx';
import type { MenuItem } from '../../lib/ui.tsx';

/** Human members of the chat other than the one using this app ('human'). */
export function personMembers(chat: ConversationSummary): Member[] {
  return chat.members.filter((member) => member.kind === 'human' && member.memberId !== 'human' && !member.leftAt);
}

/** People the Add picker offers: active colleagues (and, on a person's device, the CEO) not in the chat yet. */
export function peopleCandidates(chat: ConversationSummary, query: string): Person[] {
  const present = new Set(chat.members.filter((member) => !member.leftAt).map((member) => member.memberId));
  const q = query.trim().toLowerCase();
  return colleagues().filter((person) => person.status === 'active' && !present.has(person.id))
    .filter((person) => !q || `${person.name} ${person.title}`.toLowerCase().includes(q));
}

export function PersonMemberRow(props: { chat: ConversationSummary; member: Member; canEdit: boolean }) {
  const { chat, member } = props;
  const person = peopleMap.value.get(member.memberId);
  const name = person?.name ?? 'Former colleague';
  const openPage = person ? () => openMemberProfile(chat, member) : undefined;
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const items: MenuItem[] = [{
    label: 'Remove from chat', icon: 'x' as const, danger: true, description: 'They no longer see this chat',
    onSelect: async () => {
      if (!(await confirm({ title: `Remove ${name}?`, body: 'They no longer see this chat. Earlier messages stay.', confirmLabel: 'Remove', danger: true }))) return;
      try { await rpc.call('chats.members', { id: chat.id, remove: [member.memberId] }); } catch (error) { toastError(error, 'Could not remove the member'); }
    },
  }];
  return (
    <li class="details-member">
      <AgentAvatar agentId={member.memberId} size={32} onClick={openPage} />
      <div class="details-member-text">
        {openPage
          ? <button type="button" class="details-member-name" onClick={openPage}><span>{name}</span></button>
          : <span class="details-member-name"><span>{name}</span></span>}
        <span class="details-member-role">{person?.title || (person?.owner ? 'Owner' : 'Person')}</span>
      </div>
      {props.canEdit && (
        <>
          <button ref={ref} type="button" class="icon-button small" aria-label={`${name} options`} title="Options" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="dots-three" size={16} />
          </button>
          <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} placement="bottom-end" width={240} sections={[{ items }]} label={name} />
        </>
      )}
    </li>
  );
}
