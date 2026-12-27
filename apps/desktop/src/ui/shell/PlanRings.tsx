// The plans in the phone's top row (Stanislaus 26.12.2026: beside the gear, not only behind the profile): one round icon –
// the plans in use as arcs of what is left over each other on the outer ring, the ones that take over after them on the
// rings inside (plan-rings.ts) – each provider in its one colour (lib/plan-ink.ts). A tap opens the list from the icon:
// every plan in turn with what is left of its 5-hour and weekly (or monthly) limit and when each resets; a tap on a plan
// opens its details, the same card as on the PC's rail (QuotaRail.tsx). A second tap on the icon, a tap beside the list or
// Back closes it. A plan whose readings are unknown has a dashed ring and "–", never an arc.
// Owns: the icon and the list. Never: works out a share or a turn (plan-rings.ts), invents a value, names a colour.

import { useRef, useState } from 'preact/hooks';
import type { UsageSummary } from '../../shared/model/providers.ts';
import { Popover } from '../lib/ui.tsx';
import type { HeaderCell } from '../lib/header.tsx';
import { usage } from '../lib/store.ts';
import { limitSlots, quotaLabel, resetClock } from '../lib/limits.ts';
import { refreshUsage } from '../lib/usage-refresh.ts';
import { planInk } from '../lib/plan-ink.ts';
import { Details, numbersFor, titled, useFreshUsage } from './QuotaRail.tsx';
import { RINGS, planArcs, planTurns } from './plan-rings.ts';
import type { PlanTurn } from './plan-rings.ts';

const HEADINGS = ['Now', 'Next', 'After that'] as const;
const SHORT: Record<string, string> = { '5h': '5h', weekly: 'Week', monthly: 'Month' };

/** The top row's cell; none while no plan has a reading. */
export function planCells(): HeaderCell[] {
  return planTurns(usage.value, Date.now()).length ? [{ id: 'plans', slot: <PlanRings /> }] : [];
}

/** "work, in use, 62% left". */
const said = ({ entry, left }: PlanTurn, numbers: ReadonlyMap<string, number>): string =>
  `${titled(entry, numbers)}${entry.active ? ', in use' : ''}, ${left === undefined ? 'share unknown' : `${left}% left`}${entry.limits?.stale ? ', stale reading' : ''}`;

function Rings(props: { plans: PlanTurn[] }) {
  const rings = planArcs(props.plans);
  return (
    <svg viewBox="0 0 30 30" width="30" height="30" aria-hidden="true">
      {rings.map((arcs, turn) => {
        const { r, width } = RINGS[turn]!;
        const length = 2 * Math.PI * r;
        return (
          <g key={turn}>
            <circle class={`plan-ring-track${arcs.length ? '' : ' unknown'}`} cx="15" cy="15" r={r} stroke-width={width} />
            {arcs.map((arc) => arc.left > 0 && (
              <circle
                key={arc.plan.entry.accountId} class={`plan-ring-arc ${planInk(arc.plan.entry.provider)}${arc.plan.entry.limits?.stale ? ' stale' : ''}`} cx="15" cy="15" r={r}
                stroke-width={arc.width} stroke-dasharray={`${(arc.left / 100) * length} ${length}`} transform="rotate(-90 15 15)"
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}

function Row(props: { plan: PlanTurn; open: boolean; onToggle: () => void; next?: UsageSummary; numbers: ReadonlyMap<string, number>; now: number }) {
  const { entry } = props.plan;
  const usedUp = quotaLabel(entry.limits, props.now);
  return (
    <li class={`plan-row ${planInk(entry.provider)}${entry.limits?.stale ? ' stale' : ''}`}>
      <button type="button" aria-expanded={props.open} onClick={props.onToggle}>
        <span class="plan-row-name">{titled(entry, props.numbers)}</span>
        {entry.active && <span class="plan-row-used">in use</span>}
        {limitSlots(entry.limits, props.now).map((slot) => (
          <span class="plan-row-limit tabular" key={slot.name}>
            <b>{SHORT[slot.name]} {slot.left === undefined ? '–' : `${slot.left}%`}</b>
            {slot.left !== undefined && slot.resetsAt !== undefined ? ` · ${resetClock(slot.resetsAt, props.now)}` : ''}
          </span>
        ))}
        {usedUp && <span class="plan-row-limit">{usedUp}</span>}
      </button>
      {props.open && <Details entry={entry} next={props.next} numbers={props.numbers} />}
    </li>
  );
}

export function PlanRings() {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<string>();
  useFreshUsage(); // the rail's part where there is no rail
  const now = Date.now();
  const plans = planTurns(usage.value, now);
  const numbers = numbersFor(usage.value);
  const close = () => { setOpen(false); setDetail(undefined); };
  const groups = HEADINGS.map((heading, group) => ({
    heading, plans: plans.filter((plan) => Math.min(plan.turn, HEADINGS.length - 1) === group),
  })).filter((group) => group.plans.length);
  return (
    <>
      <button
        ref={button} type="button" class="plan-rings" aria-expanded={open} aria-haspopup="dialog"
        aria-label={`Plans: ${plans.map((plan) => said(plan, numbers)).join('; ')}`}
        onClick={() => { if (open) { close(); return; } refreshUsage(); setOpen(true); }}
      >
        <Rings plans={plans} />
      </button>
      <Popover anchor={button.current} open={open} onClose={close} floats placement="bottom-end" width={360} class="plan-list" label="Plans">
        {groups.map((group) => (
          <section key={group.heading}>
            <h4>{group.heading}</h4>
            <ul>
              {group.plans.map((plan) => (
                <Row
                  key={plan.entry.accountId} plan={plan}
                  // the plan that takes over from this one: its own provider's next in turn
                  next={plans.find((other) => other.entry.provider === plan.entry.provider && other.turn > plan.turn)?.entry}
                  numbers={numbers} now={now} open={detail === plan.entry.accountId}
                  onToggle={() => setDetail(detail === plan.entry.accountId ? undefined : plan.entry.accountId)}
                />
              ))}
            </ul>
          </section>
        ))}
      </Popover>
    </>
  );
}
