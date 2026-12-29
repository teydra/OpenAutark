// One job of the chat's work view (WorkView.tsx), one quiet line: a small graphic with about two words, or a short sentence, as the
// small helper chose it (glance.ts); without it the job's name and its step in plain words (live-text.ts). No agent's name stands
// there: a small face tells several agents apart, the name is in the title and in the opened job, with the times and the model.
// What needs the person has a small dot in the warning colour and the word Answer. A tap opens the job where it stands (WorkMore.tsx);
// on a need it goes to where the person answers. Each job has its own Stop or Pause: with a mouse or the keyboard it shows, with the
// time, while the row is in hand; on touch once the job is open.
// Owns: a job's markup, its Pause and where a need's tap leads. Never: which jobs there are or where they stand (jobs.ts, work-view.ts).

import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { isAskTask } from '../blocks/ask.ts';
import { useContextMenu } from '../lib/context-menu.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { agentName } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { AgentAvatar, Icon } from '../lib/ui.tsx';
import { heldTask } from '../lib/working.ts';
import { lineRoomOf } from '../tasks/ask-task-row.ts';
import { heldIn } from '../tasks/asks.ts';
import { jumpToMessage, openTask } from '../tasks/jump.ts';
import { act } from '../tasks/page-actions.ts';
import { mayPause, menuOfTask } from '../tasks/task-menu.ts';
import { besideWords, glanceLine, type Said } from './glance.ts';
import { jobText, jobTitle, type ChatJob } from './jobs.ts';
import { barStopPart, barStopRun, jobTime, lineText, modelLine, plainText, runTimes, shownOf, withTemperature } from './live-text.ts';
import { MoonRow } from './MoonRow.tsx';
import { StopRun } from './StopRun.tsx';
import { WorkMore } from './WorkMore.tsx';
import { WorkMini, WorkPicture } from './WorkPicture.tsx';

export type Place = 'lead' | 'line' | 'need';

/** Whose job it is: the agent at work, else who has the task, else who gave it. */
export function whoOf(job: ChatJob): string {
  const { run, task } = job;
  return run?.agentId ?? (task!.assigneeKind === 'agent' && task!.assigneeId ? task!.assigneeId : task!.createdBy);
}

const dotted = (...words: Array<string | false | undefined>) => words.filter(Boolean).join(' · ');

/** Where the person answers: the held step's card here, the question's line in this chat, else the to-do or the task itself. */
export function openNeed(chatId: string, job: ChatJob): void {
  const card = job.ask && heldIn(chatId)?.id === job.ask && document.querySelector('.held-step');
  if (card) { card.scrollIntoView({ block: 'center' }); return; }
  const ask = job.ask ? taskViews.peek().get(job.ask) : undefined;
  if (ask?.messageId && isAskTask(ask) && lineRoomOf(ask) === chatId) { jumpToMessage(chatId, ask.messageId); return; }
  const target = job.ask ?? job.task?.id ?? job.run?.taskId;
  if (target) openTask(target);
}

/** After the focused Stop leaves, continue with the same job (if still shown), the next job,
 *  or the last surviving job. Never take focus from somewhere the person already moved to. */
function focusAfterStop(button: HTMLButtonElement): void {
  const view = button.closest('.work-view');
  if (!view) return;
  const tap = button.closest('.work-head')?.querySelector('.work-tap');
  const controls = [...view.querySelectorAll<HTMLButtonElement>('.work-tap, .work-rest')];
  const index = Math.max(controls.findIndex((control) => control === tap), 0);
  const order = [...controls.slice(index), ...controls.slice(0, index).reverse()];
  const composer = view.closest('.chat-column')?.querySelector<HTMLTextAreaElement>('.composer-input');
  const doc = button.ownerDocument;
  queueMicrotask(() => {
    if (button.isConnected || doc.activeElement !== doc.body) return;
    const target = order.find((control) => control.isConnected) ?? (composer?.isConnected && !composer.disabled ? composer : undefined);
    target?.focus();
  });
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

/** What stands before the words: a face where several agents work here, else a dot that breathes while somebody works. */
export type Mark = 'face' | 'dot' | 'none';

function Marked(props: { mark: Mark; need: boolean; agentId: string; working: boolean }) {
  if (props.need) return <span class="work-mark" aria-hidden="true"><i class="work-ask" /></span>;
  if (props.mark === 'none') return null;
  return (
    <span class="work-mark" aria-hidden="true">
      {props.mark === 'face' ? <AgentAvatar agentId={props.agentId} size={16} working={props.working} /> : <i class={`work-dot${props.working ? '' : ' waiting'}`} />}
    </span>
  );
}

/** The words of a line and, quieter, what else fits. */
const Words = (props: { say: string; more?: string }) => (
  <span class="work-words"><span class="work-say">{props.say}</span>{props.more && <span class="work-meta tabular">{`\u00a0· ${props.more}`}</span>}</span>
);

/** A small graphic behind its words, and behind that the little it cannot say itself. */
function Drawn(props: { said: Said }) {
  const { picture, amount, label } = props.said;
  const beside = label ? besideWords(picture!) : undefined; // beside a whole sentence the graphic stands alone
  return <><WorkMini picture={picture!} amount={amount} />{beside && <span class="work-meta work-beside tabular">{beside}</span>}</>;
}

interface RowProps { chatId: string; job: ChatJob; place: Place; now: number; mark: Mark; zone?: string; solo?: boolean; open: boolean; onToggle: () => void }

export function WorkRow(props: RowProps) {
  return props.job.run ? <RunRow {...props} /> : <TaskRow {...props} />;
}

/** A need's way to the answer. The whole line is the button; this says what the tap does. */
const Answer = (props: { word: string }) => <span class="work-chip">{props.word}</span>;

/** What a need asks: its question's own words, where it is one; a held step says so itself. */
function needWords(job: ChatJob, chatId: string, otherwise: string): string {
  if (!job.ask || heldIn(chatId)?.id === job.ask) return otherwise;
  return taskViews.value.get(job.ask)?.title ?? otherwise;
}

function RunRow(props: RowProps) {
  const { chatId, job, place, now, open } = props;
  const run = job.run!;
  const need = place === 'need';
  const title = jobTitle(job, chatId);
  const name = agentName(run.agentId);
  const plain = plainText(run);
  const said = need ? undefined : glanceLine(run, chatId);
  const label = title ?? (said?.stage && !run.waiting ? undefined : run.split?.title); // the helper's words name a part better than its title
  const say = need ? needWords(job, chatId, plain) : said?.stage ?? label ?? plain;
  const small = !open && !need && said?.picture ? said : undefined; // opened, the picture stands below with its names
  const time = jobTime(run, say, now);
  const step = say === label && plain !== label ? plain : undefined;
  const id = `work-more-${run.runId}`;
  const part = barStopPart(run, can('splits.stop'));
  const stop = part ?? barStopRun(run, can('runs.cancel'));
  const full = [dotted(name, label, said?.stage ?? plain, said?.amount), lineText(run),
    runTimes(said && !run.waiting ? { ...run, stepSince: undefined } : run, now).title, withTemperature(modelLine(run), shownOf(run))].filter(Boolean).join('\n');
  return (
    <div class={`work-job ${place}${open ? ' open' : ''}${props.solo ? ' solo' : ''}`}>
      <div class="work-head">
        <button type="button" class={`work-tap${small ? (small.label ? ' drawn' : ' both') : ''}`} data-run-id={run.runId} title={full}
          {...(need ? {} : { 'aria-expanded': open, 'aria-controls': id })} onClick={() => (need ? openNeed(chatId, job) : props.onToggle())}>
          <Marked mark={props.solo && small?.label ? 'none' : props.mark} need={need} agentId={run.agentId} working={!run.waiting} />
          <span class="sr-only">{`${name}: `}</span>
          <Words say={small?.label ?? say} more={small || open ? undefined : step} />
          {small && <Drawn said={small} />}
          {need && <Answer word={job.ask && heldIn(chatId)?.id === job.ask ? 'Review' : 'Answer'} />}
        </button>
        <End time={need ? undefined : time} waits={run.waiting}>
          {stop && <StopRun key={stop} runId={stop} part={part} beforeFocusLost={focusAfterStop} name={[name, run.split?.title ?? title].filter(Boolean).join(': ')}
            shown={run.taskId ? undefined : { agentId: run.agentId, chatId }} />}
        </End>
      </div>
      {open && !need && <p class="work-about tabular">{dotted(name, label !== say && label, step, said?.picture?.kind !== 'bar' && said?.amount, time)}</p>}
      {open && !need && said?.picture && said.picture.kind !== 'flow' && <WorkPicture picture={said.picture} amount={said.amount} />}
      <MoonRow runId={run.runId} />
      {open && !need && <WorkMore id={id} run={run} name={name} />}
    </div>
  );
}

/** A job without a run here: it needs the person, waits, is paused or is open. Its tap opens the task. */
function TaskRow(props: RowProps) {
  const { chatId, job, place, now, zone } = props;
  const task = job.task!;
  const need = place === 'need';
  const paused = job.state === 'paused';
  const name = agentName(whoOf(job));
  const text = jobText(job, { tasks: taskViews.value, nameOf: agentName, now, zone, waitsForAi: heldTask(task) });
  const menu = useContextMenu(() => menuOfTask(task));
  const holds = !need && (paused ? task.assigneeKind !== 'human' && can('tasks.update') : mayPause(task));
  const ask = need ? needWords(job, chatId, text) : task.title;
  return (
    <div class={`work-job ${place} task${props.solo ? ' solo' : ''}`} {...menu}>
      <div class="work-head">
        <button type="button" class="work-tap" data-task-id={task.id} title={`${name} · ${task.title}\n${text}`} onClick={() => (need ? openNeed(chatId, job) : openTask(task.id))}>
          <Marked mark={props.mark} need={need} agentId={whoOf(job)} working={false} />
          <span class="sr-only">{`${name}: `}</span>
          <Words say={ask} more={need ? undefined : text} />
          {need && <Answer word="Answer" />}
        </button>
        <End>{holds && <HoldButton key={task.id} id={task.id} title={task.title} paused={paused} />}</End>
      </div>
    </div>
  );
}

/** A row's end: the time and, in the same place, its one direct action. */
function End(props: { time?: string; waits?: boolean; children?: ComponentChildren }) {
  if (!props.time && !props.children) return null;
  return (
    <span class="work-end">
      {props.time && <span class="work-time tabular" data-waiting={props.waits || undefined}>{props.time}</span>}
      {props.children && <span class="work-act">{props.children}</span>}
    </span>
  );
}
