// A meeting's own settings (owner 18.12.2026: "Ich brauche Einstellungen direkt bei dem jeweiligen Raum"): its name,
// image and notifications, its own link on Google Meet, Teams or Zoom, who is in it – people and AI agents –, its guest
// link, archive and delete. The gear on the meeting's card and in the meeting's header open it by its address (lib/router.ts `settings`), so one Back, Escape or ×
// shows the list or the meeting again, and a page opened from here comes back here.
// Owns: these rows. Never: stores anything itself (chat/chat-actions.ts, chat/details/Members.tsx, MeetingGuests.tsx), or the
// person's own Teams, Zoom and Google Meet addresses (settings/MeetingsPage.tsx).

import { useEffect } from 'preact/hooks';
import type { ConversationSummary, GuestAccess } from '../../shared/model/chat.ts';
import { hangUp, inCallHere } from '../chat/call/CallHeader.tsx';
import { archive, changeImage, remove, rename, setMuted, setInterpret, setOutsideAgents, setOutsideAt, setOutsideLink } from '../chat/chat-actions.ts';
import { Members, visibleMemberRows } from '../chat/details/Members.tsx';
import { Panel } from '../lib/panel.tsx';
import { openExternal } from '../lib/platform.ts';
import { closeMeetingSettings, navigate, route } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { agentName, conversationMap, ensureConversation } from '../lib/store.ts';
import { dayZone } from '../lib/day-store.ts';
import { wallOf, wallTime } from '../../shared/text/when.ts';
import { hhmm, minuteOf } from '../tasks/calendar-model.ts';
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

function Rows(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const { outsideLink } = chat.settings;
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
        {(editable || outsideLink) && (
          <Row label="Google Meet, Teams or Zoom" hint="The link of this meeting only">
            {editable && <TextField label="Meeting link" placeholder="Link, Meet code or Zoom number" wide value={outsideLink ?? ''} onCommit={(link) => void setOutsideLink(chat, link)} />}
            {outsideLink && <ActionButton label="Open" onClick={() => openExternal(outsideLink)} />}
          </Row>
        )}
        {editable && outsideLink && <OutsideRows chat={chat} />}
        {editable && (
          <Row label="Interpreter" hint="The AI in the call says everything again in the other language – here and in Meet, Teams or Zoom">
            <TextField label="Interpreter languages" placeholder="e.g. German and English" wide value={chat.settings.interpret ?? ''} onCommit={(text) => void setInterpret(chat, text.trim())} />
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
        {!kept && can('chats.archive') && <Row label="Archive meeting"><ActionButton label="Archive" onClick={() => void archive(chat, gone)} /></Row>}
        {!kept && can('chats.delete') && <Row label="Delete meeting"><ActionButton label="Delete" class="danger" onClick={() => void remove(chat, gone)} /></Row>}
      </Group>
    </>
  );
}

/** b2 G6 (owner 20.12.2026): which of the meeting's agents may join its outside link, and when they join by themselves. */
function OutsideRows(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const agents = visibleMemberRows(chat).members.map((member) => member.memberId);
  const allowed = chat.settings.outsideAgents;
  const choose = (id: string, on: boolean) => {
    const next = (allowed ?? agents).filter((one) => one !== id).concat(on ? [id] : []);
    void setOutsideAgents(chat, agents.every((one) => next.includes(one)) ? null : next); // all of them again: no list
  };
  const zone = dayZone.value;
  const at = chat.settings.outsideAt !== undefined ? wallOf(chat.settings.outsideAt, zone) : undefined;
  return (
    <>
      {agents.map((id) => (
        <Row key={id} label={agentName(id)} hint="May join the meeting link">
          <Toggle label={`${agentName(id)} may join the meeting link`} checked={!allowed || allowed.includes(id)} onChange={(on) => choose(id, on)} />
        </Row>
      ))}
      {agents.length > 0 && (
        <Row label="Agents join by themselves" hint="At this time the agents allowed join the meeting link">
          <input type="datetime-local" class="facts-time" aria-label="Agents join at" value={at ? `${at.date}T${hhmm(at.minutes)}` : ''}
            onChange={(event) => {
              const [date, time] = event.currentTarget.value.split('T');
              const minute = time ? minuteOf(time.slice(0, 5)) : undefined;
              void setOutsideAt(chat, date && minute !== undefined ? wallTime(date, minute, zone) : null);
            }} />
        </Row>
      )}
    </>
  );
}
