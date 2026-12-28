// "Who is working": every agent at work in one place – who it is, what it works on in plain words, for how long, on which
// other PC, and Stop for each single one. The entry is one quiet line (WhoWorksEntry: faces and "5 working · 2 waiting"),
// above the phone's tab bar and at the foot of the desktop's sidebar; it takes no room while nobody works. It opens the view
// (WhoWorksPanel, mounted once in shell/Shell.tsx) in the one panel area, and so does openWhoWorks() from anywhere else.
// A line opens its task or chat, a name the agent's page; on a phone the view closes first, on a wide window it stays beside.
// An agent's parts fold into one line under it; one that waits for the person stands above that line. Its commands and cloud jobs (lib/agent-jobs.ts) stand there too, also after its
// turn has ended: put a job into `agentJobs` and it has its row here, give `jobDoor` its actions and the row opens them.
// Under them one line leads to the watches in Tasks, when there are any.
// The grouping and the counts are who-works.ts; what a run does is chat/live-text.ts, as everywhere.
// Owns: the entry, the view and its rows. Never: loads runs or jobs, or shows a run or a chat its lists do not hold.

import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { barStopPart, barStopRun, doingText, runTimes, sinceText } from '../chat/live-text.ts';
import { StopRun } from '../chat/StopRun.tsx';
import { agentJobs, jobDoor, type AgentJob } from '../lib/agent-jobs.ts';
import { chatTitle, taskTitle } from '../lib/chat-naming.ts';
import { conversationMap } from '../lib/chat-map.ts';
import { useDevices } from '../lib/devices.ts';
import { resetClock } from '../lib/limits.ts';
import { Panel } from '../lib/panel.tsx';
import { go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { activity, agentName, isMobile } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { AgentAvatar, Icon } from '../lib/ui.tsx';
import { openWork } from '../lib/working.ts';
import { partLabel } from '../splits/split-text.ts';
import { askOf, isHeld } from '../tasks/asks.ts';
import { canOpenChat, openTask } from '../tasks/jump.ts';
import { showWatches, watchCount } from '../tasks/TaskWatches.tsx';
import { pcLabel } from './runs-on.ts';
import { countParts, groupWork, heldWord, JOB_TEXT, partsText, QUEUED_TEXT, rests, shortCounts, type AgentWork, type Work } from './who-works.ts';

const TICK_MS = 30_000;
const FACES = 3;

const viewOpen = signal(false);
/** Opens the view, from anywhere in the app. */
export const openWhoWorks = (): void => { viewOpen.value = true; };
/** Closes it: for a link inside an opened row that leads to another screen on a phone. */
export const closeWhoWorks = (): void => { viewOpen.value = false; };
/** Goes to a screen: a phone's view lies over it and closes, a wide window keeps it beside. */
const leaveTo = (open: () => void) => (): void => { if (isMobile.peek()) closeWhoWorks(); open(); };

const workNow = (): Work => groupWork({ runs: activity.value, jobs: agentJobs.value, open: openWork.value, needsYou: isHeld });
const everyone = (work: Work): AgentWork[] => [...work.needs, ...work.atWork, ...work.held];

/** The quiet line that says how many work; nothing while nobody does. */
export function WhoWorksEntry() {
  const work = workNow();
  const parts = countParts(work);
  const said = parts.map((part) => part.text).join(', ');
  const { ruler, fits } = useFits(said);
  if (!parts.length) return null;
  return (
    <button type="button" class="who-entry" aria-haspopup="dialog" aria-label={`Who is working: ${said}`} title={said} onClick={openWhoWorks}>
      <span class="who-faces" aria-hidden="true">
        {everyone(work).slice(0, FACES).map((one) => <AgentAvatar key={one.agentId} agentId={one.agentId} size={22} />)}
      </span>
      <span class="who-counts tabular">
        <span class="who-ruler" ref={ruler}>{parts.map((part) => part.text).join(' · ')}</span>
        {(fits ? parts : shortCounts(parts)).map((part) => <span key={part.state} class={part.state}>{part.text}</span>)}
      </span>
      <Icon name="caret-right" size={14} />
    </button>
  );
}

/** Whether the whole line has room: an unseen copy of it is measured, so the shorter line never changes the answer. */
function useFits(said: string) {
  const ruler = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const element = ruler.current;
    if (!element) return undefined;
    const measure = () => setFits(element.scrollWidth <= element.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [said]);
  return { ruler, fits };
}

/** The view, once for the app. */
export function WhoWorksPanel() {
  return <Panel open={viewOpen.value} onClose={closeWhoWorks} title="Who is working" class="who-panel">{viewOpen.value && <Everyone />}</Panel>;
}

function Everyone() {
  const [clock, setClock] = useState(Date.now);
  useDevices(); // the names of the other PCs
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const work = workNow();
  const now = Math.max(clock, ...activity.value.map((run) => run.startedAt));
  const watches = watchCount();
  const list = (title: string, agents: AgentWork[], tone = '') => agents.length > 0 && (
    <section class={`who-group ${tone}`} aria-label={title} key={title}>
      <h3>{title}</h3>
      {agents.map((one) => <AgentBlock key={one.agentId} work={one} now={now} />)}
    </section>
  );
  return (
    <div class="who-list">
      {list('Needs you', work.needs, 'needs')}
      {list('At work', work.atWork)}
      {list(heldWord(work.held) === 'at a limit' ? 'At a limit' : 'Waiting for AI', work.held)}
      {!everyone(work).length && <p class="empty-state">Nobody is working right now.</p>}
      {watches > 0 && (
        <button type="button" class="who-watches" onClick={leaveTo(showWatches)}>
          <Icon name="clock" size={16} /><span>{watches === 1 ? '1 watch' : `${watches} watches`} in Tasks</span><Icon name="caret-right" size={14} />
        </button>
      )}
    </div>
  );
}

function AgentBlock({ work, now }: { work: AgentWork; now: number }) {
  const { agentId, held } = work;
  const name = agentName(agentId);
  const page = leaveTo(() => go.work(agentId));
  return (
    <div class="who-agent">
      <AgentAvatar agentId={agentId} size={36} working={work.state === 'working'} onClick={page} />
      <div class="who-lines">
        <button type="button" class="who-name" title={`Open ${name}'s work`} onClick={page}>{name}</button>
        {work.runs.map((run) => <RunRow key={run.runId} run={run} title={workTitle(run)} name={name} now={now} />)}
        {work.parts.length > 0 && <Parts work={work} now={now} />}
        {work.jobs.map((job) => <JobRow key={job.id} job={job} now={now} />)}
        {held && !work.runs.length && !work.parts.length && (
          <button type="button" class="who-line" onClick={leaveTo(() => (held.taskIds[0] ? openTask(held.taskIds[0]) : go.work(agentId)))}>
            {held.taskIds[0] && taskTitle(held.taskIds[0]) && <span class="who-title">{taskTitle(held.taskIds[0])}</span>}
            <span class="who-why">{held.why}{held.until !== undefined && held.until > now ? ` Next try ${resetClock(held.until, now)}.` : ''}</span>
          </button>
        )}
      </div>
    </div>
  );
}

const chatOf = (run: AgentActivity): string | undefined => [run.conversationId, ...(run.chats ?? [])].find(canOpenChat);

/** What a run works on: its task, else its chat ("Chat with you" where that is only the agent's name again); undefined where this window may not know. */
function workTitle(run: AgentActivity): string | undefined {
  const task = run.taskId && taskTitle(run.taskId);
  if (task) return task;
  const chat = conversationMap.value.get(chatOf(run) ?? '');
  if (!chat) return undefined;
  const title = chatTitle(chat);
  return title === agentName(run.agentId) ? 'Chat with you' : title;
}

/** Where a run's line leads: the question it waits on, its task, its chat, else its agent's page. */
function openRun(run: AgentActivity): void {
  const chat = chatOf(run);
  const ask = askOf(run);
  if (ask) openTask(ask);
  else if (run.taskId && taskTitle(run.taskId)) openTask(run.taskId);
  else if (chat) go.chat(chat);
  else go.work(run.agentId);
}

const Dot = ({ state }: { state: 'on' | 'rests' | 'needs' }) => (state === 'needs'
  ? <Icon name="bell" size={13} class="who-bell" /> : <span class={`live-bar-dot${state === 'rests' ? ' waiting' : ''}`} aria-hidden="true" />);

function RunRow({ run, title, name, now }: { run: AgentActivity; title?: string; name: string; now: number }) {
  const needs = isHeld(run);
  const times = runTimes(run, now);
  const doing = !needs && run.queued !== undefined && !run.step && !run.note.trim() ? QUEUED_TEXT[run.queued] : doingText(run);
  const part = barStopPart(run, can('splits.stop'));
  const own = barStopRun(run, can('runs.cancel'));
  const chatId = run.chats?.[0];
  return (
    <div class={`who-row${needs ? ' needs' : ''}`}>
      <button type="button" class="who-line" title={times.title} onClick={leaveTo(() => openRun(run))}>
        {title && <span class="who-title">{title}</span>}
        <span class="who-now">
          <Dot state={needs ? 'needs' : rests(run) ? 'rests' : 'on'} />
          <span class="who-doing">{doing}</span>
          <span class="who-since tabular">{sinceText(run.startedAt, now)}</span>
        </span>
        {run.deviceId && <span class="who-where">on {pcLabel(run.deviceId)}</span>}
      </button>
      {(own || part) && <StopRun runId={run.runId} part={part} name={part ? partLabel(run.split!) : name} shown={!part && chatId ? { agentId: run.agentId, chatId } : undefined} />}
    </div>
  );
}

/** A line that opens what stands under it; with a title, that has its own line above, as in a run's row. */
function Fold(props: { icon?: ComponentChildren; title?: string; text: string; open: boolean; onToggle: () => void; children: ComponentChildren }) {
  return (
    <>
      <button type="button" class="who-line who-fold" title={props.title} aria-expanded={props.open} onClick={props.onToggle}>
        {props.title && <span class="who-title">{props.title}</span>}
        <span class="who-now">
          {props.icon}
          <span class="who-doing tabular">{props.text}</span>
          <Icon name={props.open ? 'caret-up' : 'caret-down'} size={14} />
        </span>
      </button>
      {props.open && <div class="who-under">{props.children}</div>}
    </>
  );
}

/** An agent's running parts as one line, with what they work on where no turn of its own above says it; those that wait for the person stand before it, each with its row. */
function Parts({ work, now }: { work: AgentWork; now: number }) {
  const [open, setOpen] = useState(false);
  const needing = work.parts.filter(isHeld);
  const others = work.parts.filter((part) => !needing.includes(part));
  const row = (part: AgentActivity) => <RunRow key={part.runId} run={part} title={partLabel(part.split!)} name={agentName(work.agentId)} now={now} />;
  return (
    <>
      {needing.map(row)}
      {others.length > 0 && (
        <Fold icon={<Dot state={others.every(rests) ? 'rests' : 'on'} />} title={work.runs.length ? undefined : workTitle(others[0]!)} text={partsText(others, needing.length > 0)} open={open} onToggle={() => setOpen(!open)}>
          {others.map(row)}
        </Fold>
      )}
    </>
  );
}

/** One command or cloud job under its agent; a tap opens what `jobDoor` has on it, with its own Stop. */
function JobRow({ job, now }: { job: AgentJob; now: number }) {
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(false);
  const { stop, detail } = jobDoor.value;
  const stopping = asked || job.state === 'stopping';
  const where = job.kind === 'cloud' ? 'cloud machine' : job.deviceId ? `on ${pcLabel(job.deviceId)}` : '';
  const icon = <Icon name={job.kind === 'cloud' ? 'globe' : 'terminal-window'} size={14} />;
  const state = JOB_TEXT[stopping ? 'stopping' : job.state];
  const note = [state, where, state ? '' : sinceText(job.startedAt, now)].filter(Boolean).join(' · ');
  if (!stop && !detail) {
    return <div class="who-line who-job"><span class="who-title">{job.label}</span><span class="who-now">{icon}<span class="who-doing tabular">{note}</span></span></div>;
  }
  const end = async () => {
    setAsked(true);
    try { await stop!(job); } catch (error) { toastError(error, 'Could not stop this job'); } finally { setAsked(false); }
  };
  return (
    <Fold icon={icon} title={job.label} text={note} open={open} onToggle={() => setOpen(!open)}>
      {detail?.(job)}
      {stop && <button type="button" class="stop-run" disabled={stopping} onClick={() => void end()}><Icon name="stop-circle" size={14} /><span>{stopping ? 'Stopping…' : 'Stop this job'}</span></button>}
    </Fold>
  );
}
