// Guests of a meeting: its link on the meeting's card, the invite sheet (who may come in, the link), who asks to come in, and
// the live chat with them beside the team's. The status line asks too while another page is open.
// Owns: that markup. Never: the link or who is in (guest-host.ts), the team's chat (ChatView.tsx).

import { useEffect, useRef } from 'preact/hooks';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { SheetFrame } from '../calls/CallSheet.tsx';
import { inCallHere } from '../chat/call/CallHeader.tsx';
import { Avatar } from '../lib/avatar.tsx';
import { navigate, route } from '../lib/router.ts';
import { conversationMap } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { Segmented } from '../settings/controls.tsx';
import { NOTICE_PRIORITY, type Notice } from '../shell/notices.ts';
import { admitGuest, chooseGuests, declineGuest, endGuests, guestAccess, guestKey, guestRoom, guestsAsking, sawGuestLines, sayToGuests, startGuests } from './guest-host.ts';
import { MAX_GUEST_TEXT } from './guest-link.ts';
import { awayAsk } from './guest-asks.ts';
import { GUEST_HINT, guestChoices } from './MeetingSettings.tsx';
import { canInvite, joinMeeting, meetingName, openMeeting, runningMeeting } from './open-meeting.ts';
import { roomDoor, useRoomTopics } from './room-topics.ts';
import { LiveChat } from './stage.ts';

async function copyLink(link: string): Promise<void> {
  try { await navigator.clipboard.writeText(link); pushToast({ title: 'Link copied' }, 3000); } catch { pushToast({ title: 'Not copied. Press Copy link again.' }); }
}

const guestLinkOf = (chat: ConversationSummary): boolean => !chat.settings.outsideLink && canInvite() && guestAccess(chat.id) !== 'off';
const CopyLink = (props: { chat: ConversationSummary; busy?: boolean; copy: () => Promise<void> }) => (
  <button type="button" class="meeting-invite" aria-label={`Copy the link to ${meetingName(props.chat)}`} disabled={props.busy} onClick={() => void props.copy()}>Copy link</button>
);

/** Beside Invite and Join on the card: the meeting's one guest link, copied with one press. The first press makes it, not looking
 *  at the page: from then on this PC answers it. A meeting with its own link has Copy link in that link's row. */
export function CopyGuestLink(props: { chat: ConversationSummary }) {
  const { chat } = props;
  if (!guestLinkOf(chat)) return null;
  const copy = async (): Promise<void> => {
    await startGuests(chat.id);
    const made = guestRoom(chat.id).link;
    if (made) await copyLink(made);
  };
  return <CopyLink chat={chat} busy={guestRoom(chat.id).busy} copy={copy} />;
}

/** The link in a row of its own at the card's end: a meeting's own one (Google Meet, Teams, Zoom) always, the guest link once it is made. */
export function MeetingLink(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const own = chat.settings.outsideLink;
  const room = guestRoom(chat.id);
  const shown = own ?? (guestLinkOf(chat) ? room.link || (room.busy ? 'Making the link…' : '') : '');
  const note = own || !guestLinkOf(chat) ? '' : room.status || (room.link && 'Works while Autark is open on this PC.');
  if (!shown && !note) return null;
  return (
    <span class="meeting-link">
      <span class="meeting-link-words">
        {shown && <span class="meeting-link-url">{shown}</span>}
        {note && <small role="status">{note}</small>}
      </span>
      {own && <CopyLink chat={chat} copy={() => copyLink(own)} />}
    </span>
  );
}

/** Lets a guest in, and joins the meeting first when this device is not in it: guests are never in there alone. */
export function letIn(conversationId: string, id: string): void {
  const away = awayAsk(id);
  if (away?.live) return admitGuest(conversationId, id); // somebody is in there with the guest
  const chat = conversationMap.peek().get(conversationId);
  const { callId } = runningMeeting(conversationId);
  const joined = inCallHere(conversationId);
  if (!joined && (!chat || roomDoor(chat, callId, useRoomTopics()) !== 'Join')) {
    openMeeting(conversationId);
    pushToast({ title: 'Join the meeting before letting guests in.' });
    return;
  }
  // another PC holds the link and is not in the meeting: the answer waits there
  if (away && joined) pushToast({ title: ` comes in once the meeting is open on the PC that has the link.` });
  admitGuest(conversationId, id);
  if (!joined) void joinMeeting(conversationId, callId).catch((error: unknown) => toastError(error, 'Meeting not joined'));
}

export function GuestSheet(props: { conversationId: string; open: boolean; onClose(): void }) {
  const { conversationId, open } = props;
  const chat = conversationMap.value.get(conversationId);
  const room = guestRoom(conversationId);
  const access = guestAccess(conversationId);
  const allowed = access !== 'off';
  // opening it is asking for a link: it is there at once
  useEffect(() => { if (open && allowed) void startGuests(conversationId); }, [open, allowed, conversationId]);
  const field = useRef<HTMLInputElement>(null);
  return (
    <SheetFrame open={open} onClose={props.onClose} label="Invite guests">
      <header class="call-sheet-head">
        <strong>Invite guests</strong>
        <button type="button" class="icon-button small" aria-label="Close" onClick={props.onClose}><Icon name="x" size={16} /></button>
      </header>
      <div class="guest-sheet">
        {chat && <Segmented label="Guests" value={access} options={guestChoices(chat.settings)} onChange={(value) => chooseGuests(chat, value)} />}
        <p class="call-sheet-note">{GUEST_HINT[access]}</p>
        {allowed && (room.hosting ? (
          <>
            <div class="guest-sheet-link">
              <input ref={field} class="input" aria-label="Guest link" readOnly value={room.link} placeholder="Making the link…" onFocus={() => field.current?.select()} />
              <button type="button" class="button primary" disabled={!room.link} onClick={() => void copyLink(room.link)}>Copy link</button>
            </div>
            <p class="call-sheet-note">
              They need only a browser. The link stays the same and works while Autark is open on this PC.{' '}
              <button type="button" class="button ghost small" disabled={!room.link} onClick={() => void endGuests(conversationId)}>End link</button>
            </p>
          </>
        ) : <button type="button" class="button primary" onClick={() => void startGuests(conversationId)}>New link</button>)}
        {room.status && <p class="call-sheet-note" role="status">{room.status}</p>}
      </div>
    </SheetFrame>
  );
}

/** Guests who ask to come in, over the controls like a knocking agent. */
export function GuestAsks(props: { conversationId: string }) {
  return (
    <>
      {guestsAsking.value.filter((guest) => guest.conversationId === props.conversationId).map((guest) => (
        <div key={guest.id} class="call-knock" role="group" aria-label={`${guest.name} (guest) wants to join`} data-guest={guest.id}>
          <Avatar name={guest.name} seed={guestKey(guest.id)} size={28} />
          <span class="call-knock-text"><strong>{guest.name}</strong> (guest) wants to join</span>
          <span class="call-knock-actions">
            <button type="button" class="button primary small" onClick={() => letIn(props.conversationId, guest.id)}>Let in</button>
            <button type="button" class="button ghost small" onClick={() => declineGuest(props.conversationId, guest.id)}>Decline</button>
          </span>
        </div>
      ))}
    </>
  );
}

/** Team or Guests: two chats, so nobody writes to guests by mistake. */
export function ChatTabs(props: { value: 'team' | 'guests'; unseen: boolean; onChange(value: 'team' | 'guests'): void }) {
  return <Segmented label="Chat with" value={props.value} options={[{ value: 'team', label: 'Team' }, { value: 'guests', label: props.unseen ? 'Guests •' : 'Guests' }]} onChange={props.onChange} />;
}

export function GuestChat(props: { conversationId: string }) {
  const { conversationId } = props;
  const room = guestRoom(conversationId);
  useEffect(() => sawGuestLines(conversationId), [conversationId, room.lines.at(-1)?.key]);
  return (
    <LiveChat
      lines={room.lines} max={MAX_GUEST_TEXT} disabled={!room.inside.length}
      empty={room.inside.length ? 'Everyone in the call can read this, guests too. It is gone when the call ends.' : 'No guest is here yet'}
      send={(text) => sayToGuests(conversationId, text)}
    />
  );
}

/** "Ann wants to join Standup" in the status line while that meeting is not on the screen. */
export function guestNotices(): Notice[] {
  const at = route.value;
  return guestsAsking.value.filter((guest) => !(at.view === 'meeting' && at.chat === guest.conversationId && !at.messages)).map((guest) => {
    const chat = conversationMap.value.get(guest.conversationId);
    return {
      id: `guest:${guest.id}`, tone: 'info' as const, priority: NOTICE_PRIORITY.voice, text: `${guest.name} (guest) wants to join ${chat ? meetingName(chat) : 'your meeting'}`,
      actions: [
        { label: 'Let in', primary: true, run: () => { letIn(guest.conversationId, guest.id); navigate({ view: 'meeting', chat: guest.conversationId }); } },
        { label: 'Decline', run: () => declineGuest(guest.conversationId, guest.id) },
      ],
    };
  });
}
