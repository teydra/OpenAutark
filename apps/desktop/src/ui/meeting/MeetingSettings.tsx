// A meeting's own settings (owner 18.12.2026: "Ich brauche Einstellungen direkt bei dem jeweiligen Raum"): its name,
// image and notifications, its own Google Meet, Teams or Zoom link, who is in it – people and AI agents –, its guest link,
// archive and delete. The gear on the meeting's card and in the meeting's header open it by its address (lib/router.ts `settings`), so one Back, Escape or ×
// shows the list or the meeting again, and a page opened from here comes back here.
// Owns: these rows. Never: stores anything itself (chat/chat-actions.ts, chat/details/Members.tsx, MeetingGuests.tsx), or the
// person's own Teams, Zoom and Google Meet addresses (settings/MeetingsPage.tsx).

import { useEffect } from 'preact/hooks';
import type { ConversationSummary, GuestAccess } from '../../shared/model/chat.ts';
import { joinLink, LINK_PROBLEM } from '../../shared/model/meeting-addresses.ts';
import { hangUp, inCallHere } from '../chat/call/CallHeader.tsx';
import { archive, changeImage, remove, rename, setLink, setMuted } from '../chat/chat-actions.ts';
import { Members, visibleMemberRows } from '../chat/details/Members.tsx';
import { Panel } from '../lib/panel.tsx';
import { openExternal } from '../lib/platform.ts';
import { closeMeetingSettings, navigate, route } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { conversationMap, ensureConversation } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { ActionButton, Group, Row, Segmented, TextField, Toggle } from '../settings/controls.tsx';
import { chooseGuests, guestAccess } from './guest-host.ts';
import { canInvite, inviteTo, meetingName, openMeeting, runningMeeting } from './open-meeting.ts';

export function MeetingSettings(props: { conversationId: string }) {
  const { conversationId } = props;
  const chat = conversationMap.value.get(conversationId);
  const missing = !chat;
  useEffect(() => { if (missing) void ensureConversation(conversationId).catch(() => undefined); }, [conversationId, missing]);
  return (
    <Panel open onClose={closeMeetingSettings} title="Meeting settings" class="meeting-settings">
      {chat?.settings.room ? <Rows chat={chat} /> : <p class="muted">This meeting is not available</p>}
    </Panel>
  );
}

export const GUEST_CHOICES: ReadonlyArray<{ value: GuestAccess; label: string }> = [
  { value: 'ask', label: 'Ask to join' }, { value: 'direct', label: 'Join directly' }, { value: 'off', label: 'Off' },
];
export const GUEST_HINT: Record<GuestAccess, string> = {
  ask: 'You let each guest in', direct: 'Anyone with the link comes straight in', off: 'Nobody can join with a link',
};

/** The guest link is made on the meeting's screen: already there, the settings only close. */
function invite(conversationId: string): void {
  if (route.peek().view !== 'meeting') { openMeeting(conversationId, { invite: true }); return; }
  inviteTo.value = conversationId;
  closeMeetingSettings();
}

/** The meeting is gone: this device leaves it, and the Meetings list shows. */
function gone(conversationId: string): void {
  if (inCallHere(conversationId)) hangUp(conversationId, runningMeeting(conversationId).callId);
  if (route.peek().view === 'meeting') navigate({ view: 'calls' }, { replace: true });
  else closeMeetingSettings();
}

/** Emptied, the meeting has no link; what opens no meeting service stays in the field and says so. */
function commitLink(chat: ConversationSummary, typed: string): void {
  const link = typed.trim() ? joinLink(typed) : null;
  if (link === undefined) toastError(new Error(LINK_PROBLEM), 'Link not saved');
  else void setLink(chat, link);
}

function Rows(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const { link } = chat.settings;
  const name = meetingName(chat);
  const editable = can('chats.update');
  const guests = guestAccess(chat.id);
  const kept = chat.settings.defaultRoom === true; // the company room always stays (runtime/chat/default-room.ts)
  return (
    <>
      <Group>
        <Row label="Name" hint={name}>
          {editable && <ActionButton label="Rename" onClick={() => void rename(chat, { title: 'Rename meeting', label: 'Meeting name', value: name })} />}
        </Row>
        {editable && <Row label="Image"><ActionButton label="Change" onClick={() => void changeImage(chat)} /></Row>}
        {editable && (
          <Row label="Notifications" hint="New messages in this meeting's chat">
            <Toggle label="Notifications" checked={chat.settings.notifications !== 'off'} onChange={(on) => void setMuted(chat, !on)} />
          </Row>
        )}
        {(editable || link) && (
          <Row label="Meeting link" hint="Google Meet, Teams or Zoom, for this meeting only">
            {editable && <TextField label="Meeting link" placeholder="Paste a link" wide value={link ?? ''} onCommit={(typed) => commitLink(chat, typed)} />}
            {link && <ActionButton label="Open" onClick={() => openExternal(link)} />}
          </Row>
        )}
        {editable && (
          <Row label="Guests" hint={GUEST_HINT[guests]}>
            <Segmented label="Guests" value={guests} options={GUEST_CHOICES} onChange={(value) => chooseGuests(chat, value)} />
          </Row>
        )}
        {canInvite() && guests !== 'off' && (
          <Row label="Guest link" hint="Guests join in their browser, no app or account needed">
            <ActionButton label="Invite guests" onClick={() => invite(chat.id)} />
          </Row>
        )}
      </Group>
      <Members chat={chat} rows={visibleMemberRows(chat)} heading="People and AI agents" />
      <Group>
        {can('settings.update') && (
          <Row label="Teams, Zoom and Google Meet" hint="Your own addresses, the same for every meeting">
            <ActionButton label="Open" onClick={() => navigate({ view: 'settings', section: 'meetings' })} />
          </Row>
        )}
        {!kept && can('chats.archive') && <Row label="Archive meeting"><ActionButton label="Archive" onClick={() => void archive(chat, gone)} /></Row>}
        {!kept && can('chats.delete') && <Row label="Delete meeting"><ActionButton label="Delete" class="danger" onClick={() => void remove(chat, gone)} /></Row>}
      </Group>
    </>
  );
}
