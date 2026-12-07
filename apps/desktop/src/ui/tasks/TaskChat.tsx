// An open task (#/tasks/<id>) – 04.12.2026, owner: "the task view simply takes over the normal chat design": the task's
// room shown by the chat's own view (chat/ChatView.tsx – header with Back, list starting with the task's start message,
// ask strip, live bar, composer, and its details panel with the task's facts, TaskFacts.tsx). One room per task: a part
// opens its top task's room (lib/store.ts roomOf) at the part's line (jump.ts openTask), with the details open at the
// part; "Can't do…" opens them too, for the reason field. The room is found or made by chats.thread (runtime/tasks/thread.ts).
// Owns: that hand-over. Never: a layout of its own, the lines or the facts' markup.

import { t } from '../lib/i18n.ts';
import { useEffect, useState } from 'preact/hooks';
import { conversationMap, roomOf, upsertChat } from '../lib/store.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { setChatPanel } from '../lib/shell-state.ts';
import { toastError } from '../lib/toasts.ts';
import { EmptyState, Spinner } from '../lib/ui.tsx';
import { useLoad } from '../lib/use-load.ts';
import { ChatPlaceholder, ChatView } from '../chat/ChatView.tsx';
import { chatLead } from '../chat/ChatHeader.tsx';
import { declining } from './page-state.ts';
import { useTask } from './task-cache.ts';

export function TaskChat(props: { taskId: string }) {
  const { taskId } = props;
  const task = useTask(taskId);
  const [made, setMade] = useState<{ taskId: string; id: string } | null>(null);
  const [gone, setGone] = useState<string | null>(null);

  // The room, found or made; a lost connection tries again once it is back (useLoad).
  useLoad(() => {
    let alive = true;
    rpc.call('chats.thread', { taskId }).then((thread) => {
      if (!alive) return;
      upsertChat(thread);
      setMade({ taskId, id: thread.id });
    }, (error: unknown) => {
      if (!alive) return;
      if (error instanceof RpcError && error.code === 'not_found') setGone(taskId);
      else toastError(error, t('tasks.openError'));
    });
    return () => { alive = false; };
  }, [taskId]);

  const room = made?.taskId === taskId ? made.id : task ? roomOf(task) : undefined;
  const reason = declining.value === taskId;
  useEffect(() => { if (room && (room !== taskId || reason)) setChatPanel(room, 'details'); }, [room, taskId, reason]);

  if (task === null || gone === taskId) return <ChatPlaceholder lead={chatLead({ task: true })}><EmptyState>{t('tasks.gone')}</EmptyState></ChatPlaceholder>;
  if (!room || !conversationMap.value.has(room)) return <ChatPlaceholder lead={chatLead({ task: true })}><Spinner /></ChatPlaceholder>;
  return <ChatView key={room} conversationId={room} />;
}
