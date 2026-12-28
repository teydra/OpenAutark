// The chat's live bar right above its composer (owner 13.11.2026: "eine Leiste über dem Textfeld … dass eine KI
// arbeitet"): one slim line per agent – or part of a split agent – working for this chat right now, "● Lena · Looking
// through files · 2 min" (a part: "● Lena · Press DACH · …"). The lines are the chat's running runs (lib/working.ts
// runsIn); where a run shows is the runtime's one rule (runtime/chat/live.ts, the run's `chats`): the work came from this
// chat, took in a line of it, or was given away from it (Felix on the task Konrad gave him here). Its Stop names the line's agent and this chat (StopRun.tsx). A line is a button to
// the agent's Work page with its activity log (the log lives there since F11, 16.11.2026); its title says what it runs on (model · effort · temperature). Feedback F21
// (16.11.2026): at its right end, in a fixed slot, that agent's own Stop (StopRun.tsx – only this run, others keep
// working; a split part's Stop ends that part alone, 27.12.2026). A run on another of the person's PCs shows here too
// (runtime/devices/sync/live.ts) and its Stop reaches that PC. The bar
// takes its height only while someone works and sits between the messages and the composer, so the person's newest
// line stays right above it; nothing in it moves on a click. The minutes advance on one 30 s clock while it shows.
// b1 G3 (20.12.2026): the time says it is the whole run's ("12 min total"); a step that runs a minute or longer is named
// before it ("this step 9 min · 12 min total", live-text.ts runTimes). 2.1.189: while its step waits, the time says
// "waiting 17 min" and the dot rests: a grey ring. In a narrow chat (a phone, a small window) the words of the step come
// first: "Waiting for the checks o… 17 min" – the total and a second "waiting" are hidden there (the title has both), and
// Stop is its icon alone (live-bar.css).
// 22.11.2026: a context fold's line says "Folding its context" instead of its step (its steps stay in the ▾ list).
// Owner 19.11.2026: each line starts with a ▾ in a fixed cell that opens it a little – its recent steps to scroll and
// "Watch live" (LiveBarMore.tsx); the cell only swaps ▾ for ▴, and an open line stays open while its run runs.
// 20.11.2026: the bar is the one place for who works – the header's live line (LiveLine.tsx) opens or closes every
// line of this chat's bar (toggleLines); the working popover that drew the same rows a second time is gone. A click
// inside an open line keeps the bar's height (keptHeight) until a line opens, closes or ends: a part's steps or older
// steps open inside it and scroll there, never moving the rows above the click.
// 27.12.2026: a line is a job (jobs.ts) and names
// it, so five jobs of one agent are five lines, each with its own Stop. A job that needs the person stands first, in the
// attention colour with a bell, also while nothing runs; its tap goes to the question. What waits, is paused or is open folds
// under one quiet line (LiveBarJobs.tsx). Normal work says, while somebody looks, what is being done
// in a few words, with a count or a percentage and a small meter where one is real (glance.ts).
// 28.12.2026 ("Konrad, Create Compact, Konrad, One, blablabla"): the line is in the person's words. The helper's words stand
// in place of a part's title, which one agent wrote for another; without them the title stands without its number and the step
// in plain words after it (live-text.ts plainText). An agent's name stands once above its rows. The exact step is in the title and behind ▾.
// 28.12.2026: a Moonwalk job a run does on a phone has its own row right under that run's line, with its own Stop (MoonRow.tsx).
// Owns: the bar's markup, which lines are open, its kept height and its clock. Never: invents a step, or shows work this chat's jobs do not list.

import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { agentName } from '../lib/store.ts';
import { runsIn } from '../lib/working.ts';
import { go } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { Icon } from '../lib/ui.tsx';
import { StopRun } from './StopRun.tsx';
import { LiveBarMore } from './LiveBarMore.tsx';
import { MoonRow } from './MoonRow.tsx';
import { FoldLine, GlanceMeter, JobRow, NeedsBell, openNeed } from './LiveBarJobs.tsx';
import { glanceLine, useLook } from './glance.ts';
import { dayClock, dayZone } from '../lib/day-store.ts';
import { taskViews } from '../lib/task-map.ts';
import { heldIn } from '../tasks/asks.ts';
import { chatJobs, foldJobs, foldStands, foldText, jobTitle } from './jobs.ts';
import { barStopPart, barStopRun, keptHeight, lineText, modelLine, openLines, plainText, runTimes, shownOf, timePieces, withTemperature } from './live-text.ts';
import type { KeptBar } from './live-text.ts';

const TICK_MS = 30_000;
const clock = signal(Date.now());
/** The runs whose line the person opened (kept across chats and re-renders; a run that ends leaves with its line). */
const opened = signal<ReadonlySet<string>>(new Set());

function toggle(runId: string): void {
  const next = new Set(opened.value);
  if (!next.delete(runId)) next.add(runId);
  opened.value = next;
}

/** The chats whose waiting, paused and open jobs the person unfolded. */
const unfolded = signal<ReadonlySet<string>>(new Set());

function unfold(chatId: string): void {
  const next = new Set(unfolded.value);
  if (!next.delete(chatId)) next.add(chatId);
  unfolded.value = next;
}

/** True while one of these runs' lines is open (the header's live line shows it as pressed). */
export function linesOpen(runIds: readonly string[]): boolean {
  return runIds.some((id) => opened.value.has(id));
}

/** The header's live line: opens every line of the chat's bar, or closes them when one is open. */
export function toggleLines(runIds: readonly string[]): void {
  const next = new Set(opened.value);
  const open = linesOpen(runIds);
  for (const id of runIds) { if (open) next.delete(id); else next.add(id); }
  opened.value = next;
}

/** After the focused Stop leaves, continue with the same job (if still shown), the next job,
 *  or the last surviving job. Never take focus from somewhere the person already moved to. */
function focusAfterStop(button: HTMLButtonElement): void {
  const bar = button.closest('.live-bar');
  if (!bar) return;
  const line = button.closest('.live-bar-row')?.querySelector('.live-bar-line');
  const controls = [...bar.querySelectorAll<HTMLButtonElement>('.live-bar-line, .live-bar-fold')];
  const index = controls.findIndex((control) => control === line);
  const order = [...controls.slice(Math.max(index, 0)), ...controls.slice(0, Math.max(index, 0)).reverse()];
  const composer = bar.closest('.chat-column')?.querySelector<HTMLTextAreaElement>('.composer-input');
  const doc = button.ownerDocument;
  queueMicrotask(() => {
    if (button.isConnected || doc.activeElement !== doc.body) return;
    const target = order.find((control) => control.isConnected) ?? (composer?.isConnected && !composer.disabled ? composer : undefined);
    target?.focus();
  });
}

export function LiveBar(props: { chat: Pick<ConversationSummary, 'id'> }) {
  const runs = runsIn(props.chat.id);
  const now = Math.max(clock.value, dayClock.value, ...runs.map((run) => run.startedAt)); // dayClock: a to-do comes due while no bar stands
  const zone = dayZone.value;
  const { rows, folded } = foldJobs(chatJobs({ chatId: props.chat.id, runs, tasks: taskViews.value, now, zone, held: heldIn(props.chat.id)?.id }));
  const folds = foldStands(rows, folded, now);
  const shows = rows.length > 0 || folds;
  const [kept, setKept] = useState<KeptBar>();
  useLook(props.chat.id, runs);
  useEffect(() => {
    if (!shows) return;
    clock.value = Date.now();
    const timer = setInterval(() => { clock.value = Date.now(); }, TICK_MS);
    return () => clearInterval(timer);
  }, [shows]);
  if (!shows) return null;
  const stops = can('runs.cancel');
  const partStops = can('splits.stop');
  const open = opened.value;
  const unfolds = folds && unfolded.value.has(props.chat.id);
  const oneAgent = new Set([...rows, ...(unfolds ? folded : [])].map((job) => job.run?.agentId ?? job.task?.assigneeId)).size === 1;
  const lines = openLines(runs, open);
  const height = keptHeight(kept, lines);
  // A click inside an open line (a part's row, older steps) keeps the bar's height first: the bar grows upward from the
  // composer, so what opens there would move every row above the click; inside the kept height it scrolls instead.
  const keep = (event: MouseEvent) => {
    const bar = event.currentTarget as HTMLElement;
    if (lines && (event.target as Element).closest('.live-bar-more')) setKept({ lines, height: parseFloat(getComputedStyle(bar).height) });
  };
  return (
    <div class={`live-bar${lines || unfolds ? ' open' : ''}${oneAgent ? ' one-agent' : ''}`} style={height ? { height: `${height}px` } : undefined} onClickCapture={keep}
      role="status" aria-label={runs.length ? 'Working now' : 'Jobs from this chat'}>
      {rows.map((job, at) => {
        const run = job.run;
        if (!run) return <JobRow key={job.key} chatId={props.chat.id} job={job} now={now} zone={zone} />;
        const needs = job.state === 'needs-you';
        const title = jobTitle(job, props.chat.id);
        const name = agentName(run.agentId);
        const step = lineText(run); // exact, for the title
        const said = needs ? undefined : glanceLine(run, props.chat.id);
        const line: NonNullable<typeof said> = said ?? { stage: plainText(run) };
        const label = title ?? (said?.stage && !run.waiting ? undefined : run.split?.title); // the helper's words name a part better than its title
        const text = [line.stage, line.amount].filter(Boolean).join(' · ');
        const again = at > 0 && (rows[at - 1].run?.agentId ?? rows[at - 1].task?.assigneeId) === run.agentId;
        const model = withTemperature(modelLine(run), shownOf(run));
        const part = barStopPart(run, partStops);
        const stop = part ?? barStopRun(run, stops);
        const isOpen = open.has(run.runId);
        const times = runTimes(said && !run.waiting ? { ...run, stepSince: undefined } : run, now); // b1 G3: the whole run, and one step that runs long – named only beside that step
        const time = timePieces(times.text, text);
        const identity = <>
          {needs ? <NeedsBell /> : <span class={`live-bar-dot${run.waiting ? ' waiting' : ''}`} aria-hidden="true" />}
          <span class="live-bar-name">{name}</span>
          {label && <span class="live-bar-job">{label}</span>}
        </>;
        return (
          <div key={run.runId} class="live-bar-item">
            <div class={`live-bar-row${needs ? ' needs' : ''}${again ? ' again' : ''}`}>
              <button type="button" class="live-bar-caret" aria-expanded={isOpen} aria-controls={`live-more-${run.runId}`}
                aria-label={isOpen ? `Close what ${name} does` : `Open what ${name} does`} onClick={() => toggle(run.runId)}>
                <Icon name={isOpen ? 'caret-up' : 'caret-down'} size={12} />
              </button>
              <button type="button" class={`live-bar-line${needs ? '' : ' has-progress'}${label ? '' : ' lead'}${said ? '' : ' plain'}`} data-run-id={run.runId} onClick={() => (needs ? openNeed(props.chat.id, job) : go.work(run.agentId))}
                title={[[name, label, text].filter(Boolean).join(' · '), step, times.title, model].filter(Boolean).join('\n')}>
                {!needs ? <>
                  <span class="live-bar-identity">{identity}</span>
                  <span class="live-bar-progress">
                    {line.stage && <span class="live-bar-text">{line.stage}</span>}
                    {line.amount && <span class="live-bar-amount tabular">{line.amount}</span>}
                    {line.meter && <GlanceMeter meter={line.meter} />}
                  </span>
                </> : <>{identity}<span class="live-bar-text">{text}</span></>}
                <span class="live-bar-time tabular" data-waiting={run.waiting || undefined}>{time.said && <span class="live-bar-more-time">{time.said}</span>}{time.now}{time.total && <span class="live-bar-more-time">{time.total}</span>}</span>
              </button>
              {stops && <span class="live-bar-stop">{stop && <StopRun key={stop} runId={stop} part={part} beforeFocusLost={focusAfterStop} name={[name, run.split?.title ?? title].filter(Boolean).join(': ')} shown={run.taskId ? undefined : { agentId: run.agentId, chatId: props.chat.id }} />}</span>}
            </div>
            <MoonRow runId={run.runId} />
            {isOpen && <LiveBarMore run={run} name={name} />}
          </div>
        );
      })}
      {folds && <FoldLine text={foldText(folded, rows.length === 0)} open={unfolds} onToggle={() => unfold(props.chat.id)} />}
      {unfolds && folded.map((job) => <JobRow key={job.key} chatId={props.chat.id} job={job} now={now} zone={zone} />)}
    </div>
  );
}
