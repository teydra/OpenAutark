// Owns: an in-memory calendar exercise and candidate copy preview for the browser test.
// Never: app startup, RPC, personal rows, persisted state or live prompt assembly.
import { render } from 'preact';
import { companyOverlay, type CompanyFact, type VerifiedCompanyProjection } from '../../../src/runtime/calendar/company-overlay.ts';
import { companyWorkCandidate } from '../../../src/runtime/context/company-work-candidate.ts';
import type { CompanyDay } from '../../../src/shared/model/company-calendar.ts';
import { CompanyFinished, CompanyToggle } from '../../../src/ui/tasks/CompanyCalendar.tsx';
import { companyLayer, companyPlacement } from '../../../src/ui/tasks/company-layer.ts';
import { dateText } from '../../../src/ui/tasks/when-text.ts';

const zone = 'Europe/Vienna';
const dates = ['2032-03-28', '2032-03-29'];
const midnight = Date.parse('2032-03-28T00:00:00+01:00');
const afternoon = Date.parse('2032-03-28T14:37:00+02:00');
const tomorrow = Date.parse('2032-03-29T09:00:00+02:00');
const edition = { id: 'edition', title: 'Paper edition' };
const root = document.querySelector<HTMLElement>('#overlay')!;
type Source = 'studio' | 'press' | 'denied';
let source: Source = 'studio';
export const reads = { loads: 0, opens: 0, rows: 0, results: 0 };

function finished(id: string, outcome: string, completedAt: number, quest?: typeof edition): CompanyFact {
  return { kind: 'work', id, title: 'Internal step', external: false, completedAt, quest,
    get result() { reads.results++; return outcome; } };
}

function snapshot(current: Source): VerifiedCompanyProjection | undefined {
  if (current === 'denied') return undefined;
  reads.opens++;
  const rows: Record<string, () => CompanyFact> = current === 'press' ? {
    press: () => ({ kind: 'event', title: 'Ink fair', startAt: tomorrow, endAt: tomorrow + 3_600_000, allDay: false }),
  } : {
    proof: () => ({ kind: 'work', id: 'proof', title: 'Proof due', external: true, at: midnight }),
    cover: () => ({ kind: 'work', id: 'cover', title: 'Cover due', external: true, at: afternoon }),
    event: () => ({ kind: 'event', title: 'Paper workshop', startAt: tomorrow, endAt: tomorrow + 3_600_000, allDay: false }),
    fold: () => finished('fold', 'Folded the pages.', afternoon, edition),
    bind: () => finished('bind', 'Bound the\n first copy.', afternoon, edition),
    seal: () => finished('seal', 'Sealed the box.', afternoon, { id: 'packing', title: 'Packing' }),
    ship: () => finished('ship', 'Sent the sample.', tomorrow),
  };
  return {
    zone, refs: [...Object.keys(rows), 'hidden'],
    authorize(ref) {
      if (!Object.hasOwn(rows, ref)) return undefined;
      return () => { reads.rows++; return rows[ref](); };
    },
  };
}

let gate: ReturnType<typeof Promise.withResolvers<void>> | undefined;
const layer = companyLayer(async (request, signal) => {
  reads.loads++;
  const current = source;
  const wait = gate;
  gate = undefined;
  if (wait) await wait.promise;
  signal.throwIfAborted();
  return companyOverlay(request, () => snapshot(current));
}, show);

export function pauseNext() {
  gate = Promise.withResolvers<void>();
  return gate.resolve;
}
export function replaceSource(next: Source) {
  source = next;
  layer.reset();
}
export function refresh() { return layer.refresh(dates); }
export function preview() { return Object.values(companyWorkCandidate).join('\n'); }

const clock = (minute: number) => [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':');

function Day({ day }: { day: CompanyDay }) {
  const marks = companyPlacement(layer.enabled, day, zone);
  return <article data-date={day.date}>
    <h2><time dateTime={day.date}>{dateText(day.date)}</time></h2>
    {marks.allDay.map(label => <p>All day · {label}</p>)}
    {marks.deadlines.map(({ label, minute }) => <p>{clock(minute)} · {label}</p>)}
    {marks.events.map(({ label, span }) => <p>{clock(span.start)}–{clock(span.end)} · {label}</p>)}
    <CompanyFinished enabled={layer.enabled} day={day} expand={date => layer.refresh(dates, date)} />
  </article>;
}

// Refresh clears all rows synchronously. Keep focus on a surviving control until the new
// disclosure exists, and only return to it if the viewer hasn't moved away.
let focusedDate: string | undefined;
function show(days: CompanyDay[]) {
  const active = document.activeElement;
  const hadFocus = root.contains(active);
  if (!days.length) focusedDate = layer.enabled ? active?.closest('article')?.dataset.date : undefined;
  render(source === 'denied' ? null : <>
    <CompanyToggle enabled={layer.enabled} change={on => on ? layer.optIn(dates) : layer.reset()} />
    <div class="days">{days.map(day => <Day key={day.date} day={day} />)}</div>
  </>, root);
  if (hadFocus && !active?.isConnected) {
    (root.querySelector('input') ?? document.querySelector('h1'))?.focus();
  }
  if (days.length && focusedDate) {
    if (active === root.querySelector('input')) root.querySelector<HTMLButtonElement>(`[data-date="${focusedDate}"] button`)?.focus();
    focusedDate = undefined;
  }
}
show([]);
