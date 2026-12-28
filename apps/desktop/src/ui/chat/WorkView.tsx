// The chat's work view, right above its composer: who works for this chat and on what, in sentences (Stanislaus 28.12.2026: "a small
// AI can put in the graphic it wants … in several lines, depending on how much work is going on"). First what needs the person, then
// one job large with its picture, a few as lines, the rest in one sentence that opens them all (work-view.ts arranges, WorkRow.tsx
// draws). One quiet job is one calm line. The jobs are the chat's running runs and open tasks (jobs.ts); a small helper writes the
// words and picks the picture while somebody looks (glance.ts), without it the same view stands with the jobs' own words. It takes
// its room only while there is work, and changes its height calmly, so the text field under it stays where it is.
// The header's live line opens or closes the jobs here (toggleLines).
// Owns: the view, which jobs are open, its height and its clock. Never: invents a step, or shows work this chat's jobs do not list.

import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { agentName } from '../lib/store.ts';
import { runsIn } from '../lib/working.ts';
import { AgentAvatar } from '../lib/ui.tsx';
import { isMobile } from '../lib/platform.ts';
import { dayClock, dayZone } from '../lib/day-store.ts';
import { taskViews } from '../lib/task-map.ts';
import { heldIn } from '../tasks/asks.ts';
import { useLook } from './glance.ts';
import { chatJobs, foldJobs, foldStands, type ChatJob } from './jobs.ts';
import { arrange, LINES, LINES_PHONE } from './work-view.ts';
import { WorkRow, whoOf, type Place } from './WorkRow.tsx';

const TICK_MS = 30_000;
const GLIDE_MS = 240;
const FACES = 2;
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

/** The header's live line: opens every job of the chat's work view, or closes them when one is open. */
export function toggleLines(runIds: readonly string[]): void {
  const next = new Set(opened.value);
  const open = linesOpen(runIds);
  for (const id of runIds) { if (open) next.delete(id); else next.add(id); }
  opened.value = next;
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
    if (from === undefined || Math.abs(from - height) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    glide.current = el.animate([{ height: `${from}px`, overflow: 'hidden' }, { height: `${height}px`, overflow: 'hidden' }], { duration: GLIDE_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' });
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
    chatId, rows: jobs.rows, folded, lines: isMobile.value ? LINES_PHONE : LINES, opened: opened.value,
    nameOf: (job: ChatJob) => agentName(whoOf(job)), lead: led.current?.chatId === chatId ? led.current.key : undefined,
  };
  const short = arrange(source);
  const all = short.rest.length > 0 && unfolded.value.has(chatId);
  const { needs, lead, lines } = all ? arrange({ ...source, all }) : short;
  led.current = { chatId, key: lead?.key };
  const solo = !needs.length && !lines.length && !short.rest.length;
  const row = (job: ChatJob, place: Place) => (
    <WorkRow key={job.key} chatId={chatId} job={job} place={place} now={now} zone={zone} solo={solo && place === 'lead'}
      open={opened.value.has(job.key)} onToggle={() => { opened.value = flipped(opened.peek(), job.key); }} />
  );
  const open = all || jobs.rows.some((job) => opened.value.has(job.key));
  const faces = [...new Set(short.rest.map(whoOf))].slice(0, FACES);
  return (
    <div class={`work-view${open ? ' open' : ''}`} ref={box} role="status" aria-label={runs.length ? 'Working now' : 'Jobs from this chat'}>
      {needs.map((job) => row(job, 'need'))}
      {lead && row(lead, 'lead')}
      {lines.map((job) => row(job, 'line'))}
      {short.rest.length > 0 && (
        <button type="button" class="work-rest" aria-expanded={all} onClick={() => { unfolded.value = flipped(unfolded.peek(), chatId); }}>
          {!all && <span class="work-faces" aria-hidden="true">{faces.map((id) => <AgentAvatar key={id} agentId={id} size={16} />)}</span>}
          <span class="work-rest-words">{all ? 'Show less' : short.words}</span>
        </button>
      )}
    </div>
  );
}
