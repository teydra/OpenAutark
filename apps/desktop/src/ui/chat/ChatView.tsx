// One chat: the chat header (ChatHeader.tsx) as one row over the whole view, under it the chat column
// (the chat's area when open – ChatArea.tsx, its tabs –, message list, the important-question strip – AskStrip.tsx,
// B-078 –, the live bar of who works for the chat – LiveBar.tsx –, under it the card of a step held for the person's
// "Allow once" – HeldStep.tsx –, composer) and the optional details panel –
// content below the header row, so opening either moves no header cell. Shows the lines this device holds at once
// (lib/store.ts – in a phone app its local store, pwa/local-page.ts), loads the newest page on open (not in a phone app) and marks the chat read
// while visible. Chats the list leaves out (agent-only rooms, the To-do chat) are
// fetched on demand. Before the first markRead it captures the person's read cursor (catch-up.ts), so
// the list can show the "New messages" divider.
// 04.12.2026 (owner: a task opens as the normal chat): a task's room is this view too (tasks/TaskChat.tsx – the same
// header, list, ask strip, live bar, composer and details panel; no second layout); ChatPlaceholder is the frame while
// a chat is not there yet or is gone.
// Owns: chat layout, read marking and the catch-up start. Never: message rendering details (MessageList/Item).

import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { chatSpace } from '../../shared/api/workspace-browser.ts';
import { conversationMap, ensureConversation, isMobile, listIsLive, loadMessages, markRead, messagesFor } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { chatAreaOpen, chatPanel, setChatPanel } from '../lib/shell-state.ts';
import { fullView } from '../workspace/full-view.ts';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { Header, type HeaderCell } from '../lib/header.tsx';
import { chatTitle } from '../lib/chat-face.tsx';
import { toastError } from '../lib/toasts.ts';
import { ChatHeader, chatLead } from './ChatHeader.tsx';
import { MessageList } from './MessageList.tsx';
import { Composer } from './Composer.tsx';
import { AskStrip } from './AskStrip.tsx';
import { LiveBar } from './LiveBar.tsx';
import { HeldStep } from './HeldStep.tsx';
import { ChatArea } from './ChatArea.tsx';
import { ChatProfile } from './ChatProfile.tsx';
import { profilePartner } from '../team/profile-model.ts';
import { ChatSidePanel } from './ChatSidePanel.tsx';
import { MeetingBar } from '../meeting/MeetingBar.tsx';
import { captureStart, type CatchUpStart } from './catch-up.ts';
import { useSignal } from '@preact/signals';

/** The chat's frame without a chat: its header's lead (Back) and, in the column, a spinner or why it is not there. */
export function ChatPlaceholder(props: { lead?: HeaderCell; children: ComponentChildren }) {
  return (
    <div class="chat-view">
      <Header zone="main" class="chat-header" lead={props.lead} title="" />
      <div class="chat-body"><div class="chat-column"><div class="chat-missing">{props.children}</div></div></div>
    </div>
  );
}

/** `embedded`: the column only (list and composer) – beside a meeting (meeting/MeetingView.tsx), which has its own head. */
export function ChatView(props: { conversationId: string; embedded?: boolean }) {
  const { conversationId, embedded } = props;
  const chat = conversationMap.value.get(conversationId);
  const list = messagesFor(conversationId);
  const loading = useSignal(true);
  /** True once chats.get said this chat does not exist. */
  const gone = useSignal(false);
  /** Catch-up start: undefined until the chat summary is there, null when there is nothing to catch up on. */
  const start = useSignal<CatchUpStart | null | undefined>(undefined);
  const panel = embedded ? null : chatPanel.value;
  const area = !embedded && chatAreaOpen.value;

  useEffect(() => {
    loading.value = true;
    loadMessages(conversationId)
      .catch((error) => toastError(error, 'Messages could not be loaded'))
      .finally(() => { loading.value = false; });
  }, [conversationId]);

  // Not in the store (hidden from chats.list, or dropped by a reconnect reload): fetch it.
  // A failed fetch (connection lost) is tried again once the connection is back.
  const missing = !chat;
  const online = rpc.status.value === 'open';
  useEffect(() => {
    gone.value = false;
    if (!missing || !online) return;
    let alive = true;
    ensureConversation(conversationId).then((found) => { if (alive) gone.value = !found; }, () => undefined);
    return () => { alive = false; };
  }, [conversationId, missing, online]);

  // Capture the read cursor before the read effect below moves it (effects run in this order).
  useEffect(() => {
    if (chat && start.peek() === undefined) start.value = captureStart(chat);
  }, [conversationId, missing]);

  // Mark read when new messages arrive while the chat is visible – once this connection's PC gave the lines (a phone
  // shows its own copy first, whose seqs may be another PC's: lib/store.ts listIsLive).
  const lastSeq = list.value.length ? list.value[list.value.length - 1].seq : 0;
  const live = !loading.value && listIsLive(conversationId);
  useEffect(() => {
    if (!chat || !lastSeq || !live) return;
    const read = () => { if (chat.unread > 0) void markRead(conversationId).catch(() => undefined); }; // the one door (lib/chat-lines.ts)
    if (document.visibilityState === 'visible') read();
    const shown = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  }, [conversationId, lastSeq, chat?.unread, live]);

  if (!chat && embedded) return <div class="chat-missing">{gone.value ? <EmptyState>This chat is no longer available.</EmptyState> : <Spinner />}</div>;
  if (!chat) return <ChatPlaceholder lead={chatLead()}>{gone.value ? <EmptyState>This chat is no longer available.</EmptyState> : <Spinner />}</ChatPlaceholder>;

  const partner = profilePartner(chat);
  const details = panel === 'details' && !partner;
  const profile = panel === 'profile' && partner;
  const phoneProfile = !!profile && isMobile.value;
  const closePanel = () => setChatPanel(conversationId, null);
  const profilePage = profile && <ChatProfile key={profile.memberId} partner={profile} conversationId={conversationId} onClose={closePanel} />;

  return (
    <div class={`chat-view${details ? ' with-panel' : ''}${phoneProfile ? ' profile-pushed' : ''}`}>
      {!embedded && <ChatHeader chat={chat} inert={phoneProfile} />}
      <div class="chat-body" inert={phoneProfile}>
        <section class={`chat-column${area && fullView.value === chatSpace(conversationId) ? ' area-full' : ''}`} aria-label={chatTitle(chat)}>
          {area && <ChatArea chat={chat} />}
          {!embedded && <MeetingBar conversationId={conversationId} />}
          <MessageList conversationId={conversationId} loading={loading.value && !list.value.length} start={start.value ?? null} />
          <AskStrip conversationId={conversationId} />
          <LiveBar chat={chat} />
          <HeldStep conversationId={conversationId} />
          <Composer chat={chat} />
        </section>
        {details && <ChatSidePanel chat={chat} onClose={closePanel} />}
        {!phoneProfile && profilePage}
      </div>
      {phoneProfile && profilePage}
    </div>
  );
}
