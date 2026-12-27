// Meeting settings: review the wider audience and confirm explicitly. A change during review needs another look.
// Owns: this one row for the creator. Never: decides that history is safe, or writes ordinary chat settings.

import { useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import type { RoomVisibilityPreview } from '../../shared/model/room-visibility.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { conversationMap } from '../lib/store.ts';
import { ActionButton, Group, Row } from '../settings/controls.tsx';

export function RoomVisibility({ conversationId }: { conversationId: string }) {
  const chat = conversationMap.value.get(conversationId);
  if (!session.value?.secure || !chat?.chatRef || chat.readOnly || chat.archivedAt !== undefined || chat.settings.temporary
    || chat.settings.source || chat.settings.direct || !isRestricted(chat.settings) || chat.createdBy !== HUMAN_ID || !can('chats.roomVisibility')
    || !chat.members.some(m => m.memberId === HUMAN_ID && m.role === 'owner' && m.leftAt === undefined)) return null;
  const row = chat.lastSeq > 0
    ? <Row label="Visible to" hint="Invited members only. This meeting has history, so it stays private." />
    : <Review key={chat.chatRef} id={chat.id} chatRef={chat.chatRef} />;
  return session.value.kind === 'person' ? <Group title="Meeting access">{row}</Group> : row;
}

function Review({ id, chatRef }: { id: string; chatRef: string }) {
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
      + (preview.entry === 'ask' ? 'Joining still requires approval.' : 'People can join directly.') + ' You cannot undo this.'
    : error || 'Only invited members can see this meeting.';
  return (
    <Row label="Visible to" hint={hint} stack>
      {preview && <ActionButton label="Cancel" disabled={busy} onClick={() => show(undefined)} />}
      <ActionButton label={preview ? 'Share with the whole company' : 'Review company sharing'} busy={busy} onClick={() => void change()} />
    </Row>
  );
}
