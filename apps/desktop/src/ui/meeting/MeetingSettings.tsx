// A meeting's own settings (owner 18.12.2026: "Ich brauche Einstellungen direkt bei dem jeweiligen Raum"): its name,
// time, image and notifications, its own link on Google Meet, Teams or Zoom, who is in it – people and AI agents –, its guest
// link, archive and delete. The gear on the meeting's card and in the meeting's header open it by its address (lib/router.ts `settings`), so one Back, Escape or ×
// shows the list or the meeting again, and a page opened from here comes back here.
// Owns: these rows. Never: stores anything itself (chat/chat-actions.ts, chat/details/Members.tsx, MeetingGuests.tsx), or the
// person's own Teams, Zoom and Google Meet addresses (settings/MeetingsPage.tsx).

import { useEffect, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSettings, ConversationSummary, GuestAccess } from '../../shared/model/chat.ts';
import { isMeeting, isRestricted, whenOf, type MeetingWhen } from '../../shared/model/meeting.ts';
import { meetingLink } from '../../shared/model/outside-meeting.ts';
import { hangUp, inCallHere } from '../chat/call/CallHeader.tsx';
import { archive, changeImage, remove, rename, setEveryone, setMuted, setOutsideAgents, setOutsideLink } from '../chat/chat-actions.ts';
import { Members, visibleMemberRows } from '../chat/details/Members.tsx';
import { Panel } from '../lib/panel.tsx';
import { openExternal } from '../lib/platform.ts';
import { closeMeetingSettings, leaveGone, route, showsChat } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { agentName, conversationMap, ensureConversation } from '../lib/store.ts';
import { ActionButton, Group, Row, Segmented, TextField, Toggle } from '../settings/controls.tsx';
import { chooseGuests, guestAccess } from './guest-host.ts';
import { lengthOptions, meetingTimeText, timeDraft, whenFromInput } from './meeting-time.ts';
import { canInvite, inviteTo, meetingName, openMeeting, runningMeeting } from './open-meeting.ts';
import { RoomControls } from './RoomControls.tsx';

export function MeetingSettings(props: { conversationId: string; raiseOn?: object }) {
  const { conversationId } = props;
  const chat = conversationMap.value.get(conversationId);
  const missing = !chat;
  useEffect(() => { if (missing) void ensureConversation(conversationId).catch(() => undefined); }, [conversationId, missing]);
  return (
    <Panel open raiseOn={props.raiseOn} onClose={closeMeetingSettings} title="Meeting settings" class="meeting-settings">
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
  if (route.peek().view === 'meeting') leaveGone({ view: 'calls' }, showsChat(conversationId));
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
        <TimeRow key={chat.id} chat={chat} />
        {editable && <Row label="Image"><ActionButton label="Change" onClick={() => void changeImage(chat)} /></Row>}
        {editable && (
          <Row label="Notifications" hint="New messages in this meeting's chat">
            <Toggle label="Notifications" checked={chat.settings.notifications !== 'off'} onChange={(on) => void setMuted(chat, !on)} />
          </Row>
        )}
        {(editable || outsideLink) && (
          <Row label="Outside meeting" hint={restricted ? 'Opens in that app. People there are not connected to this call' : zoom ? 'Calls here join this Zoom meeting. Press “Finish joining” in the call.' : 'Google Meet, Teams, Zoom, Riverside or another web meeting. Calls here join it.'}>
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
      <RoomControls key={chat.id} chat={chat} />
      <Members chat={chat} rows={visibleMemberRows(chat)} heading={restricted ? 'Invited people and AI agents' : 'People and AI agents'} />
      <Group>
        {can('chats.archive') && <Row label="Archive meeting"><ActionButton label="Archive" onClick={() => void archive(chat, gone)} /></Row>}
        {can('chats.delete') && <Row label="Delete meeting"><ActionButton label="Delete" class="danger" onClick={() => void remove(chat, gone)} /></Row>}
      </Group>
    </>
  );
}

/** The meeting's start and end: shown to everyone who has one, set, moved and removed by whoever may change the meeting. */
function TimeRow({ chat }: { chat: ConversationSummary }) {
  // In a member's view HUMAN_ID is themselves, for both createdBy and the member list.
  const method = can('chats.update') ? 'chats.update' : 'meetings.reschedule';
  const editable = method === 'chats.update' || (can('meetings.reschedule') && chat.createdBy === HUMAN_ID
    && chat.members.some((member) => member.memberId === HUMAN_ID && member.leftAt === undefined));
  const when = whenOf(chat.settings.when);
  const [draft, setDraft] = useState<{ start: string; minutes: number } | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  if (!editable && !when) return null;
  const change = (start: string, minutes: number) => { setDraft({ start, minutes }); setProblem(''); };
  const close = () => { setDraft(null); setProblem(''); };
  const save = async (next: MeetingWhen | null) => {
    setBusy(true);
    try {
      await rpc.call(method, { id: chat.id, ...(chat.chatRef ? { chatRef: chat.chatRef } : {}), when: next });
      close();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Time not saved');
    }
    setBusy(false);
  };
  const submit = () => {
    const next = draft && whenFromInput(draft.start, draft.minutes);
    if (next) void save(next);
    else setProblem('Enter a start time');
  };
  return (
    <>
      <Row label="Time" hint={when ? meetingTimeText(when, Date.now()) : 'No time set'}>
        {editable && !draft && <ActionButton label={when ? 'Change' : 'Set time'} onClick={() => { setProblem(''); setDraft(timeDraft(when, Date.now())); }} />}
        {editable && !draft && when && <ActionButton label="Remove" busy={busy} onClick={() => void save(null)} />}
      </Row>
      {editable && draft && (
        <form class="meeting-time-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <input class="input" type="datetime-local" aria-label="Start" value={draft.start} onInput={(event) => change(event.currentTarget.value, draft.minutes)} />
          <select class="input" aria-label="Length" value={String(draft.minutes)} onChange={(event) => change(draft.start, Number(event.currentTarget.value))}>
            {lengthOptions(draft.minutes).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <button type="button" class="button secondary small" onClick={close}>Cancel</button>
          <button type="submit" class="button primary small" disabled={busy}>Save</button>
        </form>
      )}
      {problem && <p class="new-meeting-problem meeting-time-problem" role="alert">{problem}</p>}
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
