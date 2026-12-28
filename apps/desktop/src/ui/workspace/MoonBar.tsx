// Moonwalk under the page: the field that takes a job for this tab (typed or spoken), and while a job runs the line that
// says who works here, what they do right now and for how long, with Stop. When the person's own job ends, its answer
// stands there until they clear it or give the next one. It stands on every blank tab of the person's pane, on a page
// once its button in the address row is pressed (MoonButton), and wherever a job runs. An agent's job shows on the tab it
// works in. The person's own job shows in one surface only, the one that holds its tab. The phone's own sheet
// (MoonSheet.tsx) shows the same line, answer and field.
// Owns: the strip, its button, which tab a job is for, and those three parts. Never: the jobs themselves (moonwalk.ts, runtime/browser/moon-*.ts).

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { GLOBAL_SPACE } from '../../shared/api/workspace-browser.ts';
import { goOnOrder, orderOf, type MoonwalkEnd, type MoonwalkEndKind, type MoonwalkJob } from '../../shared/model/moonwalk.ts';
import { holdField } from '../chat/composer/take-targets.ts';
import { fitHeight } from '../lib/field/auto-height.ts';
import { MicCell } from '../lib/field/MicCell.tsx';
import type { IconName } from '../lib/icons.tsx';
import { can } from '../lib/session.ts';
import { agentName, isMobile } from '../lib/store.ts';
import { Icon, IconButton } from '../lib/ui.tsx';
import { useFieldDictation } from '../tasks/use-dictation.ts';
import { joinSaid } from '../tasks/when-text.ts';
import { isAppTab, type TabEntry } from './browser-model.ts';
import { clearMoonwalk, closeMoon, moonDraft, moonHome, moonJobOf, moonJobOn, moonOpen, moonTabOf, myMoonJob, onThisPhone, openMoon, showMoonTab, startMoonwalk, stopMoonwalk, watchMoonwalk } from './moonwalk.ts';
import { useSpace } from './space.ts';

/** Room for the sentence a job that goes on gets (goOnOrder); the runtime takes 4000. */
const ORDER_MAX = 3600;
const END_ICON: Record<MoonwalkEndKind, IconName> = { answer: 'check-circle', ready: 'cursor-click', stopped: 'stop-circle', limit: 'clock', failed: 'warning-circle' };

/** The last request to focus the field this window acted on. */
let handledAsk = 0;

/** The person's pane always offers the field on a blank tab: this is where Moonwalk is found. */
const standsOpen = (entry: TabEntry | undefined, space: string): boolean => space === GLOBAL_SPACE && (!entry || entry.kind === 'new');

export function MoonButton(props: { entry: TabEntry | undefined }) {
  const space = useSpace();
  if (!can('moonwalk.start')) return null;
  const always = standsOpen(props.entry, space);
  const open = !always && moonOpen.value?.space === space;
  return (
    <IconButton icon="moon" label="Moonwalk: give this tab a job" size="small" pressed={open}
      disabled={isAppTab(props.entry) && !moonTabOf(props.entry)} onClick={() => (open ? closeMoon() : openMoon(space))} />
  );
}

/** Whole seconds since `from`, counted here. */
function useSeconds(from: number): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [from]);
  return Math.max(0, Math.floor((now - from) / 1000));
}

function ShowTab(props: { job: MoonwalkJob; shown: string | undefined }) {
  if (!props.job.tab || props.job.tab === props.shown) return null;
  return <button type="button" class="moon-link" onClick={() => showMoonTab(props.job)}>Show tab</button>;
}

export function MoonLine(props: { job: MoonwalkJob; shown?: string | undefined }) {
  const { job } = props;
  const [stopping, setStopping] = useState(false);
  const seconds = useSeconds(job.startedAt);
  return (
    <div class="moon-line" title={job.agentId ? undefined : orderOf(job)}>
      <span class="live-bar-dot" aria-hidden="true" />
      <span class="moon-who">{job.agentId ? agentName(job.agentId) : 'Moonwalk'}</span>
      <span class="moon-step">{job.step}</span>
      <span class="moon-time">{seconds}s</span>
      {!job.agentId && <ShowTab job={job} shown={props.shown} />}
      <button type="button" class="stop-run" disabled={stopping} aria-busy={stopping || undefined}
        title={job.agentId ? 'Stop this job in the browser – the agent hears it and goes on without it' : 'Stop this job'}
        onClick={() => { setStopping(true); void stopMoonwalk(job.id).then((ok) => { if (!ok) setStopping(false); }); }}>
        <Icon name="stop-circle" size={14} /><span>{stopping ? 'Stopping…' : 'Stop'}</span>
      </button>
    </div>
  );
}

export function MoonAnswer(props: { job: MoonwalkJob; end: MoonwalkEnd; shown?: string | undefined }) {
  const { job, end } = props;
  const [busy, setBusy] = useState(false);
  // Only where the job stood: the same tab, or the phone it worked on, and that one only from itself.
  const where = job.tab ? { tab: job.tab } : onThisPhone(job) ? { phone: true as const } : undefined;
  const goOn = async () => {
    setBusy(true);
    await startMoonwalk(goOnOrder(job), where);
    setBusy(false);
  };
  return (
    <div class={`moon-end is-${end.kind}`}>
      <div class="moon-end-head">
        <Icon name={END_ICON[end.kind]} size={16} />
        <span class="moon-end-job" title={orderOf(job)}>{orderOf(job)}</span>
        <ShowTab job={job} shown={props.shown} />
        {where && (end.kind === 'limit' || end.yours) && <button type="button" class="moon-link" disabled={busy} onClick={() => void goOn()}>Go on</button>}
        <IconButton icon="x" label="Clear" size="small" onClick={() => { closeMoon(); void clearMoonwalk(); }} />
      </div>
      <div class="moon-end-body">
        <p class="moon-end-text" role="status">{end.text}</p>
        {end.quote && <blockquote class="moon-end-quote">{end.quote}</blockquote>}
        {end.did.length > 0 && (
          <details class="moon-end-did">
            <summary>What it did</summary>
            <ol>{end.did.map((step, at) => <li key={at}>{step}</li>)}</ol>
          </details>
        )}
      </div>
    </div>
  );
}

/** Takes the job. `place` names the surface: its dictation and the request to focus it belong to that one alone. */
export function MoonField(props: { place: string; placeholder: string; start: (job: string) => Promise<boolean>; onClose?: () => void }) {
  const { place } = props;
  const text = moonDraft.value;
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const key = `moonwalk:${place}`;
  const mic = useFieldDictation(key, (said) => { moonDraft.value = joinSaid(moonDraft.peek(), said); });
  const asked = moonOpen.value;
  useEffect(() => (field.current ? holdField(key, field.current) : undefined), [key]);
  useLayoutEffect(() => { if (field.current) fitHeight(field.current, 120); }, [text]);
  useLayoutEffect(() => { // with the field itself, so the first key after the press is not lost
    if (asked?.space !== place || asked.ask === handledAsk) return;
    handledAsk = asked.ask;
    field.current?.focus({ preventScroll: true });
  }, [asked]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const said = await mic.settle();
      if (said) moonDraft.value = joinSaid(moonDraft.peek(), said);
      const job = moonDraft.peek().trim();
      if (job && await props.start(job)) moonDraft.value = '';
    } finally { setBusy(false); }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (mic.cancel) mic.cancel.run();
      else if (props.onClose) props.onClose();
      else field.current?.blur();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !isMobile.value) { event.preventDefault(); void submit(); }
  };
  return (
    <form class="moon-field" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <span class="moon-mark" aria-hidden="true"><Icon name="moon" size={16} /></span>
      <textarea ref={field} class="moon-input" rows={1} value={text} maxLength={ORDER_MAX} disabled={busy} aria-label="Job for Moonwalk"
        placeholder={mic.active ? 'Listening…' : props.placeholder}
        onInput={(event) => { moonDraft.value = (event.currentTarget as HTMLTextAreaElement).value; }} onKeyDown={onKeyDown} />
      <MicCell draftKey={key} size="small" hideWithoutText disabled={busy} onToggle={() => void mic.toggle()} />
      <IconButton icon="arrow-up" size="small" label="Start" type="submit" class="task-input-go" busy={busy}
        disabled={busy || (!text.trim() && !mic.active && !mic.transcribing)} />
    </form>
  );
}

export function MoonBar(props: { entry: TabEntry | undefined }) {
  const { entry } = props;
  const space = useSpace();
  const allowed = can('moonwalk.start');
  useEffect(() => { if (allowed) watchMoonwalk(); }, [allowed]);
  if (!allowed) return null;
  const tab = moonTabOf(entry);
  const agents = entry?.kind === 'agent' ? moonJobOf(entry.agentId) : moonJobOn(tab);
  const job = myMoonJob();
  const mine = job && moonHome(job) === space ? job : undefined;
  const always = standsOpen(entry, space);
  const opened = moonOpen.value?.space === space && (!isAppTab(entry) || tab !== undefined);
  // One job of the person's at a time, and an agent keeps its tab to itself: no field while either works here.
  const field = !agents && (!job || job.end) && (always || opened || mine?.end !== undefined);
  if (!agents && !mine && !field) return null;
  return (
    <div class="moon-bar" role="region" aria-label="Moonwalk">
      {agents && <MoonLine key={agents.id} job={agents} shown={tab} />}
      {mine && (mine.end ? <MoonAnswer key={mine.id} job={mine} end={mine.end} shown={tab} /> : <MoonLine key={mine.id} job={mine} shown={tab} />)}
      {field && (
        <MoonField place={space} start={(order) => startMoonwalk(order, tab ? { tab } : {})} {...(always ? {} : { onClose: closeMoon })}
          placeholder={isMobile.value ? 'What should Moonwalk do?' : tab ? 'What should Moonwalk do on this page?' : 'What should Moonwalk do on the web?'} />
      )}
    </div>
  );
}
