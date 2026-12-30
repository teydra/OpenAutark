// The small piece above the composer: what is being done for this chat, whether something needs the person, and the one Stop for all of
// it (Stanislaus 28./29.12.2026: "just what it needs right now", "it doesn't always need words", "simply one button in a chat"). One
// thing without a frame: a line per job – about two words, a slim bar, how far it is –, above them in the warm colour what needs the
// person, at the end a round Stop (ChatStop.tsx). It stands outside the message list, so it is in sight wherever they read, and is
// never higher than four lines (work-view.ts arranges, WorkRow.tsx draws). Nobody works and nothing is asked: it is not there.
// The jobs are the chat's running runs and open tasks (jobs.ts); a small helper picks the graphics and writes the words while somebody
// looks (glance.ts), until then a calm moving line stands beside the step's own words. Work of the same agents that belongs to another
// chat is one line without its content, because the Stop ends it too. A new height comes calmly.
// Owns: the piece, which jobs are open, its height and its clock. Never: invents a step, or shows work this chat's jobs do not list.

import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { signal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { agentName } from '../lib/store.ts';
import { runsIn } from '../lib/working.ts';
import { dayClock, dayZone } from '../lib/day-store.ts';
import { taskViews } from '../lib/task-map.ts';
import { heldIn } from '../tasks/asks.ts';
import { StopSign, useChatStop } from './ChatStop.tsx';
import { useLook } from './glance.ts';
import { chatJobs, foldJobs, foldStands, type ChatJob } from './jobs.ts';
import { arrange, LINES } from './work-view.ts';
import { WorkRow, shortNeed, whoOf, type Place } from './WorkRow.tsx';
import { WorkMini } from './WorkPicture.tsx';

const TICK_MS = 30_000;
const GLIDE_MS = 240;
const clock = signal(Date.now());
/** The jobs the person opened (kept across chats and re-renders; a run that ends leaves with its row). */
const opened = signal<ReadonlySet<string>>(new Set());
/** The chats whose whole list, and those whose several questions, the person opened. */
const unfolded = signal<ReadonlySet<string>>(new Set());
const asked = signal<ReadonlySet<string>>(new Set());

const flipped = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
};

/** The view glides to a new height; the first time it stands, and for whoever wants no motion, it is simply there.
 *  The message list keeps its own end in sight meanwhile (MessageList.tsx observes its height). */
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

const namesOf = (ids: readonly string[]) => [...new Set(ids)].map(agentName).join(', ');

export function WorkView(props: { chat: Pick<ConversationSummary, 'id' | 'members'> }) {
  const chatId = props.chat.id;
  const runs = runsIn(chatId);
  const { row, runs: reached, stop } = useChatStop(props.chat, runs);
  const held = heldIn(chatId)?.id;
  const now = Math.max(clock.value, dayClock.value, ...runs.map((run) => run.startedAt)); // dayClock: a to-do comes due while no view stands
  const zone = dayZone.value;
  const jobs = foldJobs(chatJobs({ chatId, runs, tasks: taskViews.value, now, zone, held }));
  const ended = row?.state === 'stopping' || row?.state === 'stopped'; // then the words of the Stop stand for the work
  const source = {
    rows: ended ? jobs.rows.filter((job) => job.state === 'needs-you') : jobs.rows,
    // what only waits its turn has no line of its own: it stands beside work that is folded anyway, or after a Pause, so its Resume stays in reach
    folded: !ended && (jobs.rows.filter((job) => job.state !== 'needs-you').length > LINES || foldStands([], jobs.folded, now)) ? jobs.folded : [],
    opened: opened.value,
  };
  const short = arrange(source);
  const all = short.rest.length > 0 && unfolded.value.has(chatId);
  const { needs, lines } = all ? arrange({ ...source, all }) : short;
  const away = row?.state === 'works' && !lines.length ? reached.filter((run) => !runs.includes(run)) : [];
  const shows = !!row || needs.length > 0 || lines.length > 0 || short.rest.length > 0;
  const box = useRef<HTMLDivElement>(null);
  useLook(chatId, runs, needs.flatMap((job) => (job.ask && job.ask !== held ? [job.ask] : [])));
  useCalmHeight(box, chatId, shows);
  useEffect(() => {
    if (!shows) return;
    clock.value = Date.now();
    const timer = setInterval(() => { clock.value = Date.now(); }, TICK_MS);
    return () => clearInterval(timer);
  }, [shows]);
  if (!shows) return null;

  const several = needs.length > 1;
  const asksOpen = several && asked.value.has(chatId);
  const line = (job: ChatJob, place: Place) => (
    <WorkRow key={job.key} chatId={chatId} job={job} place={place} now={now} zone={zone}
      whole={asksOpen} open={opened.value.has(job.key)} onToggle={() => { opened.value = flipped(opened.peek(), job.key); }} />
  );
  return (
    <div class="work-view" ref={box} role="group" aria-label={row?.state === 'works' ? 'Working now' : 'Jobs from this chat'} data-state={row?.state}>
      <div class="work-rows">
        {several && (
          <button type="button" class="work-asks" aria-expanded={asksOpen} title={namesOf(needs.map(whoOf))} onClick={() => { asked.value = flipped(asked.peek(), chatId); }}>
            <span class="work-words">{shortNeed(needs[0]!, chatId, now, zone)}</span><span class="tabular">{`+${needs.length - 1}`}</span>
          </button>
        )}
        {(!several || asksOpen) && needs.map((job) => line(job, 'need'))}
        {row?.words && <p class="work-state" role="status">{row.words}</p>}
        {lines.map((job) => line(job, 'line'))}
        {away.length > 0 && (
          <p class="work-away" title={namesOf(away.map((run) => run.agentId))}><span class="work-words">Working elsewhere</span><WorkMini picture={{ kind: 'flow' }} /></p>
        )}
        {short.rest.length > 0 && (
          <button type="button" class="work-rest" aria-expanded={all} title={all ? undefined : namesOf(short.rest.map(whoOf))} onClick={() => { unfolded.value = flipped(unfolded.peek(), chatId); }}>
            {all ? 'Show less' : short.words}
          </button>
        )}
      </div>
      {row && <StopSign row={row} stop={stop} />}
    </div>
  );
}
