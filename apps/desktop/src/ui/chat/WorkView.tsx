// The chat's work view, the last quiet lines of the conversation: who works for this chat and on what, in small graphics with about
// two words and in short sentences (Stanislaus 28.12.2026: "you only see it when you're at the very bottom of the chat … just what it
// needs right now"; "it doesn't always need words"). It stands inside the message list, after its last message (MessageList.tsx), so
// it scrolls away with the messages and takes nothing from whoever reads further up. First what needs the person, then up to three
// jobs, one line each, the rest in a few words that open them all (work-view.ts arranges, WorkRow.tsx draws): closed never more than
// about four lines. The jobs are the chat's running runs and open tasks (jobs.ts); a small helper picks the graphics and writes the
// words while somebody looks (glance.ts), without it the same lines stand with the jobs' own words. A new height comes calmly.
// The header's live line opens or closes the jobs here (toggleLines) and brings them into sight.
// Owns: the view, which jobs are open, its height and its clock. Never: invents a step, or shows work this chat's jobs do not list.

import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { agentName } from '../lib/store.ts';
import { runsIn } from '../lib/working.ts';
import { dayClock, dayZone } from '../lib/day-store.ts';
import { taskViews } from '../lib/task-map.ts';
import { heldIn } from '../tasks/asks.ts';
import { useLook } from './glance.ts';
import { chatJobs, foldJobs, foldStands, type ChatJob } from './jobs.ts';
import { arrange, LINES } from './work-view.ts';
import { WorkRow, whoOf, type Mark, type Place } from './WorkRow.tsx';

const TICK_MS = 30_000;
const GLIDE_MS = 240;
const clock = signal(Date.now());
/** The jobs the person opened (kept across chats and re-renders; a run that ends leaves with its row). */
const opened = signal<ReadonlySet<string>>(new Set());
/** The chats whose whole list the person opened. */
const unfolded = signal<ReadonlySet<string>>(new Set());

const flipped = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** True while one of these runs' jobs is open (the header's live line shows it as pressed). */
export function linesOpen(runIds: readonly string[]): boolean {
  return runIds.some((id) => opened.value.has(id));
}

/** The header's live line: opens every job of the chat's work view and goes to it, or closes them when one is open. */
export function toggleLines(runIds: readonly string[]): void {
  const next = new Set(opened.value);
  const open = linesOpen(runIds);
  for (const id of runIds) { if (open) next.delete(id); else next.add(id); }
  opened.value = next;
  // whoever reads further up does not see the end of the chat, where the view stands
  if (!open) requestAnimationFrame(() => document.querySelector('.message-column > .work-view')?.scrollIntoView({ block: 'end' }));
}

/** The view glides to a new height; the first time it stands, and for whoever wants no motion, it is simply there. */
function useCalmHeight(box: RefObject<HTMLDivElement>, chatId: string, stands: boolean): void {
  const last = useRef<{ chatId: string; height: number }>();
  const glide = useRef<Animation>();
  const heightOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).height); // the chat's zoom is not in it
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) { last.current = undefined; return; }
    const from = glide.current?.playState === 'running' ? heightOf(el) : last.current?.chatId === chatId ? last.current.height : undefined;
    glide.current?.cancel();
    const height = heightOf(el);
    last.current = { chatId, height };
    const list = el.closest('.message-scroller');
    const atEnd = !!list && list.scrollHeight - list.scrollTop - list.clientHeight < 2;
    if (from === undefined || Math.abs(from - height) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    glide.current = el.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${height}px`, overflow: 'hidden' }], { duration: GLIDE_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' });
    // measured at its smaller height, the list was already moved to its new end: back to the end of what still stands, so the messages glide along
    if (list && atEnd) list.scrollTop = list.scrollHeight;
  });
  useEffect(() => { // what loads inside an open job changes the height without this view's own render
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => { if (glide.current?.playState !== 'running' && last.current) last.current.height = heightOf(el); });
    watch.observe(el);
    return () => watch.disconnect();
  }, [stands]);
}

export function WorkView(props: { chat: Pick<ConversationSummary, 'id'> }) {
  const chatId = props.chat.id;
  const runs = runsIn(chatId);
  const now = Math.max(clock.value, dayClock.value, ...runs.map((run) => run.startedAt)); // dayClock: a to-do comes due while no view stands
  const zone = dayZone.value;
  const jobs = foldJobs(chatJobs({ chatId, runs, tasks: taskViews.value, now, zone, held: heldIn(chatId)?.id }));
  const folded = foldStands(jobs.rows, jobs.folded, now) ? jobs.folded : [];
  const shows = jobs.rows.length > 0 || folded.length > 0;
  const box = useRef<HTMLDivElement>(null);
  const led = useRef<{ chatId: string; key?: string }>();
  useLook(chatId, runs);
  useCalmHeight(box, chatId, shows);
  useEffect(() => {
    if (!shows) return;
    clock.value = Date.now();
    const timer = setInterval(() => { clock.value = Date.now(); }, TICK_MS);
    return () => clearInterval(timer);
  }, [shows]);
  if (!shows) return null;

  const source = {
    chatId, rows: jobs.rows, folded, lines: LINES, opened: opened.value,
    lead: led.current?.chatId === chatId ? led.current.key : undefined,
  };
  const short = arrange(source);
  const all = short.rest.length > 0 && unfolded.value.has(chatId);
  const { needs, lead, lines } = all ? arrange({ ...source, all }) : short;
  led.current = { chatId, key: lead?.key };
  const shown = [...needs, ...(lead ? [lead] : []), ...lines];
  const solo = shown.length === 1 && !short.rest.length;
  const mark: Mark = new Set(shown.map(whoOf)).size > 1 ? 'face' : 'dot';
  const row = (job: ChatJob, place: Place) => (
    <WorkRow key={job.key} chatId={chatId} job={job} place={place} now={now} zone={zone} mark={mark} solo={solo}
      open={opened.value.has(job.key)} onToggle={() => { opened.value = flipped(opened.peek(), job.key); }} />
  );
  return (
    <div class="work-view" ref={box} role="status" aria-label={runs.length ? 'Working now' : 'Jobs from this chat'}>
      {needs.map((job) => row(job, 'need'))}
      {lead && row(lead, 'lead')}
      {lines.map((job) => row(job, 'line'))}
      {short.rest.length > 0 && (
        <button type="button" class="work-rest" aria-expanded={all} title={all ? undefined : [...new Set(short.rest.map((job) => agentName(whoOf(job))))].join(', ')} onClick={() => { unfolded.value = flipped(unfolded.peek(), chatId); }}>
          {all ? 'Show less' : short.words}
        </button>
      )}
    </div>
  );
}
