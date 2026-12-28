// The plans in the phone's top row: one round icon, a ring with one line – what is left of the plan used first, in its
// provider's one colour (lib/plan-ink.ts). A tap widens the icon into a bubble in the same row, over Settings and the
// account: every plan with its ring, its percent and the time to its reset, the ones in use first; more plans than fit are a
// swipe away, and nothing below the row moves. A tap on the bubble or beside it, Escape or the phone's Back makes it the
// icon again; the arrow at its end opens every limit in Settings › Models. A plan whose readings are unknown has a dashed
// ring and "–", never a line.
// 28.12.2026: before, all plans were arcs in one circle and the tap opened a large field under the row.
// Owns: the icon and the bubble. Never: works out a share or a turn (plan-rings.ts), invents a value, names a colour.

import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon, Popover } from '../lib/ui.tsx';
import type { HeaderCell } from '../lib/header.tsx';
import { go } from '../lib/router.ts';
import { usage } from '../lib/store.ts';
import { refreshUsage } from '../lib/usage-refresh.ts';
import { planInk } from '../lib/plan-ink.ts';
import { numbersFor, titled, useFreshUsage } from './QuotaRail.tsx';
import { planNow, planTurns, waitInOne } from './plan-rings.ts';
import type { PlanTurn } from './plan-rings.ts';

/** From this share down the percent has the warning colour. */
const LOW = 10;
/** The ring in a 24 px box. */
const RADIUS = 10;
const LENGTH = 2 * Math.PI * RADIUS;

/** The top row's cell; none while no plan has a reading. */
export function planCells(): HeaderCell[] {
  return planTurns(usage.value, Date.now()).length ? [{ id: 'plans', slot: <PlanRings /> }] : [];
}

/** "work, in use, 62% left". */
const said = ({ entry, left }: PlanTurn, numbers: ReadonlyMap<string, number>): string =>
  `${titled(entry, numbers)}${entry.active ? ', in use' : ''}, ${left === undefined ? 'share unknown' : `${left}% left`}${entry.limits?.stale ? ', stale reading' : ''}`;

function Ring(props: { plan: PlanTurn }) {
  const { entry, left } = props.plan;
  return (
    <svg class="plan-ring" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
      <circle class={`plan-ring-track${left === undefined ? ' unknown' : ''}`} cx="12" cy="12" r={RADIUS} />
      {left !== undefined && left > 0 && (
        <circle
          class={`plan-ring-arc${entry.limits?.stale ? ' stale' : ''}`} cx="12" cy="12" r={RADIUS}
          stroke-dasharray={`${(left / 100) * LENGTH} ${LENGTH}`} transform="rotate(-90 12 12)"
        />
      )}
    </svg>
  );
}

/** What the ring and the paler text say, in words for a screen reader. */
const aside = ({ entry, left }: PlanTurn): string =>
  `${entry.active ? ', in use' : ''}${left === undefined ? ', share unknown' : ''}${entry.limits?.stale ? ', stale reading' : ''}, `;

function Plan(props: { plan: PlanTurn; numbers: ReadonlyMap<string, number>; now: number }) {
  const { entry, turn, left, resetsAt } = props.plan;
  return (
    <li class={`plan-row ${planInk(entry.provider)}${turn > 0 ? ' later' : ''}${entry.limits?.stale ? ' stale' : ''}`}>
      <Ring plan={props.plan} />
      <span class="plan-row-text">
        <span class="plan-row-name">{titled(entry, props.numbers)}</span>
        <span class="sr-only">{aside(props.plan)}</span>
        <span class="plan-row-left tabular">
          <b class={left !== undefined && left <= LOW ? 'low' : undefined} aria-hidden={left === undefined}>{left === undefined ? '–' : `${left}%`}</b>
          {left !== undefined && resetsAt !== undefined && <span><span class="sr-only"> left, resets in </span>{waitInOne(resetsAt, props.now)}</span>}
        </span>
      </span>
    </li>
  );
}

function Bubble(props: { icon: RefObject<HTMLButtonElement>; plans: PlanTurn[]; numbers: ReadonlyMap<string, number>; now: number; onClose: () => void }) {
  const own = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!own.current || !props.icon.current) return;
    // it grows out of the icon: how far the icon's right edge lies inside the bubble's
    const inset = own.current.getBoundingClientRect().right - props.icon.current.getBoundingClientRect().right;
    own.current.style.setProperty('--icon-right', `${Math.max(0, Math.round(inset))}px`);
    list.current?.focus({ preventScroll: true }); // the arrow keys reach the plans that do not fit
  }, []);
  return (
    <div ref={own} class="plan-bubble" onClick={props.onClose}>
      <ul ref={list} tabIndex={-1}>
        {props.plans.map((plan) => <Plan key={plan.entry.accountId} plan={plan} numbers={props.numbers} now={props.now} />)}
      </ul>
      <button type="button" class="plan-more" aria-label="Plan details in Settings" title="Plan details in Settings" onClick={() => go.settings('models')}>
        <Icon name="caret-right" size={16} />
      </button>
      <button type="button" class="sr-only" tabIndex={-1}>Close</button>{/* its click is the bubble's */}
    </div>
  );
}

export function PlanRings() {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useFreshUsage(); // the rail's part where there is no rail
  const now = Date.now();
  const plans = planTurns(usage.value, now);
  const numbers = numbersFor(usage.value);
  const shown = planNow(plans);
  const close = () => { setOpen(false); button.current?.focus({ preventScroll: true }); }; // however it closes, the icon has the focus again
  return (
    <>
      <button
        ref={button} type="button" class={`plan-rings${shown ? ` ${planInk(shown.entry.provider)}` : ''}`} aria-expanded={open} aria-haspopup="dialog"
        aria-label={`Plans: ${plans.map((plan) => said(plan, numbers)).join('; ')}`}
        onClick={() => { if (!open) refreshUsage(); setOpen(!open); }}
      >
        {shown && <Ring plan={shown} />}
      </button>
      <Popover anchor={button.current} open={open} onClose={close} floats class="plan-list" label="Plans">
        <Bubble icon={button} plans={plans} numbers={numbers} now={now} onClose={close} />
      </Popover>
    </>
  );
}
