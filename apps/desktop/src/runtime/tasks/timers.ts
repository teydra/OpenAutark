// The widget of a human to-do and its time (F02, Quests round 20.11.2026: the ring is the to-do's own `at` – the watcher
// pushes the person then, tasks/watch.ts – and no schedule row rings any more):
//  * prepareWidget (pure): an agent's widget goes through the catalog's validation with coercion (invalid → a precise
//    'bad_request' the agent gets back, with the type's catalog signature); widgets the runtime built itself (typed
//    to-dos, "Show as…", the verifier's review to-do) are kept as they are. A timer's duration ("PT10M") becomes an
//    time from the creation time (the duration stays in the widget), a wall time is read in the person's zone
//    (tools/builtin/util.ts parseWhen), and that time is the to-do's `at` – its one home: the widget keeps none, and a
//    view takes it from the row (shared/model/tasks.ts shownWidget);
//  * one repeat form (rebuild tasks P8, 30.11.2026): a timer's `repeat` is a ScheduleSpec – a preset word (daily · weekdays ·
//    weekly, the menu's or an agent's block) is written as its spec at the timer's time in the person's zone (prepareWidget;
//    schedules/when.ts presetSpec, the translator of tasks.remind's words); a word an older row still holds is read the same
//    way (repeatOf) and stored as its spec at its next Done; nextRepeat: ticked off, the spec's next time;
//  * settleRing: the ring is stored once (ledger.ringedAt, tasks/watch.ts) – a time set that came already counts as rung.
// Owns: those rules. Never: arms agent tasks, rings anyone, or creates a schedule for a to-do.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { specFor, type UiBlock } from '../../shared/blocks/catalog.ts';
import { validateBlock } from '../../shared/blocks/validate.ts';
import { presetOf, type ScheduleSpec, type Task } from '../../shared/model/tasks.ts';
import { isAskBlock } from './widgets.ts';
import { parseWhen } from '../tools/builtin/util.ts';
import { presetSpec } from '../schedules/when.ts';
import { nextFire } from '../schedules/spec.ts';

const DAY_MS = 86_400_000;
/** How far before now a time may be set and still ring (a time "now" rounded down). */
const LATE_MS = 60_000;

/**
 * The widget as stored and the time it implies. `by` is who made it: an agent's widget is
 * validated; the person's and the system's are the runtime's own. `zone` is the person's (day/clock.ts dayZone).
 */
export function prepareWidget(widget: UiBlock, from: number, by: string, zone: string): { widget: UiBlock; at?: number } {
  let block = widget;
  if (by !== HUMAN_ID && by !== SYSTEM_ID) {
    const checked = validateBlock(widget);
    if (!checked.ok) {
      const shape = specFor(String(checked.type ?? widget.type))?.signature; // B-080: the catalog's signature, e.g. checklist{items:[text|{text,done?}]}
      throw new WorkforceError('bad_request', `Invalid ${widget.type ?? 'widget'} widget: ${checked.error}.${shape ? ` Its shape: ${shape}` : ''}`, { details: { param: 'widget' } });
    }
    if (!isAskBlock(checked.block)) throw new WorkforceError('bad_request', `A to-do needs an ask widget, not "${checked.block.type}".`, { details: { param: 'widget' } });
    const { todo: _ingestOnly, ...rest } = checked.block; // "todo" only steers ingestBlocks
    block = rest as UiBlock;
  }
  if (block.type !== 'timer') return { widget: block };
  const { at: given, ...timer } = block; // the time goes to the to-do, never into its widget
  const at = parseWhen(given, from, zone) ?? parseWhen(block.duration, from, zone);
  if (at === undefined) return { widget: timer as UiBlock };
  const preset = typeof block.repeat === 'string' ? presetOf(block.repeat) : undefined; // a word becomes its spec here
  return { widget: { ...timer, ...(preset ? { repeat: presetSpec(preset, at, zone) } : {}) } as UiBlock, at };
}

/** Whether a widget repeats (a timer with a repeat, in either form). */
export function repeats(widget: UiBlock | undefined): boolean {
  return widget?.type === 'timer' && widget.repeat !== undefined && widget.repeat !== null && widget.repeat !== '';
}

/**
 * A timer's repeat as its schedule: the stored ScheduleSpec, or the preset word an older row still holds, read at the
 * to-do's time `at` in the person's `zone`. Undefined when it does not repeat (or a word has no time to stand on).
 */
export function repeatOf(widget: UiBlock | undefined, at: number | undefined, zone: string): ScheduleSpec | undefined {
  const repeat = widget?.type === 'timer' ? widget.repeat : undefined;
  if (repeat && typeof repeat === 'object' && !Array.isArray(repeat)) return repeat as ScheduleSpec;
  const preset = presetOf(repeat);
  return preset && at !== undefined ? presetSpec(preset, at, zone) : undefined;
}

/** The next time of a repeating to-do: its schedule's next time after both its time and now (a Done before its time is done for that time); tomorrow when the rule has none left. */
export function nextRepeat(spec: ScheduleSpec, at: number, now: number): number {
  return nextFire(spec, Math.max(at, now)) ?? now + DAY_MS;
}

/**
 * The ring is stored once (rebuild tasks P8): a ring is owed for a time that comes while it is set. A write that sets a
 * person's to-do's `at` more than a minute before `now` marks it rung up to now (ledger.ringedAt) – a day-only to-do of
 * today still rings at its work start when that is later (tasks/watch.ts compares the ring, not the midnight). One rule for
 * every write: TaskService.mutate and create call it.
 */
export function settleRing(draft: Task, before: Pick<Task, 'at'> | undefined, now: number): void {
  if (draft.assigneeKind !== 'human' || draft.at === undefined || draft.at === before?.at || draft.at >= now - LATE_MS) return;
  draft.ledger = { ...draft.ledger, ringedAt: Math.max(draft.ledger.ringedAt ?? 0, now) };
}
