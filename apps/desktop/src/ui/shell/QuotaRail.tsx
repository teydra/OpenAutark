// Quota badges in the rail (B-078, D17 – owner 06.11.2026: a circle, the 5-hour limit as the ring, the weekly share as the
// number, minutes to the 5-hour reset, the plan's name, the provider by colour only – lib/plan-ink.ts, the same colour as
// its bars in Settings › Models –, smaller so four fit). One compact badge
// per plan, every part in a fixed slot so a reading that comes or goes moves nothing:
//   a ring whose arc is the 5-hour share left in the provider's colour (the track alone once that reset passed), with the
//   weekly % left in its middle in the same colour; 21.11.2026 (owner: "wenn es nicht mitgesendet wird, dann ist keins
//   vorhanden und dann ist der Kreis außenrum das wöchentliche Limit"): a plan whose reading sends no 5-hour window
//   (lib/limits.ts fiveHourOf) has the weekly share as its ring;
//   one line with the time to the ring's reset ("42m", "2h 5m"; the weekly one "3d 4h");
//   one line with the plan's name (the runtime's UsageSummary.name – a label of the person's own, else the e-mail's local
//   part, shared/model/plan-names.ts – else the label); plans of one provider share its colour, so those whose names look
//   alike there carry a number too (quota-stack.ts planNumbers, 26.12.2026).
// The plan in use first, then by weekly share. 24.11.2026 (owner, BCAC2C92: "unten links unbedingt alle Pläne sehen – nicht nur
// +1 – multiple Subscription Management ist am wichtigsten"): every plan has its badge, no "+n"; the stack takes the rail's
// free height and scrolls past it, a soft edge at the top or bottom says more is there. 1BDDA1B3 ("100% geht aus dem Kreis
// raus"): a full weekly share reads "100" in the ring – the ring's inside holds three digits, not four characters.
// A stale reading dims the badge.
// Details on a press: every limit window with bar, share left and "resets in 42 min", the next plan and
// – B-044 – a Codex plan's banked resets with the next one's expiry (labels and shares from the shared helper, lib/limits.ts).
// Opening the details asks the runtime for fresh readings (lib/usage-refresh.ts: usage.list refresh – with
// the Codex reset details; the runtime's account monitor shares its 15 s Codex / 60 s Claude cadence;
// usage.updated updates the badges).
// The window coming to the front is an activity signal (plain usage.list, at most once a minute): the
// monitor then re-reads plans that are due. A runtime timer covers usage in other apps too.
// Owns: the badges and the details card. Never: invents values (unknown or a passed reset → "–"), polls, or names the provider in text.

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { monthlyPlan } from '../../shared/model/plan-quota.ts';
import { PROVIDER_NAMES, type UsageSummary } from '../../shared/model/providers.ts';
import { Popover } from '../lib/ui.tsx';
import { usage } from '../lib/store.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { countdown, fiveHourOf, leftOf, nextCredit, NO_RESET, planReset, quotaLabel, resetsAvailableText, shortWait, windowLabel } from '../lib/limits.ts';
import { USAGE_REFRESH_MS, refreshUsage } from '../lib/usage-refresh.ts';
import { planInk } from '../lib/plan-ink.ts';
import { hiddenEdges, planNumbers, ringText } from './quota-stack.ts';

let signalledAt = 0;
/** The ring: radius and stroke in a 28 px box. */
const RING_R = 12.5;
const RING_C = 2 * Math.PI * RING_R;

/** The window came to the front: the person is here (the runtime counts usage.list as activity). */
function signalActivity(): void {
  const now = Date.now();
  if (document.visibilityState !== 'visible' || now - signalledAt < USAGE_REFRESH_MS || !can('usage.list')) return;
  signalledAt = now;
  rpc.call('usage.list').then((list) => { usage.value = list; }, () => { /* the last readings stay */ });
}

/** The plan's short name: the runtime's, else its label, else the provider's name. */
export function planName(entry: Pick<UsageSummary, 'name' | 'label' | 'provider'>): string {
  return entry.name?.trim() || entry.label.trim() || PROVIDER_NAMES[entry.provider] || entry.provider;
}

/** The weekly share left (on a plan that counts by the month alone the month's): the runtime's reading, undefined while unknown or once its reset passed. */
export function weeklyOf(entry: Pick<UsageSummary, 'weeklyRemainingPercent' | 'weeklyResetsAt'>, now = Date.now()): number | undefined {
  if (entry.weeklyRemainingPercent === undefined || (entry.weeklyResetsAt !== undefined && entry.weeklyResetsAt <= now)) return undefined;
  return Math.max(0, Math.min(100, Math.round(entry.weeklyRemainingPercent)));
}

const hasReading = (entry: UsageSummary): boolean => entry.weeklyRemainingPercent !== undefined || Boolean(entry.limits?.windows.length);

function sorted(list: UsageSummary[]): UsageSummary[] {
  const now = Date.now();
  return [...list].sort((a, b) => Number(b.active) - Number(a.active) || (weeklyOf(b, now) ?? -1) - (weeklyOf(a, now) ?? -1));
}

/** A plan's name with its number, where it has one. */
export const titled = (entry: UsageSummary, numbers: ReadonlyMap<string, number>): string =>
  [planName(entry), numbers.get(entry.accountId)].filter(Boolean).join(' ');

/** Which plans need a number beside their name (quota-stack.ts). In the runtime's order: a plan keeps its number while the badges re-sort. */
export const numbersFor = (list: UsageSummary[]): Map<string, number> =>
  planNumbers(list.filter(hasReading).map((entry) => ({ id: entry.accountId, ink: planInk(entry.provider), name: planName(entry) })));

export function Details(props: { entry: UsageSummary; next?: UsageSummary; numbers: ReadonlyMap<string, number> }) {
  const { entry, next, numbers } = props;
  const limits = entry.limits;
  const now = Date.now();
  const reset = planReset(entry.provider, limits);
  const quota = quotaLabel(limits, now);
  return (
    <div class={`usage-card ${planInk(entry.provider)}`}>
      <h4>{titled(entry, numbers)}</h4>
      {quota && <p class="usage-reset">{quota}</p>}
      {limits?.windows.map((window) => {
        const left = leftOf(window, now);
        return (
          <div class="usage-window" key={window.name}>
            <div class="usage-row"><span>{windowLabel(window.name)}</span><span class="tabular">{left === undefined ? '–' : `${left}% left`}</span></div>
            <div class="usage-bar"><span style={{ width: `${left ?? 0}%` }} /></div>
            {left === undefined ? <p class="usage-reset">–</p> : window.resetsAt && <p class="usage-reset">resets {countdown(window.resetsAt, now)}</p>}
          </div>
        );
      })}
      {reset?.kind === 'banked' && <p class="usage-reset">{resetsAvailableText(reset.count, nextCredit(limits?.resets, now))}</p>}
      {reset?.kind === 'none' && <p class="usage-reset">{NO_RESET}</p>}
      {reset?.kind === 'link' && <p class="usage-reset"><a href={reset.url} target="_blank" rel="noreferrer">{reset.label}</a> · {reset.note}</p>}
      {entry.active && next && <p class="usage-reset">Next: {titled(next, numbers)}</p>}
    </div>
  );
}

/** The ring (track + the share left): the 5-hour window's, or the weekly one's on a plan without a 5-hour limit. */
function Ring(props: { left?: number }) {
  const arc = props.left === undefined ? 0 : (props.left / 100) * RING_C;
  return (
    <svg class="usage-ring" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
      <circle class="usage-ring-track" cx="14" cy="14" r={RING_R} />
      {arc > 0 && <circle class="usage-ring-arc" cx="14" cy="14" r={RING_R} stroke-dasharray={`${arc} ${RING_C}`} transform="rotate(-90 14 14)" />}
    </svg>
  );
}

function Badge(props: { entry: UsageSummary; next?: UsageSummary; numbers: ReadonlyMap<string, number> }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { entry } = props;
  const now = Date.now();
  const weekly = weeklyOf(entry, now);
  const five = fiveHourOf(entry.limits, now);
  const ringResets = five ? five.resetsAt : weekly === undefined ? undefined : entry.weeklyResetsAt;
  const wait = ringResets !== undefined ? shortWait(ringResets, now) : undefined;
  const name = titled(entry, props.numbers);
  const number = props.numbers.get(entry.accountId);
  const long = monthlyPlan(entry.limits) ? 'monthly' : 'weekly';
  const label = [
    `${name}: ${weekly === undefined ? `${long} share unknown` : `${weekly}% ${long} left`}`,
    five ? (five.left === undefined ? '5-hour limit reset' : `${five.left}% of the 5-hour limit left${five.resetsAt ? `, resets ${countdown(five.resetsAt, now)}` : ''}`)
      : weekly !== undefined && entry.weeklyResetsAt ? `no 5-hour limit, ${long} resets ${countdown(entry.weeklyResetsAt, now)}` : '',
    quotaLabel(entry.limits, now),
    entry.limits?.stale ? 'stale reading' : '',
  ].filter(Boolean).join(', ');
  const close = () => setOpen(false);
  return (
    <>
      <button
        ref={ref}
        type="button"
        class={`usage-badge ${planInk(entry.provider)}${entry.active ? ' active' : ''}${entry.limits?.stale ? ' stale' : ''}`}
        aria-expanded={open}
        aria-label={label}
        onClick={() => { if (!open) refreshUsage(); setOpen(!open); }}
      >
        <span class="usage-dial">
          <Ring left={five ? five.left : weekly} />
          <span class={`usage-value tabular${weekly !== undefined && weekly >= 100 ? ' full' : ''}`}>{ringText(weekly)}</span>
        </span>
        <span class="usage-wait tabular">{wait ?? ''}</span>
        {number === undefined
          ? <span class="usage-name">{name}</span>
          : <span class="usage-name numbered"><span>{planName(entry)}</span><span>{number}</span></span>}
      </button>
      <Popover anchor={ref.current} open={open} onClose={close} placement="right-end" width={280} class="usage-popover" label={name}>
        <Details entry={entry} next={props.next} numbers={props.numbers} />
      </Popover>
    </>
  );
}

/** While a screen shows the plans: the window coming back to the front reads them again. */
export function useFreshUsage(): void {
  useEffect(() => {
    signalledAt ||= Date.now(); // the shell's load just read usage; a later mount (the phone's rings) reads nothing new
    const front = () => signalActivity();
    document.addEventListener('visibilitychange', front);
    window.addEventListener('focus', front);
    return () => { document.removeEventListener('visibilitychange', front); window.removeEventListener('focus', front); };
  }, []);
}

export function QuotaRail() {
  useFreshUsage();
  const stack = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  const shown = usage.value.filter(hasReading);
  const numbers = numbersFor(shown);
  const list = sorted(shown);
  useLayoutEffect(() => {
    const element = stack.current;
    if (!element) return;
    const measure = () => {
      const next = hiddenEdges(element.scrollTop, element.clientHeight, element.scrollHeight);
      setEdges((last) => (last.above === next.above && last.below === next.below ? last : next));
    };
    measure();
    element.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined;
    observer?.observe(element);
    return () => { element.removeEventListener('scroll', measure); observer?.disconnect(); };
  }, [list.length]);
  if (!list.length) return null;
  const next = list.find((entry) => !entry.active);
  return (
    <div ref={stack} class={`usage-stack${edges.above ? ' more-above' : ''}${edges.below ? ' more-below' : ''}`} aria-label={`${list.length} plans`} role="group">
      {list.map((entry) => <Badge key={entry.accountId} entry={entry} next={next} numbers={numbers} />)}
    </div>
  );
}
