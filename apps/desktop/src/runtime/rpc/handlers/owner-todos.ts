// Owns: the native owner's list and the exact tick offered on this connection.
// Never: a member perspective, caller-chosen answers or a full task in either reply.

import { randomUUID } from 'node:crypto';
import type { OwnerTick, OwnerTodo } from '../../../shared/api/methods-owner-todos.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { dayZone } from '../../day/clock.ts';
import { storedOwnerPc } from '../../devices/owner-pc.ts';
import { validateSpec } from '../../schedules/spec.ts';
import { TaskRepo, type OwnerTickRow } from '../../tasks/repo.ts';
import { repeatOf } from '../../tasks/timers.ts';
import { isIdLike } from '../params.ts';
import { ownerWindow, type HandlerContext, type HandlerTable } from '../table.ts';

export function ownerPc(ctx: HandlerContext): string | undefined {
  if (!ctx.ownerPc || !ownerWindow(ctx.scope) || ctx.signal?.aborted !== false) return;
  try {
    const { host, devices, numbers, db } = ctx.services;
    if (host.kind !== 'electron' || storedOwnerPc(db) !== ctx.ownerPc) return;
    const here = devices.self();
    const self = numbers?.self();
    if (self?.user !== 1 || self.device !== 1 || here.self !== true || here.kind !== 'pc' || here.role !== 'home'
      || here.n !== self.device || here.user !== self.user || here.status !== 'online' || here.revokedAt !== undefined) return;
    const device = numbers?.device(self.device);
    if (device?.ref === here.id && device.user === self.user && device.removedAt === undefined
      && JSON.stringify([here.id, device.key, here.fingerprint]) === ctx.ownerPc) return ctx.ownerPc;
  } catch { /* Session discovery still works without this list. */ }
}

function requireOwner(ctx: HandlerContext): string {
  const owner = ownerPc(ctx);
  if (!owner) throw new WorkforceError('forbidden', 'Open your own PC window to use this list.');
  return owner;
}

const valid = (n: number) => Number.isSafeInteger(n) && n >= 0 && n < Number.MAX_SAFE_INTEGER;
function occurrence(task: OwnerTickRow, zone: string): number | null | undefined {
  if (!isIdLike(task.id) || !task.title.trim() || !valid(task.rev)) return;
  if (task.widget?.type !== 'timer') return null;
  if (!Number.isSafeInteger(task.at)) return;
  if (task.widget.repeat === undefined) return null;
  const repeat = repeatOf(task.widget, task.at, zone);
  if (repeat && !repeat.watch && !validateSpec(repeat) && valid(task.doneCount)) return task.doneCount;
}

interface Offer { command: OwnerTick; binding: string; confirmed: boolean }
interface Listing { owner: string; offers: Map<string, Offer> }

function changed(): never {
  throw new WorkforceError('conflict', 'This to-do changed. Refresh the list and try again.');
}

/** No queued work across ports. The server owns the receipt id, revision and occurrence.
 *  A lost reply can only repeat the exact committed command on its original connection. */
export function registerOwnerTodos(table: HandlerTable): void {
  const listings = new WeakMap<AbortSignal, Listing>();
  table.add('todos.personal', { agent: 'person', ownerPc: true, params: {
    type: 'object', properties: {}, additionalProperties: false,
  } }, (_, ctx) => {
    const owner = requireOwner(ctx);
    const { db, clock } = ctx.services;
    const zone = dayZone(ctx.services);
    const offers = new Map<string, Offer>();
    const rows: OwnerTodo[] = [];
    for (const task of new TaskRepo(db).ownerTicks(clock.now())) {
      const count = occurrence(task, zone);
      if (count === undefined) continue;
      const command = { id: task.id, rev: task.rev, occurrence: count, clientId: randomUUID() };
      offers.set(task.id, { command, binding: task.binding, confirmed: false });
      rows.push({ ...command, title: task.title.trim() });
    }
    listings.set(ctx.signal, { owner, offers });
    return rows;
  });

  table.add('todos.tick', { agent: 'person', ownerPc: true, params: {
    type: 'object', required: ['id', 'rev', 'occurrence', 'clientId'], additionalProperties: false,
    properties: {
      id: { type: 'string', maxLength: 128 }, clientId: { type: 'string', maxLength: 36 },
      rev: { type: 'integer', minimum: 0 }, occurrence: { type: ['integer', 'null'], minimum: 0 },
    },
  } }, (tick, ctx) => {
    const owner = requireOwner(ctx);
    const listing = listings.get(ctx.signal);
    const offer = listing?.offers.get(tick.id);
    if (!offer || listing?.owner !== owner) changed();
    const { command } = offer;
    if (command.clientId !== tick.clientId || command.rev !== tick.rev || command.occurrence !== tick.occurrence) changed();
    if (!offer.confirmed) {
      const { db, clock, tasks } = ctx.services;
      if (db.raw.isTransaction) changed(); // A savepoint release would not be a commit.
      const pending = { rev: command.rev, effects: [] as Array<() => void> };
      db.tx(() => {
        if (requireOwner(ctx) !== owner) changed();
        const [task] = new TaskRepo(db).ownerTicks(clock.now(), tick.id);
        if (!task || task.binding !== offer.binding || task.rev !== tick.rev || occurrence(task, dayZone(ctx.services)) !== tick.occurrence) changed();
        const result = task.widget
          ? tasks.answer({ taskId: task.id, by: HUMAN_ID, tick: pending, clientId: tick.clientId,
            answer: task.widget.type === 'timer' ? { event: 'done' } : { done: true } })
          : tasks.finish(task.id, { status: 'done', summary: 'Done', tick: pending }, HUMAN_ID);
        if (!result || result.id !== task.id || result.rev !== tick.rev + 1
          || (tick.occurrence === null ? result.status !== 'done' : result.status !== 'open' || result.ledger.doneCount !== tick.occurrence + 1)) changed();
      });
      offer.confirmed = true;
      for (const publish of pending.effects) {
        try { publish(); } catch { ctx.services.log.warn('A committed personal to-do update could not be published.'); }
      }
    }
    return { ...command, confirmed: true };
  });
}
