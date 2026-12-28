// RPC handler: the person's line – tasks.addLine, the one task door (runtime/tasks/line.ts) for the Tasks page's line, the
// floating to-do button, the Android bubble and "/todo" in a chat: each line a task now through
// runtime/tasks/quick.ts quickCreate (the function) – the router's to place by default, or their own at a time they
// confirmed, in a quest; `from` names the door (phone · float · a chat – the task's origin, rebuild tasks P7). Files are checked like a chat message's (messages.ts attachmentsOf: stored files only).
// The line names no owner (08.12.2026); "Give to…" on the task hands it on. Einfach-Runde 2 (30.11.2026): the old second door tasks.quickCreate is gone.
// tasks.draft/saveDraft: the same line while it is unsent (runtime/tasks/draft.ts), for the owner and their own phone only.
// tasks.now: what matters to the owner right now, for the phone's bubble (runtime/tasks/now.ts) – for the same two only.
// Owns: param checks and scope rules. Never: business logic.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { LINE_DEVICES, LINE_TEXT_MAX, type LineFrom } from '../../../shared/model/task-center.ts';
import { DRAFT_FILES_MAX, DRAFT_TEXT_MAX } from '../../../shared/model/task-draft.ts';
import { saveTaskDraft, taskDraft } from '../../tasks/draft.ts';
import { addLine } from '../../tasks/line.ts';
import { nowList } from '../../tasks/now.ts';
import { bad, id, input, oneOf, onlyKeys, optBool, optId, optNum, optObj, optStrings, optText, text, type Obj } from '../params.ts';
import { readerDevice } from '../actor.ts';
import type { HandlerTable } from '../table.ts';
import { cleanMarks, type TextMarks } from '../../../shared/voice/marks.ts';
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
      marks: { type: ['object', 'null'], description: 'which words of text were spoken with which attached recording ({ dictated: [{ start, end, file }] })' },
    },
    required: ['clientId'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const quest = optId(o, 'quest');
    return addLine(ctx.services, { ...lineOf(o), attachments: attachmentsOf(ctx.services, o.attachments), ...(quest ? { quest } : {}), readOn: readerDevice(ctx) }, HUMAN_ID);
  });
  table.add('tasks.draft', { agent: 'open', params: { type: 'object', description: 'the owner\'s one unsent task line (Tasks page and phone bubble)', properties: {} } }, (_params, ctx) => ({ ...taskDraft(ctx.services), recalls: true as const }));
  table.add('tasks.now', { agent: 'person', params: {
    type: 'object',
    description: 'what matters to the owner right now: due to-dos and chats with unread lines, the most pressing first; later marks a row that can wait. rank: wait for the AI\'s order. all: every open to-do, planned ones too.',
    properties: { rank: { type: 'boolean' }, all: { type: 'boolean' } },
    additionalProperties: false,
  } }, (params, ctx) => nowList(ctx.services, { rank: optBool(input(params), 'rank'), all: optBool(input(params), 'all') }));
  table.add('tasks.saveDraft', { agent: 'open', params: {
    type: 'object',
    description: 'saves the unsent task line from the state (store, rev) it was made from; saved: false brings the line as it is now when it changed since.',
    properties: {
      store: { type: 'string', maxLength: 64 },
      rev: { type: 'number' },
      save: { type: 'string', maxLength: 100, description: 'this save\'s own id' },
      text: { type: 'string', maxLength: DRAFT_TEXT_MAX },
      attachments: { type: 'array', maxItems: DRAFT_FILES_MAX },
      carried: { type: 'array', maxItems: DRAFT_TEXT_MAX + DRAFT_FILES_MAX, description: 'rows and files carried from another PC' },
    },
    required: ['store', 'rev', 'save', 'text', 'attachments'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const files = (o.attachments as unknown[]).map((entry) => input(entry));
    const here = files.filter((file) => ctx.services.files.get(text(file, 'fileId', { max: 64 })));
    return saveTaskDraft(ctx.services, {
      store: String(o.store), rev: optNum(o, 'rev', { min: 0 }) ?? 0, save: text(o, 'save', { max: 100 }),
      text: optText(o, 'text', { max: DRAFT_TEXT_MAX, multiline: true, allowEmpty: true }) ?? '',
      attachments: attachmentsOf(ctx.services, here, { max: DRAFT_FILES_MAX }),
      ...(Array.isArray(o.carried) ? { carried: o.carried.map((key) => text({ key }, 'key', { max: 70 })) } : {}),
    }, files.filter((file) => !here.includes(file)).map((file) => String(file.fileId)));
  });
}

/** The keys tasks.addLine takes – the person's variant checks them (people/rpc-tasks.ts); the owner's are its schema above. */
export const LINE_KEYS = ['text', 'clientId', 'attachments', 'quest', 'slotAt', 'picked', 'dropped', 'from', 'marks'];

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
export function lineOf(o: Obj): { text: string; clientId: string; slotAt?: number; picked?: string; dropped?: string[]; from?: LineFrom; marks?: TextMarks } {
  const slotAt = optNum(o, 'slotAt', { min: 0 });
  const picked = optText(o, 'picked', { max: 200 });
  const dropped = optStrings(o, 'dropped', { maxItems: 20, max: 200 });
  const from = fromOf(o);
  const line = optText(o, 'text', { max: LINE_TEXT_MAX, multiline: true, allowEmpty: true }) ?? '';
  const marks = cleanMarks(line, o.marks);
  return {
    text: line, clientId: text(o, 'clientId', { max: 100 }),
    ...(slotAt !== undefined ? { slotAt } : {}), ...(picked ? { picked } : {}), ...(dropped ? { dropped } : {}), ...(from ? { from } : {}), ...(marks ? { marks } : {}),
  };
}
