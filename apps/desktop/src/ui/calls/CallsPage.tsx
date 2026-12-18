// Owns: the Meetings list, history and header. Never: stores calls or starts audio itself.
// A room opens its meeting. A history entry opens its chat at the newest call.
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { LiveCall } from '../../shared/model/call.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { HeaderProps } from '../lib/header.tsx';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { AgentAvatar, askText, Avatar, Icon, IconButton } from '../lib/ui.tsx';
import { ChatFace, chatSubtitle, chatTitle } from '../lib/chat-face.tsx';
import { conversationMap, conversations, isMobile, route, upsertChat } from '../lib/store.ts';
import { focusMessage } from '../lib/shell-state.ts';
import { toastError } from '../lib/toasts.ts';
import { DESTINATIONS } from '../lib/vocab.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { inCallHere, joinRoom } from '../chat/call/CallHeader.tsx';
import { inCallOpen, startScoped } from './call-live-store.ts';
import { roomLine, whoIsIn } from '../meeting/meeting-model.ts';
import { tileKey } from '../chat/call/people-call.ts';
import { canInvite, isRoom, meetingName, openMeeting, runningMeeting } from '../meeting/open-meeting.ts';
import { MeetingSettings } from '../meeting/MeetingSettings.tsx';
import { CallSheet } from './CallSheet.tsx';
import { Face as AgentFace } from './Roster.tsx';
import { callSections, notCalledYet, roomList, type CallEntry } from './calls-list-model.ts';
import { callsSeenAt, loadCalls, markCallsSeen, recentCalls, recentNote } from './calls-list-store.ts';
import { useNow } from './InCall.tsx';
import { acceptRing } from './IncomingCall.tsx';

/** The header's search (its field takes the title's place) and whether the New call sheet is open. */
const search = signal({ open: false, query: '' });
const newCall = signal(false);

/** The Calls header: "Calls", the search and New call (the side zone's row on a computer, the top row on a phone). */
export function callsListHeader(): HeaderProps {
  const state = search.value;
  return {
    title: DESTINATIONS.calls,
    search: {
      label: 'Search calls', placeholder: 'Name of a chat', open: state.open, query: state.query,
      onQuery: (query) => { search.value = { ...search.peek(), query }; },
      onOpenChange: (open) => { search.value = { ...search.peek(), open, ...(open ? {} : { query: '' }) }; },
    },
    cells: [
      { id: 'new-call', icon: 'phone-plus', label: 'New call', class: 'calls-new', onClick: () => { newCall.value = true; } },
    ],
  };
}

/** Opens a chat at its newest call: in the Calls route (the list stays on a computer; Back returns here on a phone). */
function openEntry(conversationId: string, itemId: string | undefined): void {
  if (itemId) focusMessage.value = { conversationId, messageId: itemId };
  navigate({ view: 'calls', chat: conversationId });
}

/** Calls the chat again – the call sheet's main button's path (this device talks in that chat's call). */
function callAgain(conversationId: string): void {
  if (isRoom(conversationId)) { openMeeting(conversationId, { join: true }); return; } // 3.1.184: a room meets on its own screen
  void startScoped({ conversationId }).catch((error: unknown) => toastError(error, 'Call not started'));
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

/** The trail: Join or Open while the call runs, Accept while it rings, else call again. */
function Trail(props: { entry: CallEntry; live: LiveCall | undefined; title: string }) {
  const { entry, live } = props;
  const id = entry.conversationId;
  if (entry.state === 'ringing' && live?.state === 'ringing') {
    return <button type="button" class="calls-pill accept" onClick={() => acceptRing(live)}><Icon name="phone" size={16} /> Accept</button>;
  }
  if (entry.state === 'running') {
    if (inCallHere(id)) return <button type="button" class="calls-pill join" onClick={() => { inCallOpen.value = entry.last.callId; openEntry(id, entry.last.itemId); }}><Icon name="phone" size={16} /> Open</button>;
    const join = () => { void joinRoom(id, live?.callId ?? entry.last.callId); };
    return <button type="button" class="calls-pill join" onClick={join}><Icon name="phone" size={16} /> Join</button>;
  }
  return (
    <button type="button" class="calls-again" aria-label={`Call ${props.title} again`} title="Call again" onClick={() => callAgain(id)}>
      <Icon name="phone" size={21} />
    </button>
  );
}

function Entry(props: { entry: CallEntry; selected: boolean }) {
  const { entry, selected } = props;
  const chat = conversationMap.value.get(entry.conversationId);
  const title = chat ? chatTitle(chat) : entry.last.title || 'Call';
  const live = liveCalls.value.find((call) => call.conversationId === entry.conversationId);
  const devices = !isMobile.value && entry.state === 'running' ? entry.last.devices ?? live?.device : undefined;
  const tone = entry.state === 'missed' ? ' missed' : entry.state === 'running' || entry.state === 'ringing' ? ' live' : '';
  return (
    <li class={`calls-entry ${entry.variant}${selected ? ' selected' : ''}${entry.unseen ? ' unseen' : ''}`} data-chat={entry.conversationId} data-state={entry.state}>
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
      <Trail entry={entry} live={live} title={title} />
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

/** A meeting's card: how many are in it now, their faces, and Join (or Open where this device is in). */
function Room(props: { chat: ConversationSummary }) {
  const { chat } = props;
  const title = meetingName(chat);
  const who = whoIsIn(runningMeeting(chat.id).members, tileKey);
  const joined = inCallHere(chat.id);
  return (
    <li class={`meeting-card${who.length ? ' live' : ''}`} data-chat={chat.id}>
      <button type="button" class="meeting-card-open" onClick={() => openMeeting(chat.id)}>
        <span class="calls-face"><ChatFace chat={chat} size={40} /></span>
        <span class="calls-words">
          <span class="calls-name"><span class="calls-title">{title}</span>{chat.unread > 0 && <span class="calls-count"> · {chat.unread} unread</span>}</span>
          <span class="meeting-card-line tabular">{roomLine(who.length)}</span>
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
        {canInvite() && chat.settings.guests !== 'off' && <button type="button" class="meeting-invite" aria-label={`Invite guests to ${title}`} title="Make a guest link: no app or account needed" onClick={() => openMeeting(chat.id, { invite: true })}>Invite</button>}
        <button type="button" class="calls-pill join" aria-label={`${joined ? 'Open' : 'Join'} ${title}`} onClick={() => openMeeting(chat.id, { join: !joined })}>{joined ? 'Open' : 'Join'}</button>
      </span>
    </li>
  );
}

async function createRoom(): Promise<void> {
  const title = await askText({ title: 'New meeting', label: 'Meeting name', confirmLabel: 'Create' });
  if (!title) return;
  try {
    // room is accepted by the runtime's chats.create; keep the existing chat as its one data home.
    const params = { title, agentIds: [] as string[], room: true };
    const chat = await rpc.call('chats.create', params);
    const summary = await rpc.call('chats.get', { id: chat.id }).catch(() => null);
    if (summary) upsertChat(summary);
    openMeeting(chat.id);
  } catch (error) { toastError(error, 'Meeting could not be created'); }
}

/** The list beside this empty pane already has New meeting. */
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
  const sections = callSections(calls ?? [], (id) => chats.get(id), now, { seenAt, query, title: (id, call) => nameOf(id, call.title), rooms });
  const empty = calls !== null && !sections.length && !others.length && !rooms.length;
  return (
    <div class="calls-page">
      <div class="calls-scroll">
        {calls === null ? <p class="muted calls-note">Loading…</p> : recentNote.value && <p class="muted calls-note" role="status">{recentNote.value}</p>}
        <section class="calls-section meetings" aria-label="Meetings">
          <h3 class="calls-day">Meetings <button type="button" class="meeting-new" onClick={() => { void createRoom(); }}>+ New meeting</button></h3>
          <ul class="calls-list">{rooms.map((chat) => <Room key={chat.id} chat={chat} />)}</ul>
        </section>
        {empty && (query ? <p class="muted calls-note">No calls with “{query}”</p> : (
          <div class="calls-empty">
            <span class="calls-empty-disc"><Icon name="phone" size={30} /></span>
            <strong>No calls yet</strong>
            <p class="muted">Tap the phone in any chat to call. Every call shows up here.</p>
          </div>
        ))}
        {sections.map((section) => (
          <section key={section.title} class="calls-section compact" aria-label={section.title}>
            <h3 class="calls-day">{section.title}</h3>
            <ul class="calls-list">{section.entries.map((entry) => <Entry key={entry.conversationId} entry={entry} selected={selectedChat === entry.conversationId} />)}</ul>
          </section>
        ))}
        {!!others.length && (
          <section class="calls-section compact" aria-label="Start a call">
            <h3 class="calls-day">Start a call</h3>
            <ul class="calls-list">{others.map((chat) => <Uncalled key={chat.id} chat={chat} />)}</ul>
          </section>
        )}
      </div>
      {current.view === 'calls' && current.settings && <MeetingSettings key={current.settings} conversationId={current.settings} />}
      <CallSheet open={newCall.value} onClose={() => { newCall.value = false; }} wholeSystem />
    </div>
  );
}
