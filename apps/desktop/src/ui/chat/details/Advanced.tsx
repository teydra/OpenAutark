// Chat details › Advanced. Adding members has its own permission, independent of chat settings.
// Task rooms keep only notifications among those settings because the task owns the room.
// Owns: these rows. Never: stores anything itself (chat-actions.ts).

import { useState } from 'preact/hooks';
import type { ConversationSummary } from '../../../shared/model/chat.ts';
import { chatTitle } from '../../lib/chat-face.tsx';
import { isPersonSession } from '../../lib/people.ts';
import { can } from '../../lib/session.ts';
import { conversationMap, conversations } from '../../lib/store.ts';
import { Icon } from '../../lib/ui.tsx';
import { ActionButton, Group, Row, Select, Toggle } from '../../settings/controls.tsx';
import { archive, changeImage, leave, parentChoices, remove, rename, setMuted, setParent, setPinned, unarchive } from '../chat-actions.ts';
import { leaveShown } from '../leave.ts';
import { isTaskRoom } from '../threads.ts';
import { AddMember } from './Members.tsx';

/** The chat it sits under, or the top of the list; no row when there is nothing to choose. */
function Under(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const now = chat.settings.parentId ?? '';
  const choices = parentChoices(chat, conversations.value);
  if (!now && !choices.length) return null;
  const parent = choices.some((other) => other.id === now) ? undefined : conversationMap.value.get(now);
  const options = [{ value: '', label: 'Top level' }, ...(parent ? [parent, ...choices] : choices).map((other) => ({ value: other.id, label: chatTitle(other) }))];
  return <Row label="Put under"><Select label="Put under" value={now} options={options} onChange={(id) => void setParent(chat, id || null)} /></Row>;
}

function Rows(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const editable = can('chats.update');
  const task = isTaskRoom(chat);
  const named = editable && !task && !chat.settings.direct; // the default 1:1 is named after the other member
  const archived = chat.archivedAt !== undefined;
  return (
    <Group>
      {editable && <Row label="Notifications"><Toggle label="Notifications" checked={chat.settings.notifications !== 'off'} onChange={(on) => void setMuted(chat, !on)} /></Row>}
      {editable && !task && <Row label="Pinned"><Toggle label="Pinned" checked={chat.pinned} onChange={(on) => void setPinned(chat, on)} /></Row>}
      {named && <Row label="Name"><ActionButton label="Rename" onClick={() => void rename(chat)} /></Row>}
      {named && <Row label="Image"><ActionButton label="Change" onClick={() => void changeImage(chat)} /></Row>}
      {editable && !task && <Under chat={chat} />}
      {!task && leaveShown(chat, isPersonSession(), can('chats.members')) && <Row label="Leave chat"><ActionButton label="Leave" class="danger" onClick={() => void leave(chat)} /></Row>}
      {!task && can(archived ? 'chats.unarchive' : 'chats.archive') && (
        <Row label={archived ? 'Archived' : 'Archive chat'}><ActionButton label={archived ? 'Unarchive' : 'Archive'} onClick={() => void (archived ? unarchive(chat) : archive(chat))} /></Row>
      )}
      {!task && can('chats.delete') && <Row label="Delete chat"><ActionButton label="Delete" class="danger" onClick={() => void remove(chat)} /></Row>}
    </Group>
  );
}

export function Advanced(props: { chat: ConversationSummary; addInAdvanced: boolean }) {
  const { chat } = props;
  const [open, setOpen] = useState(false);
  const canManageMembers = can('chats.members');
  const canAdd = props.addInAdvanced && canManageMembers && !chat.settings.direct;
  const showRows = can('chats.update') || leaveShown(chat, isPersonSession(), canManageMembers);
  if (!canAdd && !showRows) return null;
  return (
    <section class="chat-advanced" aria-label="Advanced">
      <button type="button" class="profile-row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Advanced</span><Icon name={open ? 'caret-down' : 'caret-right'} size={14} class="profile-end" />
      </button>
      {open && canAdd && <AddMember chat={chat} />}
      {open && showRows && <Rows chat={chat} />}
    </section>
  );
}
