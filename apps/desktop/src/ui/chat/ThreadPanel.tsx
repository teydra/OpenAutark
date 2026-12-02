// A task's room as a column (Quests 20.11.2026; B-078 made it for message threads, which rebuild tasks P6 removed): the room's
// own message list and composer – the same components as the chat column, for the room's id – centred like the chat column
// (it is a chat-column container, chat.css), with the live bar of whoever works in it above the composer. Loads the room's
// newest page when it opens, keeps its event topic subscribed while it shows and marks it read. Used by the task's view
// (TaskThread.tsx, the slim composer line).
// Owns: the room column's content. Never: the frame around it (TaskThread.tsx) or what a task's room is (threads.ts).

import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { conversationMap, ensureConversation, loadMessages, markRead, messagesFor } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { toastError } from '../lib/toasts.ts';
import { MessageList } from './MessageList.tsx';
import { Composer } from './Composer.tsx';
import { LiveBar } from './LiveBar.tsx';

export function ThreadPanel(props: { threadId: string; slim?: boolean }) {
  const { threadId } = props;
  const thread = conversationMap.value.get(threadId);
  const list = messagesFor(threadId);
  const loading = useSignal(true);
  const gone = useSignal(false);

  useEffect(() => {
    loading.value = true;
    gone.value = false;
    ensureConversation(threadId).then((found) => { gone.value = !found; }, () => undefined);
    loadMessages(threadId).catch((error) => toastError(error, 'Thread could not be loaded')).finally(() => { loading.value = false; });
  }, [threadId]);

  // The thread's own topic while it shows (a thread is never in the chat list, whose topics store-events.ts holds): new
  // lines, edits and deletes arrive here too. rpc counts the holders, so this hold and the store's never drop each other.
  useEffect(() => {
    const topic = `chat:${threadId}` as const;
    rpc.subscribe([topic]);
    return () => rpc.unsubscribe([topic]);
  }, [threadId]);

  const lastSeq = list.value.length ? list.value[list.value.length - 1].seq : 0;
  useEffect(() => {
    if (!thread || !lastSeq || !(thread.unread > 0) || document.visibilityState !== 'visible') return;
    void markRead(threadId).catch(() => undefined); // the one door (lib/chat-lines.ts)
  }, [threadId, lastSeq, thread?.unread]);

  if (!thread) return <div class="chat-missing">{gone.value ? <EmptyState>This thread is no longer available.</EmptyState> : <Spinner />}</div>;
  return (
    <section class="chat-column thread-column" aria-label="Thread">
      <MessageList conversationId={threadId} loading={loading.value && !list.value.length} />
      <LiveBar chat={thread} />
      <Composer chat={thread} slim={props.slim} />
    </section>
  );
}
