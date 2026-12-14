// Owns: the native owner's list and the exact tick offered on this connection.
// Never: a member perspective, caller-chosen answers or a full task in either reply.

import { randomUUID } from 'node:crypto';
import type { OwnerTick, OwnerTodo } from '../../../shared/api/methods-owner-todos.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { dayZone } from '../../day/clock.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { userByNumber } from '../../numbers/store.ts';
import { PeopleRepo } from '../../people/repo.ts';
import { validateSpec } from '../../schedules/spec.ts';
import { TaskRepo, type OwnerTickRow } from '../../tasks/repo.ts';
import { repeatOf } from '../../tasks/timers.ts';
import { isIdLike } from '../params.ts';
import { ownerWindow, type HandlerContext, type HandlerTable } from '../table.ts';

/** A member's PC has a renderer port and a local 'human' too. Require the device the running
 *  mesh identifies, its unique numbered self row and the company's founding human to agree.
 *  Older employee seats can still have founder numbers until their first lists exchange. */
export function ownerPc(ctx: HandlerContext): string | undefined {
  if (ctx.attached !== true || !ownerWindow(ctx.scope) || ctx.signal?.aborted !== false) return;
  try {
    const { host, devices, numbers, db } = ctx.services;
    if (host.kind !== 'electron' || !numbers) return;
    const here = devices.self();
    const self = numbers.self();
    if (!self || !Number.isSafeInteger(self.user) || self.user < 1 || !Number.isSafeInteger(self.device) || self.device < 1
      || here.self !== true || here.kind !== 'pc' || here.role !== 'home' || here.status !== 'online' || here.revokedAt !== undefined
      || !here.id || here.n !== self.device || here.user !== self.user) return;
    // Read the numbered record directly. The display list fills in missing numbers and roles.
    const user = userByNumber(db, self.user);
    if (user?.kind !== 'human' || user.ref !== HUMAN_ID
      || (user.facts && (user.facts.role !== 'ceo' || user.facts.status !== 'active'))) return;
    const device = numbers.device(self.device);
    const owner = new PeopleRepo(db).get(HUMAN_ID);
    if (!device?.key || device.n !== self.device || device.ref !== here.id || device.kind !== 'pc' || device.user !== self.user || device.removedAt !== undefined
      || !owner?.owner || owner.status !== 'active' || owner.revokedAt !== undefined) return;
    const records = new DevicesRepo(db).list({ includeRevoked: true });
    if (records.filter(row => row.self).length !== 1 || records.some(row => row.joinedAs === 'employee' || row.joinedAs === 'colleague')) return;
    return JSON.stringify([here.id, self.device, self.user]);
  } catch {
    return undefined; // Session discovery must still work when identity is incomplete.
  }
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

interface Offer { command: OwnerTick; confirmed: boolean }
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
      offers.set(task.id, { command, confirmed: false });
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
      db.tx(() => {
        const [task] = new TaskRepo(db).ownerTicks(clock.now(), tick.id);
        if (!task || task.rev !== tick.rev || occurrence(task, dayZone(ctx.services)) !== tick.occurrence) changed();
        const result = task.widget
          ? tasks.answer({ taskId: task.id, by: HUMAN_ID, expectedRev: tick.rev, clientId: tick.clientId,
            answer: task.widget.type === 'timer' ? { event: 'done' } : { done: true } })
          : tasks.finish(task.id, { status: 'done', summary: 'Done', expectedRev: tick.rev }, HUMAN_ID);
        if (!result || result.id !== task.id || result.rev !== tick.rev + 1
          || (tick.occurrence === null ? result.status !== 'done' : result.status !== 'open' || result.ledger.doneCount !== tick.occurrence + 1)) changed();
      });
      offer.confirmed = true;
    }
    return { ...command, confirmed: true };
  });
}
