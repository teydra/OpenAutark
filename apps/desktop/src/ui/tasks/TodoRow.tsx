// One row of the person's Tasks page: the round check (one tick finishes a plain to-do, a confirmation, a reminder or a
// checklist – todo-actions.ts; a to-do that needs its tool opens it), the title, its overview (overview.ts) and one meta line
// (who asks, its time, "Only me"). A click opens the task (its chat); the right-click (a long press, the phone's ⋯) opens its menu.
// An open ask someone made of the person is its card instead (blocks/AskCard.tsx: the whole question, answered in place
// when a few buttons can). Work of an agent that waits for the person is a row that says what it waits for.
// Owns: the row's markup. Never: the menu's items or the calls.

import type { Task } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { askView } from '../../shared/model/ask-view.ts';
import { AskCard } from '../blocks/AskCard.tsx';
import { answersInPlace, isAskTask, youAnswered } from '../blocks/ask.ts';
import { hasThreadNews } from '../chat/threads.ts';
import { openContextMenu, useContextMenu } from '../lib/context-menu.tsx';
import { dayZone } from '../lib/day-store.ts';
import { agentName, isMobile } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { pushToast } from '../lib/toasts.ts';
import { Icon, IconButton, type MenuSection } from '../lib/ui.tsx';
import { openAskedIn, openTask } from './jump.ts';
import { overviewOf } from './overview.ts';
import { tick } from './page-actions.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import { menuOfTask } from './task-menu.ts';
import { checkAnswer } from './todo-actions.ts';
import { doneText, whenOf } from './when-text.ts';

/** ⋯ opening the row's menu under the button – on the phone only (a mouse has the right click, a finger the long press). */
function MoreButton(props: { build: () => MenuSection[] }) {
  if (!isMobile.value) return null;
  const open = (event: MouseEvent) => {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openContextMenu(box.right, box.bottom, props.build());
  };
  return <IconButton icon="dots-three" label="More" size="small" aria-haspopup="menu" onClick={open} />;
}

export function TodoRow(props: { task: Task; now: number }) {
  const { task, now } = props;
  const zone = dayZone.value;
  const build = () => menuOfTask(task);
  const menu = useContextMenu(build);
  const open = () => openTask(task.id);
  if (isMine(task) && isAskTask(task)) {
    const view = askView(task, { nameOf: agentName, titleOf: (id) => taskViews.peek().get(id)?.title });
    return (
      <li class="wcard ask-row" data-task-id={task.id} {...menu}>
        <AskCard view={view} now={now} overview={overviewOf(task)} onOpen={open} meta={<MoreButton build={build} />}
          controls={answersInPlace(view.block) ? undefined : <div class="wcard-actions"><button type="button" class="wcard-btn primary" onClick={open}>Open</button></div>}
          onAnswered={(summary) => { pushToast({ title: youAnswered(summary), body: view.question, taskId: task.id, tone: 'info' }, 4000); openAskedIn(task.id); }} />
      </li>
    );
  }
  const finished = task.status === 'done' || task.status === 'dropped';
  const theirs = !isMine(task); // an agent's work that waits for the person's answer
  const checkable = !finished && !theirs && Boolean(checkAnswer(task));
  const asker = theirs ? task.assigneeId : task.createdBy !== HUMAN_ID ? task.createdBy : undefined;
  const when = finished || theirs ? undefined : whenOf(task, now, zone);
  const overview = finished || theirs ? '' : overviewOf(task);
  return (
    <li class={`todo-row${finished ? ' done' : ''}`} data-task-id={task.id} {...menu}>
      <button type="button" class="todo-check" aria-label={checkable ? `Done: ${task.title}` : finished ? 'Done' : `Open: ${task.title}`}
        title={checkable ? 'Done' : finished ? undefined : 'Open it to answer'} disabled={finished}
        onClick={() => { if (checkable) void tick(task); else open(); }}>
        <Icon name={theirs ? 'chat-circle-dots' : 'check'} size={12} />
      </button>
      <button type="button" class="todo-open" onClick={open}>
        <span class="todo-title">
          {hasThreadNews(task.parentId ?? task.id) && <span class="todo-news" title="New messages" />}
          {task.title}
        </span>
        {overview && <span class="todo-overview">{overview}</span>}
        <span class="todo-meta">
          {asker && <span>{theirs ? `${agentName(asker)} waits for you: ${task.waitingOn?.why ?? ''}` : `from ${agentName(asker)}`}</span>}
          {when && <span class={when.late ? 'late' : ''}>{when.text}</span>}
          {task.private && <span class="todo-only" title="You do this one; the AI keeps it in view"><Icon name="user" size={12} />Only me</span>}
          {finished && task.completedAt && <span>{doneText(task.completedAt, now, zone)}</span>}
        </span>
      </button>
      <MoreButton build={build} />
    </li>
  );
}
