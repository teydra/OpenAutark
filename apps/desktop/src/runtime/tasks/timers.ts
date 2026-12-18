// The widget of a human to-do and its time (F02: the ring is the to-do's own `at`, tasks/due.ts):
//  * prepareWidget (pure): an agent's widget goes through the catalog's validation with coercion (invalid → a precise
//    'bad_request' the agent gets back, with the type's catalog signature); widgets the runtime built itself (typed
//    to-dos, the verifier's review to-do) are kept as they are. A timer's duration ("PT10M") becomes an
//    absolute `at` from the creation time (the duration stays for display), a wall time is read in the person's zone
//    (tools/builtin/util.ts parseWhen), and that time is the to-do's `at`;
//  * a choice's `deadline` is its to-do's `at` the same way (kept only where catalog.ts deadlineAnswer allows it);
//  * a timer's `repeat` word becomes its to-do's (ledger.repeat, shared/model/repeat.ts);
//  * settleRing: the ring is stored once (ledger.ringedAt) – a time set that came already counts as rung;
//  * keepHandled: a copy from another PC never undoes a ring or a round that happened here.
// Owns: those rules. Never: arms or rings anyone.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { deadlineAnswer, specFor, type UiBlock } from '../../shared/blocks/catalog.ts';
import { validateBlock } from '../../shared/blocks/validate.ts';
import { parseDuration } from '../../shared/blocks/coerce.ts';
import { repeatWord } from '../../shared/model/repeat.ts';
import { isFinished, type Task } from '../../shared/model/tasks.ts';
import { isAskBlock } from './widgets.ts';
import { parseWhen } from '../tools/builtin/util.ts';

/** How far before now a time may be set and still ring (a time "now" rounded down). */
const LATE_MS = 60_000;

/**
 * The widget as stored and the time it implies. `by` is who made it: an agent's widget is
 * validated; the person's and the system's are the runtime's own. `zone` is the person's (day/clock.ts dayZone).
 */
export function prepareWidget(widget: UiBlock, from: number, by: string, zone: string): { widget: UiBlock; at?: number; repeat?: string; deadline?: true } {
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
  if (block.deadline !== undefined) { // 16.12.2026: a choice's deadline is its to-do's `at` (tasks/due.ts answers it then)
    const at = deadlineAnswer(block) ? parseWhen(block.deadline, from, zone) : undefined;
    const { deadline: _unread, ...rest } = block; // one it cannot keep (unreadable, irreversible) never answers by itself
    return at === undefined ? { widget: rest as UiBlock } : { widget: { ...block, deadline: new Date(at).toISOString() }, at, deadline: true };
  }
  if (block.type !== 'timer') return { widget: block };
  const ms = parseDuration(String(block.duration ?? '')); // the grammar validation accepts ("90s", "1h30m")
  const at = parseWhen(block.at, from, zone) ?? (ms === undefined ? undefined : from + ms);
  if (at === undefined) return { widget: block };
  const repeat = repeatWord(block.repeat);
  return { widget: { ...block, at: new Date(at).toISOString(), ...(repeat ? { repeat } : {}) }, at, ...(repeat ? { repeat } : {}) };
}
/**
 * The ring is stored once (rebuild tasks P8): a ring is owed for a time that comes while it is set. A write that sets a
 * person's to-do's `at` more than a minute before `now` marks it rung up to now (ledger.ringedAt) – a day-only to-do of
 * today still rings at its work start when that is later (tasks/due.ts compares the ring, not the midnight). One rule for
 * every write: TaskService.mutate and create call it.
 */
export function settleRing(draft: Task, before: Pick<Task, 'at'> | undefined, now: number): void {
  if (draft.assigneeKind !== 'human' || draft.at === undefined || draft.at === before?.at || draft.at >= now - LATE_MS) return;
  draft.ledger = { ...draft.ledger, ringedAt: Math.max(draft.ledger.ringedAt ?? 0, now) };
}

/**
 * The sync replaces a row whole (devices/sync/tables.ts): an edit made on another PC while the link was down comes without
 * what was handled here meanwhile, and the same ring or round would come a second time. The later ringedAt stays; a round
 * that ran keeps the next time it set, unless the edit set one still ahead. True when `incoming` was changed: it goes back.
 */
export function keepHandled(incoming: Task, here: Task): boolean {
  const handled = here.ledger.ringedAt ?? 0;
  if (handled <= (incoming.ledger.ringedAt ?? 0)) return false;
  if (incoming.at !== undefined && incoming.at <= handled && !isFinished(incoming.status)) {
    if (incoming.ledger.repeat) {
      if (here.at !== undefined && here.at > handled) {
        incoming.at = here.at;
        incoming.ledger = { ...incoming.ledger, repeatFrom: here.ledger.repeatFrom };
      } else if (incoming.assigneeKind === 'agent') return false; // it repeats only since the edit: its first round sets the next time
    }
    if (incoming.waitingOn?.on === 'outside' && here.status === 'open') { incoming.status = 'open'; delete incoming.waitingOn; } // its time opened it (tasks/due.ts wake)
  }
  incoming.ledger = { ...incoming.ledger, ringedAt: handled };
  return true;
}
