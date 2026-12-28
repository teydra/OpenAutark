// Meeting settings: "Move to company" shows the wider audience first and moves on a second tap. A change during review needs another look.
// Where the meeting has to stay private, a new company meeting with its name is offered; no history goes along.
// Owns: this one row for the creator. Never: decides that history is safe, or writes ordinary chat settings.

import { useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import type { RoomVisibilityPreview } from '../../shared/model/room-visibility.ts';
import { rpc } from '../lib/rpc.ts';
import { navigate } from '../lib/router.ts';
import { can, session } from '../lib/session.ts';
import { conversationMap } from '../lib/store.ts';
import { ActionButton, Group, Row } from '../settings/controls.tsx';
import { newMeeting } from './NewMeeting.tsx';

/** Closes these settings and opens the form on the Meetings page. */
function NewInstead({ title }: { title: string }) {
  return <ActionButton label="New company meeting" onClick={() => { navigate({ view: 'calls' }, { replace: true }); newMeeting.value = { access: 'company', title }; }} />;
}

export function RoomVisibility({ conversationId }: { conversationId: string }) {
  const chat = conversationMap.value.get(conversationId);
  if (!session.value?.secure || !chat?.chatRef || chat.readOnly || chat.archivedAt !== undefined || chat.settings.temporary
    || chat.settings.source || chat.settings.direct || !isRestricted(chat.settings) || chat.createdBy !== HUMAN_ID || !can('chats.roomVisibility')
    || !chat.members.some(m => m.memberId === HUMAN_ID && m.role === 'owner' && m.leftAt === undefined)) return null;
  const row = chat.lastSeq > 0
    ? <Row label="Visible to" hint="Only invited people and agents. This meeting has history, so it stays private." stack><NewInstead title={chat.title} /></Row>
    : <Review key={chat.chatRef} id={chat.id} chatRef={chat.chatRef} title={chat.title} />;
  return session.value.kind === 'person' ? <Group title="Meeting access">{row}</Group> : row;
}

function Review({ id, chatRef, title }: { id: string; chatRef: string; title: string }) {
  const [preview, show] = useState<RoomVisibilityPreview>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  async function change() {
    wait(true);
    fail('');
    try {
      const result = await rpc.call('chats.roomVisibility', preview
        ? { id, chatRef, action: 'company', revision: preview.revision }
        : { id, chatRef, action: 'review' });
      show(result.state === 'review' ? result : undefined);
    } catch (reason) {
      show(undefined);
      fail(reason instanceof Error ? reason.message : 'Could not change who sees this meeting.');
    } finally { wait(false); }
  }
  const hint = preview
    ? 'Everyone in the company will see “' + preview.title + '”, its time, members and all future messages. '
      + (preview.entry === 'ask' ? 'Entry: Ask to join. The host must approve requests.' : 'Entry: Join directly. No approval is needed.') + ' You cannot undo this.'
    : error || 'Only invited people and agents.';
  return (
    <Row label="Visible to" hint={hint} stack>
      {preview && <ActionButton label="Cancel" disabled={busy} onClick={() => show(undefined)} />}
      {error && !preview && <NewInstead title={title} />}
      <ActionButton label={preview ? 'Yes, move to company' : 'Move to company'} busy={busy} onClick={() => void change()} />
    </Row>
  );
}
