// 3.1.184 (owner 10.12.2026: a meeting is its own space, not docked in the chat): the slim bar a room's chat shows while
// this device is in its meeting – "In meeting · Open", the look of the call pill (calls/CallPill.tsx). One tap goes back to
// the meeting screen.
// Owns: the bar. Never: joins, leaves or changes the call.

import { Icon } from '../lib/ui.tsx';
import { inCallHere } from '../chat/call/CallHeader.tsx';
import { isRoom, openMeeting } from './open-meeting.ts';

export function MeetingBar(props: { conversationId: string }) {
  if (!isRoom(props.conversationId) || !inCallHere(props.conversationId)) return null;
  return (
    <button type="button" class="meeting-bar" onClick={() => openMeeting(props.conversationId)}>
      <Icon name="phone" size={16} /><span>In meeting</span><strong>Open</strong>
    </button>
  );
}
