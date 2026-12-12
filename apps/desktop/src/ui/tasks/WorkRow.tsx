// One job of someone else on the Tasks page's lists (rebuild tasks P5, 30.11.2026 – Working, Waiting, Done today; it was
// a line of "At work"): who has it (an agent, a colleague, the team, or "You" for a task the person leads whose parts
// others work on), its title – the colour dot of a task with parts, a dot while its room holds lines the person has not
// read –, one line of state (running now – whose part –, what it waits on and since when, "after …", done), its parts
// done of all, its checklist, when it was made and since when it is stuck, and the next note its agents left themselves.
// A click opens the task (04.12.2026: its chat – jump.ts openTask); the right-click (a long press, the phone's ⋯) the
// task's menu (task-menu.ts: Give to…, Resume, Done, Drop, Delete).
// 11.12.2026: the owner's face (the chat list's AgentAvatar, 28 px: portrait, else initials) above the name; "Team" has none.
// Owns: the row's markup and how a doer is named. Never: which rows exist (page-model.ts pageLists) or a call.

import type { Schedule, Task } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { planProgress } from '../../shared/model/task-plan.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { hasThreadNews } from '../chat/threads.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { dayZone } from '../lib/day-store.ts';
import { AgentAvatar } from '../lib/avatar.tsx';
import { agentName } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { heldTask } from '../lib/working.ts';
import { doerOf, finishedText, isMine, isOpen, questHue, questProgress, type WorkRow as Row } from './page-model.ts';
import { askFor, waitsForYou } from './asks.ts';
import { AskLine } from './AskLine.tsx';
import { openTask } from './jump.ts';
import { MoreButton } from './parts.tsx';
import { taskMenu } from './task-menu.ts';
import { ageOf, waitingLine } from './waiting.ts';
import { whenOf } from './when-text.ts';
import { asView } from './work-model.ts';

/** A doer's name (page-model.ts doerOf): "You", "Team" while Autark has not picked one, else the agent's or colleague's. */
export function doerName(who: string): string {
  return who === HUMAN_ID ? 'You' : who === 'team' ? 'Team' : agentName(who);
}

/**
 * The work the row speaks of: the part whose turn runs, else – a task the person leads – the first of the others' open
 * parts (a waiting one first when all wait), else the task itself.
 */
function focusOf(row: Row): Task {
  if (row.runPart) return row.runPart;
  if (row.who !== HUMAN_ID) return row.task;
  const open = row.parts.filter((part) => !isMine(part) && isOpen(part));
  return open.find((part) => part.status === 'open') ?? open[0] ?? row.task;
}

/** The row's state: waits for the person's click on a permission card (above all – the card is the way on), running now (whose part), its wait (a part's for a task the person leads), "after <task>", a wait for an AI model, done, else open. */
function stateOf(row: Row, index: ReadonlyMap<string, Task>, now: number): string {
  const { task } = row;
  const zone = dayZone.value;
  if (task.status === 'done') return finishedText(row, doerName(row.who), now, zone);
  const focus = focusOf(row);
  const whose = focus === task ? '' : ` · ${excerpt(focus.title, 60)}`;
  if (askFor(focus.id)) return `${waitsForYou()}${whose}`;
  if (row.runPart) return `${doerName(doerOf(row.runPart))} is on ${excerpt(row.runPart.title, 60)}`;
  if (row.running) return `${doerName(row.who)} is on it`;
  const waiting = waitingLine(focus, agentName, now, zone);
  if (waiting) return `${waiting.replace(/^Waiting on/, 'waits on')}${whose}`;
  const before = (focus.dependsOn ?? []).map((id) => index.get(id)).find((other) => other && other.status !== 'done' && other.status !== 'dropped');
  if (before) return `after ${before.title}${whose}`;
  if (focus.assigneeKind === 'agent' && heldTask(focus)) return `waits for an AI model${whose}`;
  return focus.assigneeKind === 'team' ? 'Autark picks its owner' : focus === task ? 'open' : `${doerName(doerOf(focus))} has ${excerpt(focus.title, 60)}`;
}

/** Its parts done of all ("1 of 3 parts"), and of the work it speaks of its checklist ("☑ 1/3"), when it was made and – while it is stuck – since when.
 *  `noCreated` (Asked by you, Konrad 09.12.2026): no "Created on …" – the person reads the state line there. */
function RowFacts(props: { row: Row; now: number; noCreated?: boolean }) {
  const task = focusOf(props.row);
  const parts = questProgress(props.row.parts);
  const { done, total } = planProgress(task.ledger?.plan);
  const age = task.status === 'done' || task.status === 'dropped' ? undefined : ageOf(task, props.now, dayZone.value);
  const created = props.noCreated ? undefined : age?.created;
  if (!parts.total && !total && !created && !age?.stuck) return null;
  return (
    <span class="ai-age">
      {parts.total > 0 && <span>{parts.done} of {parts.total} {parts.total === 1 ? 'part' : 'parts'}</span>}
      {total > 0 && <span>☑ {done}/{total}</span>}
      {created && <span>{created}</span>}
      {age?.stuck && <span class="late">{age.stuck}</span>}
    </span>
  );
}

function noteLine(note: Schedule, now: number): string {
  const when = note.nextAt !== undefined ? whenOf({ at: note.nextAt, minutes: 1 }, now, dayZone.value)?.text : undefined;
  return `${agentName(note.ownerId)} · next note${when ? ` ${when}` : ''}: ${note.payload.note ?? note.title}`;
}

export function WorkRow(props: { row: Row; index: ReadonlyMap<string, Task>; now: number; selected: boolean; noCreated?: boolean }) {
  const { row, now } = props;
  const { task } = row;
  const build = () => taskMenu(asView(task));
  const menu = useContextMenu(build);
  const news = hasThreadNews(task.id);
  const done = task.status === 'done';
  const asking = !done && askFor(focusOf(row).id) !== undefined; // its agent's step waits for the person's click on a card (asks.ts)
  return (
    <li class={`work-row${done ? ' done' : ''}${task.status === 'dropped' ? ' dropped' : ''}${props.selected ? ' on' : ''}`} data-task-id={task.id} {...menu}>
      <button type="button" class="ai-line work-open" aria-current={props.selected ? 'true' : undefined} onClick={() => openTask(task.id)}>
        <span class="ai-who">
          {row.who !== 'team' && <AgentAvatar agentId={row.who} size={28} />}
          <span class="ai-who-name">{doerName(row.who)}</span>
        </span>
        <span class="ai-what">
          <span class="ai-title">
            {news && <span class="todo-news" title="New lines in its history" />}
            {row.parts.length > 0 && <span class="task-dot" style={{ '--qc': `var(--wf-c${questHue(task.id)})` }} aria-hidden="true" />}
            {task.title}
          </span>
          {asking
            ? <AskLine taskId={focusOf(row).id} text={stateOf(row, props.index, now)} class="ai-state ai-ask" />
            : <span class="ai-state">{row.running ? <span class="ai-live on" aria-hidden="true" /> : done && <Icon name="check" size={12} class="ai-done" />}{stateOf(row, props.index, now)}</span>}
          <RowFacts row={row} now={now} noCreated={props.noCreated} />
          {row.note && <span class="work-note"><Icon name="bell" size={12} />{noteLine(row.note, now)}</span>}
        </span>
      </button>
      <MoreButton build={build} />
    </li>
  );
}
