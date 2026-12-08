// RPC handler: the person's line – tasks.addLine, the one task door (runtime/tasks/line.ts) for the Tasks page's line, the
// floating to-do button, the Android bubble, "/todo" in a chat and "New task from this message": each line a task now through
// runtime/tasks/quick.ts quickCreate (the function) – the router's to place by default, or their own at a time they
// confirmed, in a quest; `from` names the door (phone · float · a chat · a message –
// the task's origin, rebuild tasks P7). Files are checked like a chat message's (messages.ts attachmentsOf: stored files only).
// The line names no owner (08.12.2026); "Give to…" on the task hands it on. Einfach-Runde 2 (30.11.2026): the old second door tasks.quickCreate is gone.
// Owns: param checks and scope rules. Never: business logic.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { LINE_DEVICES, QUICK_TARGET_KINDS, type LineFrom, type QuickTaskTarget } from '../../../shared/model/task-center.ts';
import { addLine } from '../../tasks/line.ts';
import { bad, id, input, oneOf, onlyKeys, optBool, optId, optNum, optObj, optStrings, optText, text, type Obj } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { attachmentsOf } from './messages.ts';


export function register(table: HandlerTable): void {
  // One task door – the raw text, the line rule runs in runtime/tasks/line.ts. Need 'open' (the team's own work).
  table.add('tasks.addLine', { agent: 'open', params: {
    type: 'object',
    description: 'the one task door – the raw text, one to-do per line, the time phrase rule of the Tasks page\'s line (runtime/tasks/line.ts).',
    properties: {
      text: { type: ['string', 'null'], maxLength: 8000 },
      clientId: { type: 'string', maxLength: 100 },
      attachments: { type: ['array', 'null'], maxItems: 20 },
      quest: { type: ['string', 'null'], maxLength: 128 },
      slotAt: { type: ['number', 'null'] },
      picked: { type: ['string', 'null'] },
      dropped: { type: ['array', 'null'], maxItems: 20 },
      from: { type: ['string', 'object', 'null'], description: 'the door: phone, float, { chat } or { message } (its origin)' },
    },
    required: ['clientId'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const quest = optId(o, 'quest');
    return addLine(ctx.services, { ...lineOf(o), attachments: attachmentsOf(ctx.services, o.attachments), ...(quest ? { quest } : {}) }, HUMAN_ID);
  });
}

/** The keys tasks.addLine takes – the person's variant checks them (people/rpc-tasks.ts); the owner's are its schema above. */
export const LINE_KEYS = ['text', 'clientId', 'attachments', 'quest', 'slotAt', 'picked', 'dropped', 'from'];

/** Where the line comes from (shared/model/task-center.ts LineFrom); whether the caller reads that chat or message is runtime/tasks/line.ts's. */
function fromOf(o: Obj): LineFrom | undefined {
  if (o.from === undefined || o.from === null) return undefined;
  if (typeof o.from === 'string') return oneOf(o, 'from', LINE_DEVICES);
  const from = optObj(o, 'from')!;
  onlyKeys(from, ['chat', 'message'], 'from');
  if (typeof from.chat === 'string' && from.message === undefined) return { chat: id(from, 'chat') };
  if (from.chat === undefined) return { message: id(from, 'message') };
  return bad('from', 'one of phone, float, { chat } or { message }');
}

/** The checked text, idempotency key, slot time, phrase choice and source of a tasks.addLine call (shared by the person's variant). */
export function lineOf(o: Obj): { text: string; clientId: string; slotAt?: number; picked?: string; dropped?: string[]; from?: LineFrom } {
  const slotAt = optNum(o, 'slotAt', { min: 0 });
  const picked = optText(o, 'picked', { max: 200 });
  const dropped = optStrings(o, 'dropped', { maxItems: 20, max: 200 });
  const from = fromOf(o);
  return {
    text: optText(o, 'text', { max: 8000, multiline: true, allowEmpty: true }) ?? '', clientId: text(o, 'clientId', { max: 100 }),
    ...(slotAt !== undefined ? { slotAt } : {}), ...(picked ? { picked } : {}), ...(dropped ? { dropped } : {}), ...(from ? { from } : {}),
  };
}
