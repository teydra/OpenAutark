// One chat: the chat header (ChatHeader.tsx) as one row over the whole view, under it the chat column
// (the chat's area when open – ChatArea.tsx, its tabs –, the offer to remove old messages – KeepMessages.tsx –, message list,
// under it the card of a step held for the person's "Allow once" – HeldStep.tsx –, the small piece that shows what is being done, what
// needs the person and the one Stop for all of it – WorkView.tsx –, composer) and the optional details panel –
// content below the header row, so opening either moves no header cell. Shows the lines this device holds at once
// (lib/store.ts – in a phone app its local store, pwa/local-page.ts), loads the newest page on open (not in a phone app) and marks the chat read
// while the person is at it (lib/at-device.ts). Chats the list leaves out (agent-only rooms, the To-do chat) are
// fetched on demand. Before the first markRead it captures the person's read cursor (catch-up.ts), so
// the list can show the "New messages" divider.
// 04.12.2026 (owner: a task opens as the normal chat): a task's room is this view too (tasks/TaskChat.tsx – the same
// header, list, ask strip, work view, composer and details panel; no second layout); ChatPlaceholder is the frame while
// a chat is not there yet or is gone; NotHere says which of the two (24.12.2026: a phone away from its PC says in words that it
// does not hold the chat, instead of loading forever, and shows no sign while it still reads its own store).
// Owns: chat layout, read marking and the catch-up start. Never: message rendering details (MessageList/Item).

import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { chatSpace } from '../../shared/api/workspace-browser.ts';
import { chatsLoading, conversationMap, ensureConversation, isMobile, listIsLive, loadMessages, markRead, messages, messagesFor, readWhileLoading } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { readsLocal, storeRead } from '../lib/local-store.ts';
import { session, sessionConfirmed } from '../lib/session.ts';
import { atDevice } from '../lib/at-device.ts';
import { areaCovers, chatAreaOpen, chatPanel, setChatNarrow, setChatPanel } from '../lib/shell-state.ts';
import { fullView } from '../workspace/full-view.ts';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { Header, type HeaderCell } from '../lib/header.tsx';
import { chatTitle } from '../lib/chat-face.tsx';
import { toastError } from '../lib/toasts.ts';
import { ChatHeader, chatLead } from './ChatHeader.tsx';
import { OldLinesBar } from './KeepMessages.tsx';
import { MessageList } from './MessageList.tsx';
import { Composer } from './Composer.tsx';
import { WorkView } from './WorkView.tsx';
import { HeldStep } from './HeldStep.tsx';
import { PcOff } from './PcOff.tsx';
import { ChatArea } from './ChatArea.tsx';
import { ChatSidePanel } from './ChatSidePanel.tsx';
import { AppCallBar } from '../meeting/AppCallBar.tsx';
import { MeetingBar } from '../meeting/MeetingBar.tsx';
import { down } from '../shell/connection-line.ts';
import { captureStart, unreadHere, type CatchUpStart } from './catch-up.ts';
import { useSignal } from '@preact/signals';

/** Under this width (px) the chat's column has no room for a page beside readable messages (chat-area.css: 480 + 380). */
const BESIDE_MIN = 860;

/** The chat's frame without a chat: its header's lead (Back) and, in the column, a spinner or why it is not there. */
export function ChatPlaceholder(props: { lead?: HeaderCell; children: ComponentChildren }) {
  return (
    <div class="chat-view">
      <Header zone="main" class="chat-header" lead={props.lead} title="" />
      <div class="chat-body"><div class="chat-column"><div class="chat-missing">{props.children}</div></div></div>
    </div>
  );
}

/** What stands in place of a chat or a task's room the page does not have: that it is gone; nothing while this phone still reads its own store (a moment); that this phone does not hold it, once the PC was away for its grace (a link still being made claims nothing); else that it is on its way. */
export function NotHere(props: { task?: boolean; gone?: boolean }) {
  if (props.gone) return <EmptyState>{props.task ? 'This task is gone.' : 'This chat is no longer available.'}</EmptyState>;
  if (!storeRead.value) return null;
  if (readsLocal() && down.value) return <EmptyState>{props.task ? 'This task is not on this phone yet. It comes as soon as the phone reaches the PC.' : 'This chat is not on this phone yet. It comes as soon as the phone reaches the PC.'}</EmptyState>;
  return <Spinner />;
}

/** `embedded`: the column only (list and composer) – beside a meeting (meeting/MeetingView.tsx), which has its own head. */
export function ChatView(props: { conversationId: string; embedded?: boolean }) {
  const identity = conversationMap.value.get(props.conversationId)?.chatRef;
  return <ChatBody key={JSON.stringify([props.conversationId, identity])} {...props} />;
}

/** A different chat can have the same number. Never reuse its field, selected reply, or read cursor. */
function ChatBody(props: { conversationId: string; embedded?: boolean }) {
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
  const covers = areaCovers.value || fullView.value === chatSpace(conversationId);
  const column = useRef<HTMLElement>(null);
  const measured = !embedded && !isMobile.value && !!chat;

  useLayoutEffect(() => {
    const el = column.current;
    if (!measured || !el) return;
    const measure = (resized: boolean) => { if (el.offsetWidth) setChatNarrow(conversationId, el.offsetWidth < BESIDE_MIN, resized); };
    measure(false);
    const observer = new ResizeObserver(() => measure(true));
    observer.observe(el, { box: 'border-box' });
    return () => observer.disconnect();
  }, [conversationId, measured]);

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
  // A failed fetch (connection lost) is tried again once the connection is back. A phone reads its own store to the end first.
  const missing = !chat;
  const online = rpc.status.value === 'open';
  const whole = storeRead.value;
  useEffect(() => {
    gone.value = false;
    if (!missing || !online || !whole) return;
    let alive = true;
    ensureConversation(conversationId).then((found) => { if (alive) gone.value = !found; }, () => undefined);
    return () => { alive = false; };
  }, [conversationId, missing, online, whole]);

  // Capture the read cursor before the read effect below moves it (effects run in this order). A phone's first summary can be
  // older than its store: "nothing new" counts once that is read.
  const unread = !!chat && unreadHere(chat, list.value, chatsLoading.value);
  useEffect(() => {
    if (!chat || start.peek() !== undefined) return;
    const from = captureStart(chat, unread);
    if (from || whole) start.value = from;
  }, [conversationId, missing, whole]);

  // Mark read when new messages arrive while the person is at this chat, else when they are back (lib/at-device.ts) –
  // once this connection's PC gave the lines (a phone shows its own copy first, whose seqs may be another PC's:
  // lib/store.ts listIsLive).
  const lastSeq = list.value.length ? list.value[list.value.length - 1].seq : 0;
  // A phone can show its local lines before the new PC confirms it understands a bound read.
  const connected = !chat?.chatRef || (online && !!session.value?.chatRefs && sessionConfirmed());
  const live = connected && !loading.value && listIsLive(conversationId);
  useEffect(() => {
    if (!chat || !lastSeq || !live) return;
    return atDevice().whenHere(() => { if (unread && messages.get(conversationId) === list) { readWhileLoading(conversationId); void markRead(conversationId).catch(() => undefined); } }); // the one door (lib/chat-lines.ts)
  }, [conversationId, lastSeq, chat?.unread, unread, live, list]);

  if (!chat) {
    const why = <NotHere gone={gone.value} />;
    return embedded ? <div class="chat-missing">{why}</div> : <ChatPlaceholder lead={chatLead()}>{why}</ChatPlaceholder>;
  }

  return (
    <div class={`chat-view${panel ? ' with-panel' : ''}`}>
      {!embedded && <ChatHeader chat={chat} />}
      <div class="chat-body">
        <section ref={column} class={`chat-column${area ? covers ? ' area-full' : ' area-beside' : ''}`} aria-label={chatTitle(chat)}>
          {area && <ChatArea chat={chat} />}
          {!embedded && <MeetingBar conversationId={conversationId} />}
          <AppCallBar chat={chat} />
          {!embedded && <OldLinesBar key={conversationId} chat={chat} />}
          <MessageList conversationId={conversationId} loading={loading.value && !list.value.length} start={start.value ?? null} />
          <PcOff chat={chat} />
          <HeldStep conversationId={conversationId} />
          <WorkView chat={chat} />
          <Composer chat={chat} />
        </section>
        {panel && <ChatSidePanel chat={chat} panel={panel} onClose={() => setChatPanel(conversationId, null)} />}
      </div>
    </div>
  );
}
