// One chat: the chat header (ChatHeader.tsx) as one row over the whole view, under it the chat column
// (the chat's area when open – ChatArea.tsx, its tabs –, the offer to remove old messages – KeepMessages.tsx –, message list,
// the live bar of who works for the chat – LiveBar.tsx –, under it the card of a step held for the person's
// "Allow once" – HeldStep.tsx –, composer) and the optional details panel –
// content below the header row, so opening either moves no header cell. Shows the lines this device holds at once
// (lib/store.ts – in a phone app its local store, pwa/local-page.ts), loads the newest page on open (not in a phone app) and marks the chat read
// while the person is at it (lib/at-device.ts). Chats the list leaves out (agent-only rooms, the To-do chat) are
// fetched on demand. Before the first markRead it captures the person's read cursor (catch-up.ts), so
// the list can show the "New messages" divider.
// 04.12.2026 (owner: a task opens as the normal chat): a task's room is this view too (tasks/TaskChat.tsx – the same
// header, list, ask strip, live bar, composer and details panel; no second layout); ChatPlaceholder is the frame while
// a chat is not there yet or is gone.
// Owns: chat layout, read marking and the catch-up start. Never: message rendering details (MessageList/Item).

import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { chatSpace } from '../../shared/api/workspace-browser.ts';
import { conversationMap, ensureConversation, listIsLive, loadMessages, markRead, messages, messagesFor } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { readsLocal } from '../lib/local-store.ts';
import { session, sessionConfirmed } from '../lib/session.ts';
import { atDevice } from '../lib/at-device.ts';
import { chatAreaOpen, chatPanel, setChatPanel } from '../lib/shell-state.ts';
import { fullView } from '../workspace/full-view.ts';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { Header, type HeaderCell } from '../lib/header.tsx';
import { chatTitle } from '../lib/chat-face.tsx';
import { toastError } from '../lib/toasts.ts';
import { ChatHeader, chatLead } from './ChatHeader.tsx';
import { OldLinesBar } from './KeepMessages.tsx';
import { MessageList } from './MessageList.tsx';
import { Composer } from './Composer.tsx';
import { LiveBar } from './LiveBar.tsx';
import { HeldStep } from './HeldStep.tsx';
import { PcOff } from './PcOff.tsx';
import { ChatArea } from './ChatArea.tsx';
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
interface ChatProps { conversationId: string; embedded?: boolean }

export function ChatView(props: ChatProps) {
  // A reused number is a new view, including its paging window, read cursor and composer.
  const chat = conversationMap.value.get(props.conversationId);
  return <OpenChat key={chat?.chatRef ?? props.conversationId} {...props} />;
}

function OpenChat(props: ChatProps) {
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
    if (!chat && !readsLocal()) return; // a hidden chat needs its parent before its first page
    let alive = true;
    loading.value = true;
    loadMessages(conversationId)
      .catch((error) => { if (alive && messages.get(conversationId) === list) toastError(error, 'Messages could not be loaded'); })
      .finally(() => { if (alive) loading.value = false; });
    return () => { alive = false; };
  }, [conversationId, !!chat, list]);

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

  // Mark read when new messages arrive while the person is at this chat, else when they are back (lib/at-device.ts) –
  // once this connection's PC gave the lines (a phone shows its own copy first, whose seqs may be another PC's:
  // lib/store.ts listIsLive).
  const lastSeq = list.value.length ? list.value[list.value.length - 1].seq : 0;
  // A phone can show its local lines before the new PC confirms it understands a bound read.
  const connected = !chat?.chatRef || (online && !!session.value?.chatRefs && sessionConfirmed());
  const live = connected && !loading.value && listIsLive(conversationId);
  useEffect(() => {
    if (!chat || !lastSeq || !live) return;
    return atDevice().whenHere(() => { if (chat.unread > 0 && messages.get(conversationId) === list) void markRead(conversationId).catch(() => undefined); }); // the one door (lib/chat-lines.ts)
  }, [conversationId, lastSeq, chat?.unread, live, list]);

  if (!chat) {
    const why = gone.value ? <EmptyState>This chat is no longer available.</EmptyState> : <Spinner />;
    return embedded ? <div class="chat-missing">{why}</div> : <ChatPlaceholder lead={chatLead()}>{why}</ChatPlaceholder>;
  }

  return (
    <div class={`chat-view${panel ? ' with-panel' : ''}`}>
      {!embedded && <ChatHeader chat={chat} />}
      <div class="chat-body">
        <section class={`chat-column${area && fullView.value === chatSpace(conversationId) ? ' area-full' : ''}`} aria-label={chatTitle(chat)}>
          {area && <ChatArea chat={chat} />}
          {!embedded && <MeetingBar conversationId={conversationId} />}
          {!embedded && <OldLinesBar key={conversationId} chat={chat} />}
          <MessageList conversationId={conversationId} loading={loading.value && !list.value.length} start={start.value ?? null} />
          <LiveBar chat={chat} />
          <PcOff chat={chat} />
          <HeldStep conversationId={conversationId} />
          <Composer chat={chat} />
        </section>
        {panel && <ChatSidePanel chat={chat} panel={panel} onClose={() => setChatPanel(conversationId, null)} />}
      </div>
    </div>
  );
}
