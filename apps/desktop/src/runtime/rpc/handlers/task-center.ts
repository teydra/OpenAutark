// RPC handlers: the person's line – tasks.addLine, the one task door (runtime/tasks/line.ts, same scope as quickCreate),
// and tasks.quickCreate – runtime/tasks/quick.ts, the one intake: a task now – their assistant's by default (rebuild tasks
// P5), or their own with "Only me" (`private`), in a quest, at a time they confirmed. Files are checked like a chat
// message's (chats.ts attachmentsOf: stored files only). Tier 'todo' (the line is the person's own job, their assistant
// its default receiver); an explicit `target` (Send to…), `priority` and `spaceId` hand work to others – that takes 'tasks'.
// Owns: param checks and scope rules. Never: business logic.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { LINE_DEVICES, QUICK_TARGET_KINDS, type LineFrom, type QuickTaskTarget } from '../../../shared/model/task-center.ts';
import { addLine } from '../../tasks/line.ts';
import { quickCreate } from '../../tasks/quick.ts';
import { bad, id, input, oneOf, onlyKeys, optBool, optId, optNum, optObj, optStrings, optText, text, type Obj } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { attachmentsOf } from './chats.ts';

const TODO = { capability: 'todo' } as const;
const PRIORITIES = [0, 1, 2] as const;

function targetOf(o: Obj): QuickTaskTarget | undefined {
  const t = optObj(o, 'target');
  if (!t) return undefined;
  onlyKeys(t, ['kind', 'id'], 'target');
  return { kind: oneOf(t, 'kind', QUICK_TARGET_KINDS), id: text(t, 'id', { max: 120 }) };
}

export function register(table: HandlerTable): void {
  table.add('tasks.quickCreate', 'open', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, ['text', 'attachments', 'at', 'minutes', 'quest', 'private', 'clientId', 'target', 'priority', 'spaceId']);
    const priority = optNum(o, 'priority', { min: 0, max: 2 });
    const target = targetOf(o);
    if (target && target.kind !== 'me' && ctx.scope.kind === 'device' && !ctx.scope.capabilities.includes('tasks')) {
      throw new WorkforceError('forbidden', "This device adds the person's own to-dos; giving work to others needs the tasks access.");
    }
    const minutes = optNum(o, 'minutes', { min: 1, max: 24 * 60 });
    const onlyMe = optBool(o, 'private'); // "Only me": the line stays the person's (an explicit false too – the default is Settings › day.aiHelps)
    const quest = optId(o, 'quest');
    return quickCreate(ctx.services, {
      text: optText(o, 'text', { max: 8000, multiline: true, allowEmpty: true }) ?? '', attachments: attachmentsOf(ctx.services, o.attachments),
      at: optNum(o, 'at', { min: 0 }), ...(minutes !== undefined ? { minutes } : {}), ...(quest ? { quest } : {}), ...(onlyMe !== undefined ? { private: onlyMe } : {}),
      clientId: optText(o, 'clientId', { max: 100 }),
      ...(target ? { target } : {}), priority: priority === undefined ? undefined : PRIORITIES[priority], spaceId: optId(o, 'spaceId'),
    }, HUMAN_ID);
  }, TODO);
  // One task door – the raw text, the line rule runs in runtime/tasks/line.ts. Need 'open' like quickCreate (the team's own work).
  table.add('tasks.addLine', 'open', (params, ctx) => {
    const o = input(params);
    onlyKeys(o, LINE_KEYS);
    const target = targetOf(o);
    if (target && target.kind !== 'me' && ctx.scope.kind === 'device' && !ctx.scope.capabilities.includes('tasks')) {
      throw new WorkforceError('forbidden', "This device adds the person's own to-dos; giving work to others needs the tasks access.");
    }
    const quest = optId(o, 'quest');
    const onlyMe = optBool(o, 'private');
    return addLine(ctx.services, { ...lineOf(o), attachments: attachmentsOf(ctx.services, o.attachments), ...(target ? { target } : {}), ...(quest ? { quest } : {}), ...(onlyMe !== undefined ? { private: onlyMe } : {}) }, HUMAN_ID);
  }, TODO);
}

/** The keys tasks.addLine takes (the person's variant checks the same ones). */
export const LINE_KEYS = ['text', 'clientId', 'attachments', 'quest', 'target', 'private', 'slotAt', 'picked', 'dropped', 'from'];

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
