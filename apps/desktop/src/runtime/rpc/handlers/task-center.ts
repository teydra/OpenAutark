// RPC handler: the person's line – tasks.addLine, the one task door (runtime/tasks/line.ts) for the Tasks page's line, the
// floating to-do button, the Android bubble and "/todo" in a chat: each line a task now through
// runtime/tasks/quick.ts quickCreate (the function) – the router's to place by default, or their own at a time they
// confirmed, in a quest; `from` names the door (phone · float · a chat – the task's origin, rebuild tasks P7). Files are checked like a chat message's (messages.ts attachmentsOf: stored files only).
// The line names no owner (08.12.2026); "Give to…" on the task hands it on. Einfach-Runde 2 (30.11.2026): the old second door tasks.quickCreate is gone.
// Owns: param checks and scope rules. Never: business logic.

import { WorkforceError } from '../../../shared/errors.ts';
import { isLocalDraftWriter } from '../../security/rpc-guard.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { LINE_DEVICES, LINE_TEXT_MAX, QUICK_TARGET_KINDS, type LineFrom, type QuickTaskTarget } from '../../../shared/model/task-center.ts';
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
      text: { type: ['string', 'null'], maxLength: LINE_TEXT_MAX },
      clientId: { type: 'string', maxLength: 100 },
      attachments: { type: ['array', 'null'], maxItems: 20 },
      quest: { type: ['string', 'null'], maxLength: 128 },
      slotAt: { type: ['number', 'null'] },
      picked: { type: ['string', 'null'] },
      dropped: { type: ['array', 'null'], maxItems: 20 },
      from: { type: ['string', 'object', 'null'], description: 'the door: phone, float or { chat } (its origin)' },
      draft: { type: ['boolean', 'null'], description: 'write the line as a draft (one row, kept until a call without draft sends it)' },
      taskId: { type: ['string', 'null'], maxLength: 128, description: 'the draft line\'s task id (the first draft write answered it)' },
      seq: { type: ['integer', 'null'], minimum: 0 },
      pieces: { type: ['integer', 'null'], minimum: 0 },
      open: { type: ['boolean', 'null'] },
    },
    required: ['clientId'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const line = lineOf(o);
    // A taskId without draft is a Send, including retries and a first write on another PC.
    if ((line.draft || line.taskId) && !isLocalDraftWriter(ctx.scope)) throw new WorkforceError('forbidden', 'Only the writer can change a draft.');
    const quest = optId(o, 'quest');
    return addLine(ctx.services, { ...line, attachments: attachmentsOf(ctx.services, o.attachments), ...(quest ? { quest } : {}) }, HUMAN_ID);
  });
}

/** The keys tasks.addLine takes – the person's variant checks them (people/rpc-tasks.ts); the owner's are its schema above. */
export const LINE_KEYS = ['text', 'clientId', 'attachments', 'quest', 'slotAt', 'picked', 'dropped', 'from', 'draft', 'taskId', 'seq', 'pieces', 'open'];

/** Where the line comes from (shared/model/task-center.ts LineFrom); whether the caller reads that chat or message is runtime/tasks/line.ts's. */
function fromOf(o: Obj): LineFrom | undefined {
  if (o.from === undefined || o.from === null) return undefined;
  if (typeof o.from === 'string') return oneOf(o, 'from', LINE_DEVICES);
  const from = optObj(o, 'from')!;
  onlyKeys(from, ['chat'], 'from');
  if (typeof from.chat === 'string') return { chat: id(from, 'chat') };
  return bad('from', 'one of phone, float or { chat }');
}

/** The checked text, idempotency key, slot time, phrase choice and source of a tasks.addLine call (shared by the person's variant). */
export function lineOf(o: Obj): { text: string; clientId: string; slotAt?: number; picked?: string; dropped?: string[]; from?: LineFrom; draft?: true; taskId?: string; seq?: number; pieces?: number; open?: boolean; keepText?: true } {
  const slotAt = optNum(o, 'slotAt', { min: 0 });
  const picked = optText(o, 'picked', { max: 200 });
  const dropped = optStrings(o, 'dropped', { maxItems: 20, max: 200 });
  const from = fromOf(o);
  const draft = optBool(o, 'draft') === true; // a draft line (tasks/draft.ts): its own fields, and `text` absent keeps the words
  const taskId = optId(o, 'taskId');
  const seq = optNum(o, 'seq', { min: 0 });
  const pieces = optNum(o, 'pieces', { min: 0 });
  const open = optBool(o, 'open');
  return {
    ...(draft ? { draft: true as const } : {}), ...(taskId ? { taskId } : {}), ...(seq !== undefined ? { seq } : {}), ...(pieces !== undefined ? { pieces } : {}),
    ...(open !== undefined ? { open } : {}), ...(draft && (o.text === undefined || o.text === null) ? { keepText: true as const } : {}),
    text: optText(o, 'text', { max: LINE_TEXT_MAX, multiline: true, allowEmpty: true }) ?? '', clientId: text(o, 'clientId', { max: 100 }),
    ...(slotAt !== undefined ? { slotAt } : {}), ...(picked ? { picked } : {}), ...(dropped ? { dropped } : {}), ...(from ? { from } : {}),
  };
}
