// An open task (#/tasks/<id>) is a chat (22.12.2026, 2.1.103, owner: "das soll bitte wirklich nur mit dem Chat sein"): the
// task's room shown by the chat's own view (chat/ChatView.tsx – header with Back and ⋯, list starting with the task's start
// message, work view, composer, in this order), with nothing beside it: until then a part opened with the details panel over its chat. One
// room per task: a personal part has its own room; an agent’s part opens its top task's room (lib/store.ts roomOf) at the part's line (jump.ts focusTask). The room is
// found or made by chats.thread (runtime/tasks/thread.ts).
// Owns: that hand-over. Never: a layout of its own, the lines or the facts' markup.

import { useLayoutEffect, useMemo, useState } from 'preact/hooks';
import { resolveChat } from '../lib/chat-target.ts';
import { session } from '../lib/session.ts';
import { conversationMap, roomOf } from '../lib/store.ts';
import { roomFromReply } from '../lib/chat-reply.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { setChatPanel } from '../lib/shell-state.ts';
import { toastError } from '../lib/toasts.ts';
import { useLoad } from '../lib/use-load.ts';
import { ChatPlaceholder, ChatView, NotHere } from '../chat/ChatView.tsx';
import { chatLead } from '../chat/ChatHeader.tsx';
import { focusTask } from './jump.ts';
import { useTask } from './task-cache.ts';

export function TaskChat(props: { taskId: string }) {
  const { taskId } = props;
  const task = useTask(taskId);
  const [made, setMade] = useState<{ taskId: string; id?: string } | null>(null);
  const cached = task && conversationMap.value.get(roomOf(task));
  // Keep the first room shown on this route across list changes and reconnects. A missing
  // task on the first render may arrive before the first reply, or while we are offline.
  const opened = useMemo<{ createdAt?: number; chatRef?: string }>(() => ({}), [taskId]);
  opened.createdAt ??= task?.createdAt;
  if (cached?.task && task?.createdAt === opened.createdAt) opened.chatRef ??= cached.chatRef;
  const [gone, setGone] = useState<string | null>(null);

  // The room, found or made; a lost connection tries again once it is back (useLoad).
  useLoad(() => {
    let alive = true;
    const taskCreatedAt = session.peek()?.taskRefs ? opened.createdAt : undefined;
    rpc.call('chats.thread', { taskId, ...(taskCreatedAt !== undefined ? { taskCreatedAt } : {}) }).then((thread) => {
      if (!alive || (opened.chatRef && opened.chatRef !== thread.chatRef)) return;
      opened.chatRef ??= thread.chatRef;
      setMade({ taskId, id: roomFromReply(thread) });
    }, (error: unknown) => {
      if (!alive) return;
      if (error instanceof RpcError && error.code === 'not_found') setGone(taskId);
      else toastError(error, 'This task could not be opened');
    });
    return () => { alive = false; };
  }, [taskId]);

  const room = opened.chatRef ? resolveChat(opened.chatRef)?.conversationId
    : made?.taskId === taskId ? made.id : cached?.task ? cached.id : undefined;
  useTask(room); // the header's ⋯ is the room's own task, also when the route names a part of it
  // A task opens on its chat: a panel this device kept open there (until 22.12.2026 every part left one) is closed first.
  useLayoutEffect(() => { if (room) setChatPanel(room, null); }, [room]);
  // At its line, whatever led here – before the chat counts as read, which would hide its unread lines from lineOf.
  useLayoutEffect(() => { if (task && room === roomOf(task)) focusTask(task); }, [taskId, !!task, room]);

  if (task === null || gone === taskId) return <ChatPlaceholder lead={chatLead({ task: true })}><NotHere task gone /></ChatPlaceholder>;
  if (!room || !conversationMap.value.has(room)) return <ChatPlaceholder lead={chatLead({ task: true })}><NotHere task /></ChatPlaceholder>;
  return <ChatView key={room} conversationId={room} />;
}
