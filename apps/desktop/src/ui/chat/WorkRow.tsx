// One job of the chat's work view (WorkView.tsx), one quiet line: about two words, a slim graphic and how far it is, as the small
// helper chose them (glance.ts); until it did, the job's title or its step in plain words (live-text.ts) beside a calm moving line. No agent's name
// stands there: it is in the title and in the opened job, with the times and the model. What needs the person stands in the warm
// colour with the word Answer. A tap opens the job where it stands (WorkMore.tsx); on a need it goes to where the person answers. Each
// job has its own Stop or Pause: with a mouse or the keyboard it shows, with the time, while the row is in hand; on touch once the job
// is open. The Stop for everything is the piece's own (ChatStop.tsx).
// Owns: a job's markup, its Pause and where a need's tap leads. Never: which jobs there are or where they stand (jobs.ts, work-view.ts).

import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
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
import { askLabel, glanceLine, type Said } from './glance.ts';
import { jobText, jobTitle, type ChatJob } from './jobs.ts';
import { barStopPart, barStopRun, jobTime, lineText, modelLine, plainText, runTimes, shownOf, withTemperature } from './live-text.ts';
import { MoonRow } from './MoonRow.tsx';
import { StopRun } from './StopRun.tsx';
import { WorkMore } from './WorkMore.tsx';
import { WorkMini, WorkPicture } from './WorkPicture.tsx';

export type Place = 'line' | 'need';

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
  const controls = [...view.querySelectorAll<HTMLButtonElement>('.work-asks, .work-tap, .work-rest')];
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

/** The words of a line and, quieter, what else fits. */
const Words = (props: { say: string; more?: string }) => (
  <span class="work-words"><span class="work-say">{props.say}</span>{props.more && <span class="work-meta tabular">{`\u00a0· ${props.more}`}</span>}</span>
);

/** The graphic behind its words, and behind that how far it is, where anybody can say. */
const Drawn = (props: { said: Said }) => (
  <><WorkMini picture={props.said.picture!} amount={props.said.amount} />{props.said.short && <span class="work-beside tabular">{props.said.short}</span>}</>
);

interface RowProps { chatId: string; job: ChatJob; place: Place; now: number; zone?: string; open: boolean; onToggle: () => void; /** A need under the line that says it in short: its whole question. */ whole?: boolean }

export function WorkRow(props: RowProps) {
  return props.job.run ? <RunRow {...props} /> : <TaskRow {...props} />;
}

/** A need's way to the answer. The whole line is the button; this says what the tap does. */
const Answer = (props: { word: string }) => <span class="work-chip">{props.word}</span>;

/** What a need asks: its question, where it is one – in a few words (glance.ts) or `whole`; a held step says so itself. */
function needWords(job: ChatJob, chatId: string, otherwise: string, whole: boolean): string {
  if (!job.ask || heldIn(chatId)?.id === job.ask) return otherwise;
  return (whole ? taskViews.value.get(job.ask)?.title : askLabel(job.ask)) || otherwise;
}

const taskWords = (job: ChatJob, now: number, zone?: string): string =>
  jobText(job, { tasks: taskViews.value, nameOf: agentName, now, zone, waitsForAi: heldTask(job.task!) });

/** What stands for a need where it shares its line with others. */
export const shortNeed = (job: ChatJob, chatId: string, now: number, zone?: string): string =>
  needWords(job, chatId, job.run ? plainText(job.run) : taskWords(job, now, zone), false);

function RunRow(props: RowProps) {
  const { chatId, job, place, now, open } = props;
  const run = job.run!;
  const need = place === 'need';
  const title = jobTitle(job, chatId);
  const name = agentName(run.agentId);
  const plain = plainText(run);
  const said = need ? undefined : glanceLine(run, chatId);
  const label = title ?? (said?.stage && !run.waiting ? undefined : run.split?.title); // the helper's words name a part better than its title
  const say = need ? needWords(job, chatId, plain, !!props.whole) : open ? said?.stage ?? label ?? plain : said?.label ?? (said?.picture ? undefined : said?.stage) ?? label ?? plain;
  // it works: something moves, also before the helper looked; opened, the picture stands below with its names
  const small: Said | undefined = open || need ? undefined : said?.picture ? said : run.waiting ? undefined : { picture: { kind: 'flow' } };
  const time = jobTime(run, say, now);
  const step = say === label && plain !== label ? plain : undefined;
  const id = `work-more-${run.runId}`;
  const part = barStopPart(run, can('splits.stop'));
  const stop = part ?? barStopRun(run, can('runs.cancel'));
  const full = [dotted(name, label, said?.stage ?? plain, said?.amount), lineText(run),
    runTimes(said && !run.waiting ? { ...run, stepSince: undefined } : run, now).title, withTemperature(modelLine(run), shownOf(run))].filter(Boolean).join('\n');
  return (
    <div class={`work-job ${place}${open ? ' open' : ''}`}>
      <div class="work-head">
        <button type="button" class={`work-tap${small ? ' drawn' : ''}${small && !said ? ' unsaid' : ''}`} data-run-id={run.runId} title={full}
          {...(need ? {} : { 'aria-expanded': open, 'aria-controls': id })} onClick={() => (need ? openNeed(chatId, job) : props.onToggle())}>
          <span class="sr-only">{`${name}: `}</span>
          <Words say={say} more={small || open ? undefined : step} />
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
  const text = taskWords(job, now, zone);
  const menu = useContextMenu(() => menuOfTask(task));
  const holds = !need && (paused ? task.assigneeKind !== 'human' && can('tasks.update') : mayPause(task));
  const ask = need ? needWords(job, chatId, text, !!props.whole) : task.title;
  return (
    <div class={`work-job ${place} task`} {...menu}>
      <div class="work-head">
        <button type="button" class="work-tap" data-task-id={task.id} title={`${name} · ${task.title}\n${text}`} onClick={() => (need ? openNeed(chatId, job) : openTask(task.id))}>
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
