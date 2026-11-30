// A task's room – its log – in its view (Quests 20.11.2026, owner: "pro einzelnen Task einen Chat …, also einen Verlauf";
// rebuild tasks P5, plan §2.5: the room view, filling the task view under its head): the person's and the agents' lines
// about the task and its quiet event lines (given, waiting, done … – status lines, drawn small), the asks standing where
// they were asked (their widgets answer in place), the live bar of whoever works there, and at its bottom the same field
// as the page's – the chat's composer as one slim line, "Write in this task…" (a line goes to the task's owner, @name
// reaches anyone else in it; dictation, files, recordings). Agents' progress lines there are quiet (runtime/agents/chat-out.ts):
// no dot unless they ask, @mention the person or are marked push.
// It makes sure the room exists – chats.thread with the task's id, found or made (runtime/tasks/thread.ts) – and shows
// it with ThreadPanel.tsx (loads the page, keeps its topic while shown, marks it read). Rebuild tasks P4 (30.11.2026): one
// log per task – a part's room is its top task's (the runtime answers with that room), and a part that had a thread of
// its own before shows it under "Earlier lines", read only (no line was moved).
// Owns: that hand-over and the earlier lines' fold. Never: places itself in a page (the task detail does) or draws a line itself.

import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { conversationMap, ensureConversation, loadMessages, upsertChat } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { EmptyState, Icon, Spinner } from '../lib/ui.tsx';
import { toastError } from '../lib/toasts.ts';
import { MessageList } from './MessageList.tsx';
import { ThreadPanel } from './ThreadPanel.tsx';

/** A part's own thread from before one log, folded: a click shows its lines (read only). Nothing when it has none. */
function EarlierLines(props: { taskId: string }) {
  const { taskId } = props;
  const found = useSignal(false);
  const open = useSignal(false);
  useEffect(() => {
    found.value = false;
    open.value = false;
    ensureConversation(taskId).then((chat) => { found.value = Boolean(chat); }, () => undefined);
  }, [taskId]);
  useEffect(() => { if (open.value) loadMessages(taskId).catch((error) => toastError(error, 'The earlier lines could not be loaded')); }, [taskId, open.value]);
  if (!found.value) return null;
  return (
    <div class="task-earlier">
      <button type="button" class="status-line toggle" aria-expanded={open.value} onClick={() => { open.value = !open.value; }}>
        <Icon name={open.value ? 'caret-down' : 'caret-right'} size={11} /><span>Earlier lines</span>
      </button>
      {open.value && <MessageList conversationId={taskId} loading={false} />}
    </div>
  );
}

export function TaskThread(props: { taskId: string }) {
  const { taskId } = props;
  const failed = useSignal<string | null>(null);
  const room = useSignal<{ taskId: string; id: string } | null>(null);

  useEffect(() => {
    let shown = true;
    rpc.call('chats.thread', { taskId }).then((thread) => {
      if (!shown) return;
      upsertChat(thread);
      room.value = { taskId, id: thread.id };
    }, (error: unknown) => {
      if (!shown) return;
      failed.value = taskId;
      toastError(error, 'The history of this task could not be opened');
    });
    return () => { shown = false; };
  }, [taskId]);

  const roomId = room.value?.taskId === taskId ? room.value.id : undefined;
  if (roomId && conversationMap.value.has(roomId)) {
    return (
      <div class="task-thread">
        {roomId !== taskId && <EarlierLines taskId={taskId} />}
        <ThreadPanel threadId={roomId} slim />
      </div>
    );
  }
  return <div class="task-thread">{failed.value === taskId ? <EmptyState>No history here.</EmptyState> : <Spinner />}</div>;
}
