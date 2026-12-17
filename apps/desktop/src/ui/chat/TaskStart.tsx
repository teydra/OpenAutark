// The first row of a task's room (04.12.2026, owner: "a start message – the owner's first text, or the AI's text that
// started it"): the task as its creator's message, drawn from the task's row (task-start.ts startOf – never stored a
// second time). The message's own markup: the person's words as their bubble on the right, an agent's or a colleague's on
// the left with avatar and name, the body through MessageBody (the title, the notes as Markdown, "Done when: …"), the
// task's files through AttachmentList and the time it was made. Under it, for the person's own open to-do, its tool
// (tasks/TodoWidget.tsx – timer, recording, mini-app, Done). Its right-click is the task's menu. MessageList draws it
// first once the room's history is complete; none for an ask whose line is the start, none for a part.
// Owns: the start row's markup. Never: which start a task has (task-start.ts) or the tool's body (TodoWidget.tsx).

import type { Attachment, Message } from '../../shared/model/chat.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { MessageBody } from '../blocks/MessageBody.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import { fullDate, time } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { agentName, todoClock } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { AgentAvatar } from '../lib/ui.tsx';
import { menuOfTask } from '../tasks/task-menu.ts';
import { TodoWidget } from '../tasks/TodoWidget.tsx';
import { AttachmentList } from './Attachments.tsx';
import { startOf } from './task-start.ts';

/** The start as a message for the chat's own body: a person's words, so no ask or app block runs from a task's notes. */
function asMessage(id: string, roomId: string, authorId: string, body: string, files: readonly Attachment[], at: number): Message {
  return {
    id, conversationId: roomId, seq: 0, authorId, authorKind: 'human', kind: 'text', body, attachments: [...files], mentions: [],
    priority: 'normal', state: 'final', silent: true, meta: {}, createdAt: at,
  };
}

/** `lines`: the room's lines – when they hold the maker's words, only the to-do's tool stands here (task-start.ts wordsStand). */
export function TaskStart(props: { roomId: string; lines: readonly Message[] }) {
  const task = taskViews.value.get(props.roomId);
  const menu = useContextMenu(() => (task ? menuOfTask(task) : []), { touchByButton: true });
  const start = task ? startOf(task, props.roomId, props.lines) : null;
  if (!task || !start) return null;
  const id = `start_${task.id}`;
  const person = isPersonId(start.authorId);
  const open = start.authorId === SYSTEM_ID || start.authorId === HUMAN_ID ? undefined
    : person ? () => go.person(start.authorId) : () => go.agent(start.authorId);
  return (
    <>
      {(start.body || start.files.length > 0) && <article class={`message ${start.own ? 'human' : person ? 'person' : 'agent'} task-start`} data-message-id={id} {...menu}>
        {!start.own && (
          <div class="message-author">
            {open && <AgentAvatar agentId={start.authorId} size={26} onClick={open} />}
            {open ? <button type="button" class="author-name" onClick={open}>{agentName(start.authorId)}</button>
              : <span class="author-name">{agentName(start.authorId)}</span>}
          </div>
        )}
        <div class="message-content">
          {start.body && <MessageBody message={asMessage(id, props.roomId, start.authorId, start.body, start.files, start.at)} />}
          {start.files.length > 0 && <AttachmentList attachments={[...start.files]} conversationId={props.roomId} />}
        </div>
        <div class="message-actions">
          <time class="tabular" dateTime={new Date(start.at).toISOString()} title={`Started ${fullDate(start.at)}`}>{time(start.at)}</time>
        </div>
      </article>}
      {start.tool && <div class="task-start-tool"><TodoWidget task={task} now={todoClock.value} lineAway={!!task.messageId} /></div>}
    </>
  );
}
