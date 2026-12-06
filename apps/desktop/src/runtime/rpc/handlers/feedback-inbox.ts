// RPC handlers of the team side of feedback (B-055 Q2/Q3): the inbox on the PC holding the team's key and
// `wf feedback setup`. The inbox (other people's reports) is the owner's: the desktop window, the local wf CLI with the
// launch token and, 16.11.2026, the owner's own phone with 'settings' on a secure transport (Settings › Feedback on the
// phone) – never a person of the organisation, a linked PC or an agent. Setup (it writes keys from a service-account file
// of this PC) stays with the owner.
// Owns: param checks. Never: the inbox or setup behaviour (runtime/feedback/inbox.ts, setup.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { DOCUMENT_ID } from '../../feedback/drop.ts';
import type { FeedbackApi } from '../extras.ts';
import { bad, input, num, onlyKeys, optBool, text, type Obj } from '../params.ts';
import { FEEDBACK_FILES_MAX, FEEDBACK_IMAGES_MAX } from '../../../shared/model/feedback-delivery.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';


function inbox(ctx: HandlerContext): NonNullable<FeedbackApi['inbox']> {
  const api = ctx.extras.feedback.inbox;
  if (!api) throw new WorkforceError('unavailable', 'The feedback inbox is not available.');
  return api;
}

function reportId(o: Obj): string {
  const id = text(o, 'id', { max: 64 });
  if (!DOCUMENT_ID.test(id)) bad('id', 'a report id');
  return id;
}

export function register(table: HandlerTable): void {
  table.add('feedback.inboxList', { agent: 'open', secure: true, params: { type: 'object', description: 'the team inbox on the PC holding the team\'s private key.', properties: {}, additionalProperties: false } }, (params, ctx) => {
    return inbox(ctx).list();
  });
  table.add('feedback.inboxFetch', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Fetches the mailbox now (opened and stored on this PC; the letter stays for the team\'s other PCs and companies).',
    properties: {},
    additionalProperties: false,
  } }, (params, ctx) => {
    return inbox(ctx).fetch();
  });
  table.add('feedback.inboxRemove', { agent: 'message', secure: true, params: {
    type: 'object',
    description: 'Deletes the report on this PC and its letter in the mailbox (it does not come back).',
    properties: { id: { type: ['string', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return inbox(ctx).remove(reportId(o));
  });
  table.add('feedback.inboxMark', { agent: 'message', secure: true, params: {
    type: 'object',
    description: 'Marks a stored report done or not relevant (null clears it); a marked one is removed 7 days later.',
    properties: { id: { type: ['string', 'null'] }, as: {} },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const as = o.as;
    if (as !== null && as !== 'done' && as !== 'irrelevant') bad('as', '"done", "irrelevant" or null');
    return inbox(ctx).mark(reportId(o), as as 'done' | 'irrelevant' | null);
  });
  table.add('feedback.inboxImage', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'Image `index` (0-based) of a stored report.',
    properties: { id: { type: ['string', 'null'] }, index: { type: ['integer', 'null'], minimum: 0 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    return inbox(ctx).image(reportId(o), num(o, 'index', { integer: true, min: 0, max: FEEDBACK_IMAGES_MAX - 1 }));
  });
  table.add('feedback.inboxFile', { agent: 'open', secure: true, params: {
    type: 'object',
    description: 'File `index` (0-based) of a stored report, with the name and type its sender gave.',
    properties: { id: { type: ['string', 'null'] }, index: { type: ['integer', 'null'], minimum: 0 } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const api = inbox(ctx);
    if (!api.file) throw new WorkforceError('unavailable', 'The feedback inbox is not available.');
    return api.file(reportId(o), num(o, 'index', { integer: true, min: 0, max: FEEDBACK_FILES_MAX - 1 }));
  });
  table.add('feedback.setup', { agent: 'message', secure: true, params: {
    type: 'object',
    description: 'wf feedback setup: keys into the vault, receiver.json, the rules to paste.',
    properties: {
      project: { type: ['string', 'null'], maxLength: 30 },
      apiKey: { type: ['string', 'null'], maxLength: 100 },
      serviceAccountPath: { type: ['string', 'null'], maxLength: 1024 },
      rotate: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const setup = ctx.extras.feedback.setup;
    if (!setup) throw new WorkforceError('unavailable', 'Feedback setup is not available.');
    return setup.call(ctx.extras.feedback, {
      project: text(o, 'project', { max: 30 }),
      apiKey: text(o, 'apiKey', { max: 100 }),
      serviceAccountPath: text(o, 'serviceAccountPath', { max: 1024 }),
      rotate: optBool(o, 'rotate'),
    });
  });
}
