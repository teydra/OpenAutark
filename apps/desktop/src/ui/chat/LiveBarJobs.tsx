// The live bar's rows for jobs without a run on this line (27.12.2026): a job that waits for the person, one that
// waits, is paused or is open, and the quiet line those last three fold under. A row is one task, so its button acts on that
// task alone: Pause stops its turn and starts no new part of it, parts at work finish their piece (tasks.pause), Resume lets
// it go on; a right click or a long press opens the task's own menu (Drop, Give to …). The tap on a job that needs the person
// goes where they can answer: the card or the question's own line when it stands in this chat, else the task.
// Owns: these rows, the fold's line, the meter of a progress line and where a need's tap leads. Never: which jobs there are or their state (jobs.ts), or a
// link to a line that is not known to stand in this chat.

import { useState } from 'preact/hooks';
import { isAskTask } from '../blocks/ask.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { agentName } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { Icon } from '../lib/ui.tsx';
import { heldTask } from '../lib/working.ts';
import { lineRoomOf } from '../tasks/ask-task-row.ts';
import { heldIn } from '../tasks/asks.ts';
import { jumpToMessage, openTask } from '../tasks/jump.ts';
import { act } from '../tasks/page-actions.ts';
import { mayPause, menuOfTask } from '../tasks/task-menu.ts';
import type { Meter } from './glance.ts';
import { jobText, type ChatJob } from './jobs.ts';

/** Where the person answers: the held step's card here, the question's line in this chat, else the to-do or the task itself. */
export function openNeed(chatId: string, job: ChatJob): void {
  const card = job.ask && heldIn(chatId)?.id === job.ask && document.querySelector('.held-step');
  if (card) { card.scrollIntoView({ block: 'center' }); return; }
  const ask = job.ask ? taskViews.peek().get(job.ask) : undefined;
  if (ask?.messageId && isAskTask(ask) && lineRoomOf(ask) === chatId) { jumpToMessage(chatId, ask.messageId); return; }
  const target = job.ask ?? job.task?.id ?? job.run?.taskId;
  if (target) openTask(target);
}

/** Pause or Resume of one task; the button rests while the PC answers. */
function HoldButton(props: { id: string; title: string; paused: boolean }) {
  const [busy, setBusy] = useState(false);
  const { id, title, paused } = props;
  const press = async () => {
    setBusy(true);
    await (paused
      ? act(() => rpc.call('tasks.update', { id, patch: { status: 'open' } }), 'Could not resume')
      : act(() => rpc.call('tasks.pause', { id }), 'Could not pause'));
    setBusy(false);
  };
  const word = paused ? 'Resume' : 'Pause';
  return (
    <button type="button" class="stop-run hold" disabled={busy} onClick={() => void press()} aria-label={`${word}: ${title}`}
      title={paused ? 'It goes on where it stopped' : 'Only this job – others keep working'}>
      <Icon name={paused ? 'play' : 'pause'} size={12} /><span>{word}</span>
    </button>
  );
}

/** One job without a run here: who has it, what it is and how it stands. */
export function JobRow(props: { chatId: string; job: ChatJob; now: number; zone?: string }) {
  const { chatId, job, now, zone } = props;
  const task = job.task!;
  const needs = job.state === 'needs-you';
  const paused = job.state === 'paused';
  const name = agentName(task.assigneeKind === 'agent' && task.assigneeId ? task.assigneeId : task.createdBy);
  const text = jobText(job, { tasks: taskViews.value, nameOf: agentName, now, zone, waitsForAi: heldTask(task) });
  const menu = useContextMenu(() => menuOfTask(task));
  const holds = !needs && (paused ? task.assigneeKind !== 'human' && can('tasks.update') : mayPause(task));
  return (
    <div class="live-bar-item" {...menu}>
      <div class={`live-bar-row${needs ? ' needs' : ''}`}>
        <span class="live-bar-caret" aria-hidden="true" />
        <button type="button" class="live-bar-line" data-task-id={task.id} onClick={() => (needs ? openNeed(chatId, job) : openTask(task.id))}
          title={`${name} · ${task.title}\n${text}`}>
          {needs ? <NeedsBell /> : paused ? <span class="live-bar-mark" aria-hidden="true"><Icon name="pause" size={12} /></span>
            : <span class={`live-bar-dot${job.state === 'working' ? '' : ' waiting'}`} aria-hidden="true" />}
          <span class="live-bar-name">{name}</span>
          <span class="live-bar-job">{task.title}</span>
          <span class="live-bar-text">{text}</span>
        </button>
        {holds && <span class="live-bar-stop"><HoldButton key={task.id} id={task.id} title={task.title} paused={paused} /></span>}
      </div>
    </div>
  );
}

/** The sign of a job that needs the person: a bell in the attention colour, so colour is never the only cue. */
export function NeedsBell() {
  return <span class="live-bar-mark needs" aria-hidden="true"><Icon name="bell" size={13} /></span>;
}

/** How far a job is, drawn: a piece each while they can be told apart, the one at work breathing, else one bar. The words beside it say the same, so a reader skips it. */
export function GlanceMeter(props: { meter: Meter }) {
  const { part, done, steps } = props.meter;
  if (steps === undefined) return <span class="live-bar-meter whole" aria-hidden="true"><i style={{ width: `${Math.round(part * 100)}%` }} /></span>;
  return (
    <span class="live-bar-meter" aria-hidden="true">
      {Array.from({ length: steps }, (_, at) => <i key={at} class={at < done ? 'done' : at === done ? 'now' : ''} />)}
    </span>
  );
}

/** The quiet line the waiting, paused and open jobs fold under. */
export function FoldLine(props: { text: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" class="live-bar-fold" aria-expanded={props.open} onClick={props.onToggle}>
      <span class="live-bar-caret" aria-hidden="true"><Icon name={props.open ? 'caret-up' : 'caret-down'} size={12} /></span>
      <span>{props.text}</span>
    </button>
  );
}
