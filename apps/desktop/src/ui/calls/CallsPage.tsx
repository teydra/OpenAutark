// Owns: the Meetings list, history and header. Never: stores calls or starts audio itself.
// Meetings in two groups by who can see them: the company's on top, yours (only invited people) below; in each the ones with a time first; then New call. A meeting opens its screen, or the outside link it has. A history entry opens its chat at the newest call. 1.1.33: Edit above
// the history takes entries out of it (calls-list-delete.ts); a right click or a long press on an entry does the same.
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { LiveCall } from '../../shared/model/call.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isRestricted, type MeetingAccess, type UpcomingMeeting } from '../../shared/model/meeting.ts';
import type { HeaderProps } from '../lib/header.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { AgentAvatar, Avatar, Icon, IconButton, Spinner } from '../lib/ui.tsx';
import { ChatFace, chatSubtitle, chatTitle } from '../lib/chat-face.tsx';
import { conversationMap, conversations, isMobile, route } from '../lib/store.ts';
import { focusMessage } from '../lib/shell-state.ts';
import { toastError } from '../lib/toasts.ts';
import { DESTINATIONS } from '../lib/vocab.ts';
import { callLost } from '../chat/call/call-away.ts';
import { callLinkLost } from '../chat/call/call-link.ts';
import { liveCalls, offeredCalls } from '../chat/call/call-notices.ts';
import { inCallHere, joinRoom } from '../chat/call/CallHeader.tsx';
import { startOnce } from '../chat/call/start-turn.ts';
import { demo, inCallOpen, startScoped } from './call-live-store.ts';
import { roomLine, whoIsIn } from '../meeting/meeting-model.ts';
import { tileKey } from '../chat/call/people-call.ts';
import { canInvite, isRoom, meetingName, openMeeting, runningMeeting } from '../meeting/open-meeting.ts';
import { RoomEntryButton, RoomOffer } from '../meeting/RoomOffers.tsx';
import { MeetingSettings } from '../meeting/MeetingSettings.tsx';
import { stillAhead, upcomingKey, upcomingLine } from '../meeting/meeting-time.ts';
import { newMeeting, NewMeeting } from '../meeting/NewMeeting.tsx';
import { CopyGuestLink, MeetingLink } from '../meeting/MeetingGuests.tsx';
import { OutsideLink } from '../meeting/OutsideLink.tsx';
import { CallSheet } from './CallSheet.tsx';
import { Face as AgentFace } from './Roster.tsx';
import { canDelete, clearList, deleteEntry, entryMenu } from './calls-list-delete.ts';
import { callSections, entryTrail, notCalledYet, roomList, type CallEntry } from './calls-list-model.ts';
import { callsSeenAt, loadCalls, markCallsSeen, recentCalls, recentNote } from './calls-list-store.ts';
import { useNow } from './InCall.tsx';
import { acceptRing } from './IncomingCall.tsx';

/** The header's search (its field takes the title's place) and whether the New call sheet is open. */
const search = signal({ open: false, query: '' });
const newCall = signal(false);

/** The Meetings header: its name and the search (the side zone's row on a computer, the top row on a phone). New call stands in the page. */
export function callsListHeader(): HeaderProps {
  const state = search.value;
  return {
    title: DESTINATIONS.calls,
    search: {
      label: 'Search calls', placeholder: 'Name of a chat', open: state.open, query: state.query,
      onQuery: (query) => { search.value = { ...search.peek(), query }; },
      onOpenChange: (open) => { search.value = { ...search.peek(), open, ...(open ? {} : { query: '' }) }; },
    },
  };
}

/** Opens a chat at its newest call: in the Calls route (the list stays on a computer; Back returns here on a phone). */
function openEntry(conversationId: string, itemId: string | undefined): void {
  if (itemId) focusMessage.value = { conversationId, messageId: itemId };
  navigate({ view: 'calls', chat: conversationId });
}

/** Calls the chat again – the call sheet's main button's path (this device talks in that chat's call). */
function callAgain(conversationId: string): void {
  if (isRoom(conversationId)) { openMeeting(conversationId); return; } // 3.1.184: a meeting has its own screen
  void startOnce(conversationId, () => startScoped({ conversationId }).then(() => undefined)).catch((error: unknown) => toastError(error, 'Call not started'));
}

/** The entry's face: a 1:1 its partner, a bar two of its members overlapping, a chat this device does not hold its name. */
function Face(props: { chat: ConversationSummary | undefined; bar: boolean; title: string }) {
  const { chat } = props;
  if (!chat) return <span class="calls-face"><Avatar name={props.title} seed={props.title} size={36} /></span>;
  const members = chat.members.filter((member) => !member.leftAt && member.memberId !== HUMAN_ID).slice(0, 2);
  if (!props.bar || members.length < 2 || chat.settings.image) return <span class="calls-face"><ChatFace chat={chat} size={36} /></span>;
  return (
    <span class="calls-face pair" aria-hidden="true">
      {members.map((member) => <AgentAvatar key={member.memberId} agentId={member.memberId} size={24} />)}
    </span>
  );
}

/** The entry's end, by calls-list-model.ts entryTrail (the demo's call is in no list, so it is offered as it is). */
function Trail(props: { entry: CallEntry; live: LiveCall | undefined; title: string; editing: boolean }) {
  const { entry, live } = props;
  const id = entry.conversationId;
  const offered = !!demo || offeredCalls.value.some((call) => call.conversationId === id && call.state === 'running');
  const trail = entryTrail(entry.state, { rings: live?.state === 'ringing', here: inCallHere(id), offered, editing: props.editing, deletable: canDelete(entry) });
  if (trail === 'none') return null;
  if (trail === 'accept' && live) {
    return <button type="button" class="calls-pill accept" onClick={() => acceptRing(live)}><Icon name="phone" size={16} /> Accept</button>;
  }
  if (trail === 'open') {
    return <button type="button" class="calls-pill join" onClick={() => { inCallOpen.value = entry.last.callId; openEntry(id, entry.last.itemId); }}><Icon name="phone" size={16} /> Open</button>;
  }
  if (trail === 'join') {
    if (isRoom(id)) return <button type="button" class="calls-pill join" onClick={() => openMeeting(id)}>Open</button>;
    const join = () => { void startOnce(id, () => joinRoom(id, live?.callId ?? entry.last.callId)); };
    return <button type="button" class="calls-pill join" onClick={join}><Icon name="phone" size={16} /> Join</button>;
  }
  if (trail === 'delete') {
    return (
      <button type="button" class="calls-again calls-delete" aria-label={`Delete ${props.title} from this list`} title="Delete from this list" onClick={() => { void deleteEntry(entry, props.title); }}>
        <Icon name="trash" size={20} />
      </button>
    );
  }
  return (
    <button type="button" class="calls-again" aria-label={`Call ${props.title} again`} title="Call again" onClick={() => callAgain(id)}>
      <Icon name="phone" size={21} />
    </button>
  );
}

function Entry(props: { entry: CallEntry; selected: boolean; editing: boolean }) {
  const { entry, selected } = props;
  const chat = conversationMap.value.get(entry.conversationId);
  const title = chat ? chatTitle(chat) : entry.last.title || 'Call';
  const live = liveCalls.value.find((call) => call.conversationId === entry.conversationId);
  const lost = entry.state === 'running' && entry.lost; // its line says Connection lost: no live dot, no device
  const devices = !isMobile.value && entry.state === 'running' && !lost ? entry.last.devices ?? live?.device : undefined;
  const menu = useContextMenu(() => entryMenu(entry, title));
  const tone = entry.state === 'missed' ? ' missed' : (entry.state === 'running' && !lost) || entry.state === 'ringing' ? ' live' : '';
  return (
    <li class={`calls-entry ${entry.variant}${selected ? ' selected' : ''}${entry.unseen ? ' unseen' : ''}`} data-chat={entry.conversationId} data-state={entry.state} {...menu}>
      <button type="button" class="calls-open" aria-current={selected ? 'true' : undefined} onClick={() => openEntry(entry.conversationId, entry.last.itemId)}>
        <Face chat={chat} bar={entry.variant === 'bar'} title={title} />
        <span class="calls-words">
          <span class="calls-name"><span class="calls-title">{title}</span>{entry.count > 1 && <span class="calls-count"> · {entry.count}</span>}</span>
          <span class={`calls-line tabular${tone}`}>
            {tone === ' live' ? <span class="call-pill-dot" aria-hidden="true" /> : <Icon name={entry.incoming ? 'phone-incoming' : 'phone-outgoing'} size={14} />}
            <span>{entry.line}{devices ? ` · on ${devices}` : ''}</span>
          </span>
        </span>
      </button>
      <Trail entry={entry} live={live} title={title} editing={props.editing} />
    </li>
  );
}

/** A 1:1 nobody called yet: its face, name and role, and the call button. */
function Uncalled(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const title = chatTitle(chat);
  return (
    <li class="calls-entry row uncalled" data-chat={chat.id}>
      <button type="button" class="calls-open" onClick={() => openEntry(chat.id, undefined)}>
        <span class="calls-face"><ChatFace chat={chat} size={36} /></span>
        <span class="calls-words">
          <span class="calls-name"><span class="calls-title">{title}</span></span>
          <span class="calls-line">{chatSubtitle(chat)}</span>
        </span>
      </button>
      <button type="button" class="calls-again" aria-label={`Call ${title}`} title="Call" onClick={() => callAgain(chat.id)}><Icon name="phone" size={21} /></button>
    </li>
  );
}

/** A meeting's card: its time, how many are in it now, their faces, and Join (or Open where this device is in). */
function Room(props: { chat: ConversationSummary; time?: string }) {
  const { chat } = props;
  const title = meetingName(chat);
  const { callId, members } = runningMeeting(chat.id);
  const who = whoIsIn(members, tileKey);
  const joined = inCallHere(chat.id);
  return (
    <li class={`meeting-card${who.length ? ' live' : ''}`} data-chat={chat.id}>
      <button type="button" class="meeting-card-open" onClick={() => openMeeting(chat.id)}>
        <span class="calls-face"><ChatFace chat={chat} size={40} /></span>
        <span class="calls-words">
          <span class="calls-name"><span class="calls-title">{title}</span>{chat.unread > 0 && <span class="calls-count"> · {chat.unread} unread</span>}</span>
          {props.time && <span class="meeting-card-line tabular">{props.time}</span>}
          {(who.length > 0 || !props.time) && <span class="meeting-card-line tabular">{roomLine(who.length)}</span>}
          {who.length > 0 && (
            <span class="meeting-faces" role="img" aria-label={who.map((one) => one.name).join(', ')} title={who.map((one) => one.name).join(', ')}>
              {who.slice(0, 5).map((one) => (one.kind === 'agent' ? <AgentFace key={one.id} agentId={one.id} name={one.name} size={22} />
                : <Avatar key={one.id} name={one.name} seed={one.id} size={22} />))}
            </span>
          )}
        </span>
      </button>
      <IconButton icon="gear-six" label={`Settings for ${title}`} class="meeting-card-settings" onClick={() => navigate({ view: 'calls', settings: chat.id })} />
      <span class="meeting-card-actions">
        <OutsideLink chat={chat} short />
        <CopyGuestLink chat={chat} />
        {canInvite() && chat.settings.guests !== 'off' && <button type="button" class="meeting-invite" aria-label={`Invite guests to ${title}`} title="Make a guest link: no app or account needed" onClick={() => openMeeting(chat.id, { invite: true })}>Invite</button>}
        <RoomEntryButton chat={chat} callId={callId} joined={joined} />
      </span>
      {!joined && <RoomOffer chat={chat} callId={callId} />}
      <MeetingLink chat={chat} />
    </li>
  );
}

/** The meetings with a time that is not over, the running ones first. */
function useUpcoming(now: number, query: string): UpcomingMeeting[] {
  const [result, setResult] = useState<{ key: string; meetings: UpcomingMeeting[] }>();
  const key = upcomingKey(conversations.value); // asked again when a meeting's time, name or presence changes
  const allowed = can('meetings.upcoming');
  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    rpc.call('meetings.upcoming', {}).then((answer) => { if (live) setResult({ key, meetings: answer.meetings }); }, () => { if (live) setResult(undefined); });
    return () => { live = false; };
  }, [key, allowed]);
  return allowed && result?.key === key ? stillAhead(result.meetings, now, query) : [];
}

/** A planned meeting this device holds no chat of yet: its name and time. */
function Planned(props: { meeting: UpcomingMeeting; time: string }) {
  const { meeting } = props;
  return (
    <li class="calls-entry row" data-chat={meeting.meetingId}>
      <button type="button" class="calls-open" onClick={() => openMeeting(meeting.meetingId)}>
        <span class="calls-face"><Avatar name={meeting.title} seed={meeting.meetingId} size={36} /></span>
        <span class="calls-words">
          <span class="calls-name"><span class="calls-title">{meeting.title}</span></span>
          <span class="calls-line tabular">{props.time}</span>
        </span>
      </button>
    </li>
  );
}

const GROUPS: ReadonlyArray<{ access: MeetingAccess; title: string; add: string; first: string; hint: string }> = [
  { access: 'company', title: 'Company', add: 'New company meeting', first: 'Create a company meeting', hint: 'Everyone in the company can join' },
  { access: 'restricted', title: 'Yours', add: 'New private meeting', first: 'Create your own meeting', hint: 'Only people and agents you invite see it' },
];

/** One group: the running meetings first, then the planned ones, then the others. New stands at its heading; an empty group offers its first meeting instead. */
function MeetingGroup(props: { group: (typeof GROUPS)[number]; ahead: UpcomingMeeting[]; rooms: ConversationSummary[]; now: number; searching: boolean }) {
  const { group } = props;
  const ahead = props.ahead.filter((meeting) => meeting.access === group.access);
  const listed = new Set(props.ahead.map((meeting) => meeting.meetingId));
  const rest = props.rooms.filter((chat) => isRestricted(chat.settings) === (group.access === 'restricted') && !listed.has(chat.id));
  const entries: Array<{ id: string; chat?: ConversationSummary; meeting?: UpcomingMeeting }> = [
    ...ahead.map((meeting) => ({ id: meeting.meetingId, chat: conversationMap.value.get(meeting.meetingId), meeting })),
    ...rest.map((chat) => ({ id: chat.id, chat })),
  ];
  const running = (id: string) => Number(runningMeeting(id).members.length > 0);
  entries.sort((a, b) => running(b.id) - running(a.id));
  const none = !entries.length;
  if (none && props.searching) return null; // a search shows only where it found one
  const create = () => { newMeeting.value = { access: group.access }; };
  return (
    <div class="meeting-group">
      <div class="calls-head">
        <h3 class="calls-day">{group.title}</h3>
        {!none && <button type="button" class="calls-edit meeting-add" aria-label={group.add} title={group.add} onClick={create}><Icon name="plus" size={14} /> New</button>}
      </div>
      {none ? (
        <button type="button" class="meeting-first" onClick={create}>
          <span class="meeting-first-disc"><Icon name="plus" size={18} /></span>
          <span class="calls-words"><span class="calls-title">{group.first}</span><span class="calls-line"><span>{group.hint}</span></span></span>
        </button>
      ) : (
        <ul class="calls-list" aria-label={group.title}>
          {entries.map(({ id, chat, meeting }) => {
            const time = meeting && upcomingLine(meeting, props.now);
            return chat ? <Room key={id} chat={chat} time={time} /> : meeting && <Planned key={id} meeting={meeting} time={time ?? ''} />;
          })}
        </ul>
      )}
    </div>
  );
}

/** Beside the history's first day: Edit; while editing, Clear list (not while the search hides a part of it) and Done. */
function EditList(props: { editing: boolean; filtered: boolean; onEdit: (on: boolean) => void }) {
  if (!props.editing) return <button type="button" class="calls-edit" title="Delete calls from this list" onClick={() => props.onEdit(true)}>Edit</button>;
  return (
    <>
      {!props.filtered && <button type="button" class="calls-edit clear" onClick={() => { void clearList(); }}>Clear list</button>}
      <button type="button" class="calls-edit" onClick={() => props.onEdit(false)}>Done</button>
    </>
  );
}

/** The list beside this empty pane already has New for each group. */
export function MeetingsEmpty() {
  return (
    <div class="main-empty meetings-empty">
      <div class="calls-empty">
        <span class="calls-empty-disc"><Icon name="video-camera" size={30} /></span>
        <p class="muted">Join a meeting or start a new one</p>
      </div>
    </div>
  );
}

export function CallsPage() {
  const now = useNow();
  const [seenAt] = useState(() => callsSeenAt.peek()); // bold stays for what was new when the page opened
  const [editing, setEditing] = useState(false);
  const calls = recentCalls.value;
  useEffect(() => { void loadCalls(); }, []);
  useEffect(() => { markCallsSeen(); }, [calls]);
  const query = search.value.query;
  const chats = conversationMap.value;
  const current = route.value;
  const selectedChat = current.view === 'calls' ? current.chat : undefined;
  const nameOf = (id: string, fallback: string) => { const chat = chats.get(id); return chat ? chatTitle(chat) : fallback; };
  const others = notCalledYet(conversations.value, calls ?? [], { query, title: chatTitle });
  const rooms = roomList(conversations.value, { query, title: meetingName });
  const ahead = useUpcoming(now, query);
  const sections = callSections(calls ?? [], (id) => chats.get(id), now, { seenAt, query, title: (id, call) => nameOf(id, call.title), rooms, lost: (callId, record) => (demo ? callLinkLost.value : callLost(callId, record, now)) }); // the demo's call is in no list
  const deletable = sections.some((section) => section.entries.some(canDelete));
  useEffect(() => { if (!deletable) setEditing(false); }, [deletable]); // nothing left to delete: the next call meets no open Edit
  const empty = calls !== null && !sections.length && !others.length && !rooms.length;
  return (
    <div class="calls-page">
      <div class="calls-scroll">
        {calls === null ? <p class="muted calls-note"><Spinner inline label="Loading calls" /></p> : recentNote.value && <p class="muted calls-note" role="status">{recentNote.value}</p>}
        <section class="calls-section meetings" aria-label="Meetings">
          {GROUPS.map((group) => <MeetingGroup key={group.access} group={group} ahead={ahead} rooms={rooms} now={now} searching={!!query.trim()} />)}
          <div class="meeting-actions">
            <button type="button" class="button secondary calls-new" onClick={() => { newCall.value = true; }}>New call</button>
          </div>
        </section>
        {empty && (query ? <p class="muted calls-note">No calls with “{query}”</p> : (
          <div class="calls-empty">
            <span class="calls-empty-disc"><Icon name="phone" size={30} /></span>
            <strong>No calls yet</strong>
            <p class="muted">Tap the phone in any chat to call. Every call shows up here.</p>
          </div>
        ))}
        {sections.map((section, index) => (
          <section key={section.title} class="calls-section compact" aria-label={section.title}>
            <div class="calls-head">
              <h3 class="calls-day">{section.title}</h3>
              {index === 0 && deletable && <EditList editing={editing} filtered={!!query.trim()} onEdit={setEditing} />}
            </div>
            <ul class="calls-list">{section.entries.map((entry) => <Entry key={entry.conversationId} entry={entry} selected={selectedChat === entry.conversationId} editing={editing} />)}</ul>
          </section>
        ))}
        {!!others.length && (
          <section class="calls-section compact" aria-label="Start a call">
            <h3 class="calls-day">Start a call</h3>
            <ul class="calls-list">{others.map((chat) => <Uncalled key={chat.id} chat={chat} />)}</ul>
          </section>
        )}
      </div>
      {current.view === 'calls' && current.settings && <MeetingSettings key={current.settings} conversationId={current.settings} raiseOn={current} />}
      {newMeeting.value && <NewMeeting />}
      <CallSheet open={newCall.value} onClose={() => { newCall.value = false; }} wholeSystem />
    </div>
  );
}
