// RPC handler: the person's line – tasks.addLine, the one task door (runtime/tasks/line.ts) for the Tasks page's line, the
// floating to-do button, the Android bubble and "/todo" in a chat: each line their to-do now (tasks/quick.ts quickCreate, the
// function), in a quest, at a slot's time, "Only me" (`private`, stays theirs) or not, their assistant woken. Files are checked
// like a chat message's (messages.ts attachmentsOf: stored files only). Every phone/browser of the owner calls it;
// `target` (Send to…) hands work to others. Einfach-Runde 2 (30.11.2026): the old second door tasks.quickCreate is gone.
// Owns: param checks and scope rules. Never: business logic.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { QUICK_TARGET_KINDS, type QuickTaskTarget } from '../../../shared/model/task-center.ts';
import { addLine } from '../../tasks/line.ts';
import { input, oneOf, onlyKeys, optBool, optId, optNum, optObj, optStrings, optText, text, type Obj } from '../params.ts';
import type { HandlerTable } from '../table.ts';
import { attachmentsOf } from './messages.ts';


function targetOf(o: Obj): QuickTaskTarget | undefined {
  const t = optObj(o, 'target');
  if (!t) return undefined;
  onlyKeys(t, ['kind', 'id'], 'target');
  return { kind: oneOf(t, 'kind', QUICK_TARGET_KINDS), id: text(t, 'id', { max: 120 }) };
}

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
      target: { type: ['object', 'null'] },
      private: { type: ['boolean', 'null'] },
      slotAt: { type: ['number', 'null'] },
      picked: { type: ['string', 'null'] },
      dropped: { type: ['array', 'null'], maxItems: 20 },
    },
    required: ['clientId'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const target = targetOf(o);
    const quest = optId(o, 'quest');
    const onlyMe = optBool(o, 'private');
    return addLine(ctx.services, { ...lineOf(o), attachments: attachmentsOf(ctx.services, o.attachments), ...(target ? { target } : {}), ...(quest ? { quest } : {}), ...(onlyMe !== undefined ? { private: onlyMe } : {}) }, HUMAN_ID);
  });
}

/** The keys tasks.addLine takes – the person's variant checks them (people/rpc-tasks.ts); the owner's are its schema above. */
export const LINE_KEYS = ['text', 'clientId', 'attachments', 'quest', 'target', 'private', 'slotAt', 'picked', 'dropped'];

/** The checked text, idempotency key, slot time and phrase choice of a tasks.addLine call (shared by the person's variant). */
export function lineOf(o: Obj): { text: string; clientId: string; slotAt?: number; picked?: string; dropped?: string[] } {
  const slotAt = optNum(o, 'slotAt', { min: 0 });
  const picked = optText(o, 'picked', { max: 200 });
  const dropped = optStrings(o, 'dropped', { maxItems: 20, max: 200 });
  return {
    text: optText(o, 'text', { max: 8000, multiline: true, allowEmpty: true }) ?? '', clientId: text(o, 'clientId', { max: 100 }),
    ...(slotAt !== undefined ? { slotAt } : {}), ...(picked ? { picked } : {}), ...(dropped ? { dropped } : {}),
  };
}
