// Joining and finding colleagues are separate decisions from who can see this meeting.
// Owns: the owner's room settings and the meeting creator's visibility row. Never: grants entry, changes guest access or consents to speech processing.

import { useState } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { canMatchRoom, roomEntry, roomMatching, type RoomEntry } from '../../shared/model/room-topics.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { toastError } from '../lib/toasts.ts';
import { Group, Row, Segmented, Toggle } from '../settings/controls.tsx';
import { RoomVisibility } from './RoomVisibility.tsx';

const ENTRY = [
  { value: 'ask', label: 'Ask to join' }, { value: 'open', label: 'Join directly' },
] as const;

function editable(chat: ConversationSummary): boolean {
  const who = session.value;
  return !!who?.secure && (who.kind === 'owner' || who.kind === 'device') && can('chats.update')
    && !chat.readOnly && chat.archivedAt === undefined && isMeeting(chat.settings)
    && !chat.settings.temporary && !chat.settings.source && !chat.settings.direct;
}

export function RoomControls({ chat }: { chat: ConversationSummary }) {
  const [saving, setSaving] = useState(false);
  if (!editable(chat)) return <RoomVisibility conversationId={chat.id} />;
  const automatic = isRestricted(chat.settings) && (chat.settings.roomEntry === undefined || chat.settings.automaticEntry === chat.settings.roomEntry);
  const save = async (settings: { roomEntry: RoomEntry } | { roomMatching: boolean }) => {
    if (saving || !editable(chat)) return;
    setSaving(true);
    try {
      await rpc.call('chats.update', { id: chat.id, ...(chat.chatRef ? { chatRef: chat.chatRef } : {}), settings });
    } catch (error) {
      toastError(error, 'Meeting settings not saved');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Group title="Meeting access">
      <RoomVisibility conversationId={chat.id} />
      <Row label="Entry" hint={automatic && !chat.lastSeq
        ? 'Moving to Company uses the company default. Tap the selected option to keep it instead. Guest links have their own rules.'
        : 'For people and AI agents who can already see this meeting. Guest links have their own rules.'}>
        <Segmented label="Entry" again={automatic && !chat.lastSeq} options={ENTRY} value={roomEntry(chat)} disabled={saving} onChange={(roomEntry) => void save({ roomEntry })} />
      </Row>
      {canMatchRoom(chat.settings) && (
        <Row label="Invite people and agents who fit" hint="Who fits the topic gets a private invitation. Everyone decides for their own words.">
          <Toggle label="Invite people and agents who fit" checked={roomMatching(chat)} disabled={saving} onChange={(roomMatching) => void save({ roomMatching })} />
        </Row>
      )}
    </Group>
  );
}
