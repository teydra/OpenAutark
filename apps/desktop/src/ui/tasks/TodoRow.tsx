// One row of the person's Tasks list, the same for every task (Stanislaus, 30.12.2026: "as simple as possible"; no circle):
// title, a line or two of text (overview.ts), who and when; a click on it opens its chat. Under it stands how it is answered:
// the question's own buttons or field (blocks/AskBlock.tsx), "Done" for a task without a question (todo-actions.ts), or "Open"
// where the answer needs more room. The row whose chat is open leaves the answer to the chat, so nothing stands twice.
// Owns: the row's markup. Never: assigns the work or opens a menu.

import type { Task } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { UiBlock } from '../../shared/blocks/catalog.ts';
import { fullQuestion } from '../../shared/model/ask-view.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import { AskBlock } from '../blocks/AskBlock.tsx';
import { answersInPlace, isAskTask, shownBlock, youAnswered } from '../blocks/ask.ts';
import { hasThreadNews } from '../chat/threads.ts';
import { dayZone } from '../lib/day-store.ts';
import { agentName } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { openAskedIn, openTask } from './jump.ts';
import { overviewOf, waitText } from './overview.ts';
import { tick } from './page-actions.ts';
import { checkAnswer } from './todo-actions.ts';
import { doneText, whenOf } from './when-text.ts';

export function TodoRow(props: { task: Task; now: number; open?: boolean }) {
  const { task, now } = props;
  const zone = dayZone.value;
  const finished = task.status === 'done' || task.status === 'dropped';
  const theirs = !isMine(task); // an agent's work that waits for the person's answer
  const ask = !theirs && isAskTask(task);
  const title = ask && task.title.endsWith('…') ? fullQuestion(task) : task.title; // a chat question's title may be its cut form
  const overview = finished ? '' : theirs ? waitText(task.waitingOn?.why ?? '', agentName(HUMAN_ID)) : overviewOf(task);
  const asker = theirs ? task.assigneeId : task.createdBy !== HUMAN_ID ? task.createdBy : undefined;
  const when = finished || theirs ? undefined : whenOf(task, now, zone);
  const open = () => openTask(task.id);
  const block = ask ? task.widget as UiBlock : undefined;
  return (
    <li class={`todo-row${finished ? ' done' : ''}${ask ? ' ask' : ''}${props.open ? ' on' : ''}`} data-task-id={task.id} aria-current={props.open || undefined}>
      <button type="button" class="todo-open" onClick={open}>
        <span class="todo-title">
          {hasThreadNews(task.parentId ?? task.id) && <span class="todo-news" title="New messages" />}
          {title}
        </span>
        {overview && <span class="todo-overview">{overview}</span>}
        <span class="todo-meta">
          {asker && <span>{theirs ? `${agentName(asker)} waits for you` : `from ${agentName(asker)}`}</span>}
          {when && <span class={when.late ? 'late' : ''}>{when.text}</span>}
          {task.private && <span class="todo-only" title="You do this one; the AI keeps it in view"><Icon name="user" size={12} />Only me</span>}
          {finished && task.completedAt && <span>{doneText(task.completedAt, now, zone)}</span>}
        </span>
      </button>
      {finished || props.open ? null
        : block && answersInPlace(block)
          ? <AskBlock block={shownBlock(block, { question: title, context: overview })} target={{ kind: 'task', taskId: task.id }} authorId={task.createdBy}
              onAnswered={(summary) => { pushToast({ title: youAnswered(summary), body: title, taskId: task.id, tone: 'info' }, 4000); openAskedIn(task.id); }} />
          : !ask && !theirs && checkAnswer(task)
            ? <Button aria-label={`Done: ${title}`} onClick={() => void tick(task)}>Done</Button>
            : <Button aria-label={`Open: ${title}`} onClick={open}>Open</Button>}
    </li>
  );
}
