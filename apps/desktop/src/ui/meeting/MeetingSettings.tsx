// A meeting's own settings (owner 18.12.2026: "Ich brauche Einstellungen direkt bei dem jeweiligen Raum"): its name,
// image and notifications, its own link on Google Meet, Teams or Zoom, who is in it – people and AI agents –, its guest
// link, archive and delete. The gear on the meeting's card and in the meeting's header open it by its address (lib/router.ts `settings`), so one Back, Escape or ×
// shows the list or the meeting again, and a page opened from here comes back here.
// Owns: these rows. Never: stores anything itself (chat/chat-actions.ts, chat/details/Members.tsx, MeetingGuests.tsx), or the
// person's own Teams, Zoom and Google Meet addresses (settings/MeetingsPage.tsx).

import { useEffect } from 'preact/hooks';
import type { ConversationSettings, ConversationSummary, GuestAccess } from '../../shared/model/chat.ts';
import { meetingLink } from '../../shared/model/outside-meeting.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { hangUp, inCallHere } from '../chat/call/CallHeader.tsx';
import { archive, changeImage, remove, rename, setEveryone, setMuted, setOutsideAgents, setOutsideLink } from '../chat/chat-actions.ts';
import { Members, visibleMemberRows } from '../chat/details/Members.tsx';
import { Panel } from '../lib/panel.tsx';
import { openExternal } from '../lib/platform.ts';
import { closeMeetingSettings, navigate, route } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { agentName, conversationMap, ensureConversation } from '../lib/store.ts';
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
      {chat && isMeeting(chat.settings) ? <Rows chat={chat} /> : <p class="muted">This meeting is not available</p>}
    </Panel>
  );
}

export const GUEST_CHOICES: ReadonlyArray<{ value: GuestAccess; label: string }> = [
  { value: 'ask', label: 'Ask to join' }, { value: 'direct', label: 'Join directly' }, { value: 'off', label: 'Off' },
];
/** A restricted meeting offers no way in without asking. */
export const guestChoices = (settings: Pick<ConversationSettings, 'meeting'>): typeof GUEST_CHOICES =>
  (isRestricted(settings) ? GUEST_CHOICES.filter((choice) => choice.value !== 'direct') : GUEST_CHOICES);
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

function Rows(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const { outsideLink } = chat.settings;
  const name = meetingName(chat);
  const editable = can('chats.update');
  const restricted = isRestricted(chat.settings);
  const zoom = outsideLink && meetingLink(outsideLink)?.service === 'zoom';
  const guests = guestAccess(chat.id);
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
        {(editable || outsideLink) && (
          <Row label="Google Meet, Teams or Zoom" hint={zoom ? 'Open the link yourself. Calls and agents cannot join Zoom.' : restricted ? 'Opens in that app. People there are not connected to this call' : 'The link of this meeting only'}>
            {editable && <TextField label="Meeting link" placeholder="Link, Meet code or Zoom number" wide value={outsideLink ?? ''} onCommit={(link) => void setOutsideLink(chat, link)} />}
            {outsideLink && <ActionButton label="Open" onClick={() => openExternal(outsideLink)} />}
          </Row>
        )}
        {editable && outsideLink && !zoom && <OutsideRows chat={chat} />}
        {editable && !restricted && (
          <Row label="Invite everyone" hint="Everyone in the company, people who join later too">
            <Toggle label="Invite everyone" checked={chat.settings.everyone === true} onChange={(on) => void setEveryone(chat, on)} />
          </Row>
        )}
        {editable && (
          <Row label="Guests" hint={GUEST_HINT[guests]}>
            <Segmented label="Guests" value={guests} options={guestChoices(chat.settings)} onChange={(value) => chooseGuests(chat, value)} />
          </Row>
        )}
        {canInvite() && guests !== 'off' && (
          <Row label="Guest link" hint="Guests join in their browser, no app or account needed">
            <ActionButton label="Invite guests" onClick={() => invite(chat.id)} />
          </Row>
        )}
      </Group>
      <Members chat={chat} rows={visibleMemberRows(chat)} heading={restricted ? 'Invited people and AI agents' : 'People and AI agents'} />
      <Group>
        {can('chats.archive') && <Row label="Archive meeting"><ActionButton label="Archive" onClick={() => void archive(chat, gone)} /></Row>}
        {can('chats.delete') && <Row label="Delete meeting"><ActionButton label="Delete" class="danger" onClick={() => void remove(chat, gone)} /></Row>}
      </Group>
    </>
  );
}

/** b2 G6 (owner 20.12.2026): which of the meeting's agents may join its outside link. */
function OutsideRows(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const agents = visibleMemberRows(chat).members.map((member) => member.memberId);
  const allowed = chat.settings.outsideAgents;
  const choose = (id: string, on: boolean) => {
    const next = (allowed ?? agents).filter((one) => one !== id).concat(on ? [id] : []);
    void setOutsideAgents(chat, agents.every((one) => next.includes(one)) ? null : next); // all of them again: no list
  };
  return (
    <>
      {agents.map((id) => (
        <Row key={id} label={agentName(id)} hint="May join the meeting link">
          <Toggle label={`${agentName(id)} may join the meeting link`} checked={!allowed || allowed.includes(id)} onChange={(on) => choose(id, on)} />
        </Row>
      ))}
    </>
  );
}
