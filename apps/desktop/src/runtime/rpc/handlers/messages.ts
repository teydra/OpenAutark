// RPC handlers: messages (list/send/edit/delete/stop/retry/schedule), registered from chats.ts (split from it, Einfach-Runde
// 2, point 22). Messages are sent as 'human' – B-050 K4 at a level: normal, important or silent, never both; K6 a `model` is
// the addressed agent's hint, `pin: true` pins it – chat/sticky-model.ts is the one writer. B-085: messages.send from an
// agent's own wf (owner scope with agentId) posts as that agent (sendAsAgent). 16.11.2026: the person's messages.send and
// messages.edit store a pasted key in the secrets catalog first and carry its handle (secrets/text-capture.ts addKeysSaved).
// One handler for every caller where the rules are the same through who calls (point 22, rpc/actor.ts): messages.list (a
// person from their visible time on, ids in their view; a connector its own chat's settled lines, at most 100),
// messages.edit / messages.delete (a person only their own text messages in a chat they are still in; the owner's phones
// only what the owner wrote; nobody changes what a person wrote but that person) and messages.stop (in a chat the caller
// reads). A person's and a connector's messages.send follow their own rules at nearly every step and stay variants
// (people/rpc-chats.ts, bridges/external-rpc.ts).
// 04.12.2026: an agent's wf send answers with `repair` – the notes for an ask block that became nothing (parse.ts repairNotesOf).
// Owns: param checks, scope rules and the human side of these flows. Never: business logic – it delegates to the chat
// service, dispatcher, wake queue and scheduler.

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { excerpt } from '../../../shared/text/chat-names.ts';
import type { Attachment, Message, SendMessageInput } from '../../../shared/model/chat.ts';
import type { Effort } from '../../../shared/model/providers.ts';
import type { ScheduleSpec } from '../../../shared/model/tasks.ts';
import { HINT_ID } from '../../../shared/model/model-guide.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { POST_PRIORITIES, scheduledPost } from '../../schedules/post.ts';
import { bad, id, input, notFound, optBool, optId, optIds, optMemberIds, optNum, optObj, optOneOf, optText, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { actorOf, pageRule, type Actor } from '../actor.ts';
import { membership } from '../../people/access.ts';
import { rememberConversation } from './system.ts';
import { attachedSecrets } from '../../secrets/chat-capture.ts';
import { addKeysSaved } from '../../secrets/text-capture.ts';
import { callLogOf, talkerOf } from '../../calls/wiring.ts';
import { callDevice } from './calls.ts';
import { todos } from '../../agents/chat-out.ts';
import { repairNotesOf } from '../../../shared/blocks/parse.ts'; // 04.12.2026: an agent's wf hears of an ask block that became nothing

const EFFORTS: readonly Effort[] = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const MAX_BODY = 100_000;
const MAX_ATTACHMENTS = 20;
/** messages.send's params – the person's line (an agent's own wf posts with the same keys, sendAsAgent). */
const SEND_PARAMS = {
  type: 'object', description: "model: the addressed agent's hint and the message's model tag; pin: true pins it for the tag; secrets: catalog handles; marks: dictation marks (B-082); speech: a line said live (SM8).",
  properties: {
    conversationId: { type: 'string', maxLength: 128 }, body: { type: ['string', 'null'], maxLength: MAX_BODY },
    attachments: { type: ['array', 'null'], maxItems: MAX_ATTACHMENTS }, mentions: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
    priority: { enum: ['normal', 'important', null] }, silent: { type: ['boolean', 'null'] }, replyTo: { type: ['string', 'null'], maxLength: 128 },
    model: { type: ['string', 'null'], maxLength: 200 }, effort: { enum: [...EFFORTS, 'auto', null] }, pin: { type: ['boolean', 'null'] },
    clientId: { type: ['string', 'null'], maxLength: 100 }, speech: { type: ['object', 'null'] }, secrets: {}, ultra: { type: ['boolean', 'null'] }, marks: {},
  },
  required: ['conversationId'], additionalProperties: false,
};

function chatOrThrow(services: RuntimeServices, conversationId: string) {
  return services.chats.get(conversationId) ?? notFound('Chat', { conversationId });
}

/**
 * Who may change or delete a message: nobody what a person of the organisation wrote but that person – their own text
 * messages, in a chat they are still in (else 'not found') –; phones and browsers act as the human and change only what the
 * human wrote.
 */
function mayChange(ctx: HandlerContext, who: Actor, messageId: string): void {
  const message = ctx.services.chats.message(messageId);
  if (who.person) {
    if (!message || !membership(ctx.services.db, who.id, message.conversationId)) throw new WorkforceError('not_found', 'Message not found.', { details: { messageId } });
    if (message.authorId !== who.id || message.kind !== 'text') throw new WorkforceError('forbidden', 'Only your own messages can be changed.', { details: { messageId } });
    return;
  }
  if (!message) notFound('Message', { messageId });
  if (message.authorKind === 'human' && isPersonId(message.authorId)) {
    throw new WorkforceError('forbidden', 'Only the person who wrote this message can change it.', { details: { messageId } });
  }
  if (ctx.scope.kind !== 'device') return;
  if (message.authorKind !== 'human' || message.authorId !== HUMAN_ID) throw new WorkforceError('forbidden', 'Only your own messages can be changed from this device.', { details: { messageId } });
}

/**
 * Attachments must be stored files; size/mime come from the store, never from the client (also the task door and an
 * external agent's messages.send – point 22: one copy; `fromStore` there: the name and length too, `max` its own limit).
 */
export function attachmentsOf(services: RuntimeServices, value: unknown, options: { max?: number; fromStore?: true } = {}): Attachment[] {
  const max = options.max ?? MAX_ATTACHMENTS;
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) bad('attachments', `a list of at most ${max} attachments`);
  return value.map((entry) => {
    const a = input(entry);
    const fileId = text(a, 'fileId', { max: 64 });
    const ref = services.files.get(fileId) ?? bad('attachments', 'files uploaded with files.upload');
    const attachment: Attachment = { fileId: ref.id, name: (options.fromStore ? undefined : optText(a, 'name', { max: 200 })) ?? ref.name, mime: ref.mime, size: ref.size };
    if (ref.width !== undefined) attachment.width = ref.width;
    if (ref.height !== undefined) attachment.height = ref.height;
    const duration = ref.durationMs ?? (options.fromStore ? undefined : optNum(a, 'durationMs', { min: 0, max: 7 * 24 * 3_600_000 }));
    if (duration !== undefined) attachment.durationMs = duration;
    return attachment;
  });
}

/**
 * B-050 K4: a message's level – `priority` and `silent` (quiet: lands in the history, wakes only @mentioned
 * members, never unread or pushed); a message is never both important and silent.
 */
export function levelOf(o: Obj): { priority?: 'normal' | 'important'; silent?: boolean } { // also the person's messages.send
  const priority = optOneOf(o, 'priority', ['normal', 'important']);
  const silent = optBool(o, 'silent');
  if (silent && priority === 'important') bad('silent', 'either silent or priority important, not both');
  return { ...(priority ? { priority } : {}), ...(silent ? { silent } : {}) };
}

/** K6: the model asked for with a message or a new task – a model id (it reaches prompts and the chat line) or 'auto'. */
function modelOf(o: Obj): string | undefined {
  const model = optText(o, 'model', { max: 200 });
  if (model !== undefined && model !== 'auto' && !HINT_ID.test(model)) bad('model', 'a model id or auto');
  return model;
}

/** Agents to stop in a chat: running there now (dispatcher), or still streaming a message. */
export function runningIn(services: RuntimeServices, conversationId: string, agentId?: string): string[] {
  const out = new Set<string>();
  for (const item of services.dispatcher.activity()) {
    if (!item.split && item.conversationId === conversationId && (!agentId || item.agentId === agentId)) out.add(item.agentId); // B-057: a split's lane is stopped through its group
  }
  for (const message of services.chats.messages(conversationId, { limit: 30 })) {
    if (message.state === 'streaming' && message.authorKind === 'agent' && (!agentId || message.authorId === agentId)) out.add(message.authorId);
  }
  if (agentId) out.add(agentId);
  return [...out];
}

/** The newest `limit` lines before `beforeSeq`; `settled`: without a run's live row (its answer comes when it is done) – the page then reads on past such rows, so it is full while older lines exist. */
function linesBefore(s: RuntimeServices, conversationId: string, beforeSeq: number | undefined, limit: number, settled: boolean): Message[] {
  for (let take = limit; ;) {
    const rows = s.chats.messages(conversationId, { beforeSeq, limit: take });
    const kept = settled ? rows.filter((message) => message.state !== 'streaming') : rows;
    if (kept.length >= limit || rows.length < take) return kept.slice(-limit);
    take = limit + rows.length - kept.length;
  }
}

/** What only the person's lines carry: an agent's own wf sends text, attachments, mentions, a level and replyTo. */
const PERSON_ONLY = ['model', 'effort', 'pin', 'speech', 'secrets', 'ultra', 'marks'] as const;

/**
 * B-085: messages.send from an agent's own wf (owner scope with agentId, http/ws.ts) posts as that agent – its member
 * rules, no self-wake – under its running main turn, else under no run; its ask blocks become to-dos (agents/chat-out.ts).
 */
function sendAsAgent(ctx: HandlerContext, agentId: string, conversationId: string, o: Obj): Message {
  const { services } = ctx;
  const agent = services.org.get(agentId);
  if (!agent || agent.archivedAt !== undefined) throw new WorkforceError('forbidden', 'This agent is archived or gone.', { details: { agentId } });
  for (const key of PERSON_ONLY) if (o[key] !== undefined) bad(key, "no value on an agent's line (text, attachments, mentions, priority or silent, replyTo)");
  const body = text(o, 'body', { max: 60_000, allowEmpty: true, multiline: true });
  if (!body.trim()) bad('body', 'text'); // files go with text
  const attachments = attachmentsOf(services, o.attachments);
  const mentions = optMemberIds(o, 'mentions', 20);
  const runId = services.dispatcher.activity().find((item) => item.agentId === agentId && !item.split)?.runId;
  const message = services.chats.send({
    conversationId, body, authorId: agentId, authorKind: 'agent', ...levelOf(o), ...(attachments.length ? { attachments } : {}),
    ...(mentions?.length ? { mentions } : {}), ...(optId(o, 'replyTo') ? { replyTo: optId(o, 'replyTo') } : {}), ...(runId ? { runId } : {}),
  });
  todos(services, message);
  // 04.12.2026 (A3 rule 3): an ask block that became nothing (invalid, or a to-do without its question and context) is said
  // in the answer – the agent's wf prints it – as a turn's text gets it in its next turn (shared/blocks/parse.ts)
  const repair = repairNotesOf(body);
  return repair.length ? { ...message, repair } as Message : message;
}

export function registerMessages(table: HandlerTable): void {
  table.add('messages.list', { agent: 'open', person: 'member', external: true, params: {
    type: 'object',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      beforeSeq: { type: ['integer', 'null'], minimum: 0 },
      before: { type: ['string', 'null'], maxLength: 128 },
      limit: { type: ['integer', 'null'], minimum: 1, maximum: 200 },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const { chat, from } = who.reads(id(o, 'conversationId'));
    const page = pageRule(ctx);
    // phone-local 02.12.2026: a phone that reads its local store names its oldest line by id (its seqs are its own) – this PC's seq of it
    const before = optId(o, 'before');
    const at = before === undefined ? undefined : ctx.services.chats.message(before);
    if (before !== undefined && at?.conversationId !== chat.id) notFound('Line');
    return linesBefore(ctx.services, chat.id, at ? at.seq : optNum(o, 'beforeSeq', { min: 0 }), optNum(o, 'limit', { min: 1, max: page.max }) ?? page.size, page.settled)
      .filter((message) => message.createdAt >= from).map(who.message);
  });
  addKeysSaved(table, 'messages.send', SEND_PARAMS, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const chat = chatOrThrow(ctx.services, conversationId);
    if (ctx.scope.kind === 'owner' && ctx.scope.agentId) return sendAsAgent(ctx, ctx.scope.agentId, conversationId, o); // B-085: an agent's own wf
    const body = text(o, 'body', { max: MAX_BODY, allowEmpty: true, multiline: true });
    const attachments = attachmentsOf(ctx.services, o.attachments);
    const secrets = attachedSecrets(ctx.services, conversationId, o.secrets);
    if (!body.trim() && !attachments.length && !secrets.length) bad('body', 'text or an attachment');
    const level = levelOf(o);
    const model = modelOf(o);
    const pin = optBool(o, 'pin');
    if (pin && model === undefined) bad('pin', 'pin: true only together with a model');
    const ultra = optBool(o, 'ultra'); // B-057 (owner 30.10.2026): Ultra suggested for this one message – a hint, the agent decides
    const mentions = optMemberIds(o, 'mentions', 50);
    // A line said live belongs to this device's call in the chat (the one speech.call names, else the open one, else a new
    // one – calls/call-log.ts). A plain one the call talker answers (calls/talker.ts), stored quiet until it passes it on.
    const speech = o.speech as { live?: unknown; call?: unknown } | undefined;
    const device = speech?.live === true && (ctx.scope.kind === 'owner' || ctx.scope.kind === 'device') ? callDevice(ctx) : undefined;
    const log = device ? callLogOf(ctx.services) : undefined;
    const callId = device && log ? log.start(conversationId, device, ctx.signal, typeof speech?.call === 'string' ? speech.call : undefined) : undefined;
    const talker = callId && body.trim() && !attachments.length && !secrets.length && !mentions?.length && !Object.keys(level).length && model === undefined && !ultra ? talkerOf(ctx.services) : undefined;
    const talks = talker?.serves(conversationId, callId) ? talker : undefined; // B-081: as the agent who rang this call
    const relay = talker && !talks && callId && log?.relays(conversationId, callId) ? true as const : undefined; // owner 19.11.2026: the voice of the PC that holds the call answers it
    const message = ctx.services.chats.send({
      conversationId, body, attachments, mentions, ...level, ...(talks || relay ? { silent: true } : {}),
      replyTo: optId(o, 'replyTo'), model, effort: optOneOf(o, 'effort', [...EFFORTS, 'auto']), ...(pin ? { pin } : {}),
      clientId: optText(o, 'clientId', { max: 100 }), authorId: HUMAN_ID, authorKind: 'human',
      speech: o.speech as SendMessageInput['speech'], // SM8: validated and capped by the chat service (chat/speech-meta.ts)
      marks: o.marks as SendMessageInput['marks'], // B-082: checked against the body there too (cleanMarks)
      meta: { ...(secrets.length ? { secrets } : {}), ...(ultra ? { ultra: true as const } : {}), ...(callId && device ? { call: { id: callId, participant: `device:${device.key}`, name: device.name, ...(relay ? { relay } : {}) } } : {}) },
    });
    talks?.heard(message);
    // Writing joins the room (chat service); a room an agent hid moves to the main list too (C1).
    if (chat.settings.hiddenFromList && !chat.settings.system) ctx.services.chats.update(conversationId, { settings: { hiddenFromList: undefined } }, HUMAN_ID);
    rememberConversation(ctx, conversationId);
    return message;
  });
  addKeysSaved(table, 'messages.edit', {
    type: 'object', description: 'Changes the text of a message the person wrote.',
    properties: { id: { type: 'string', maxLength: 128 }, body: { type: 'string', maxLength: MAX_BODY } }, required: ['id', 'body'],
  }, (params, ctx) => {
    const who = actorOf(ctx);
    const o = input(params);
    const messageId = id(o);
    const body = text(o, 'body', { max: MAX_BODY, multiline: true });
    mayChange(ctx, who, messageId);
    return who.message(ctx.services.chats.edit(messageId, body, who.id));
  }, { person: 'member' });
  table.add('messages.delete', { agent: 'open', person: 'member', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    const messageId = id(input(params));
    mayChange(ctx, who, messageId);
    ctx.services.chats.removeMessage(messageId, who.id);
    return { ok: true };
  });
  table.add('messages.stop', { agent: 'open', person: 'member', params: {
    type: 'object',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, agentId: { type: ['string', 'null'], maxLength: 128 } },
  } }, async (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const conversationId = who.reads(id(o, 'conversationId')).chat.id;
    const only = optId(o, 'agentId');
    const agents = runningIn(ctx.services, conversationId, only);
    await Promise.all(agents.map((agentId) => ctx.services.dispatcher.interrupt(agentId, conversationId)));
    // B-057 S13: the person's Stop also ends the splits of this chat – of an agent whose only work here is splits, too.
    // Only here: dispatcher.interrupt never stops splits (a task's end or take-back must not end unrelated groups).
    try { ctx.services.splits?.stop({ conversationId, ...(only ? { agentId: only } : {}) }, who.id); } catch (error) {
      ctx.services.log.warn('stopping the splits of a chat failed', { conversationId, error: String(error) });
    }
    return { ok: true };
  });
  table.add('messages.retry', { agent: 'open', params: { type: 'object', properties: { messageId: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const messageId = id(input(params), 'messageId');
    const { chats, org, wakes } = ctx.services;
    const message = chats.message(messageId) ?? notFound('Message', { messageId });
    if (message.authorKind !== 'agent') bad('messageId', 'an answer written by an agent');
    if (message.state !== 'failed' && message.state !== 'stopped') {
      throw new WorkforceError('conflict', 'Only failed or stopped answers can be retried.', { details: { messageId, state: message.state } });
    }
    const agent = org.get(message.authorId);
    if (!agent || agent.archivedAt !== undefined) throw new WorkforceError('conflict', 'This agent is archived.', { details: { agentId: message.authorId } });
    if (!chats.members(message.conversationId).some((member) => member.memberId === agent.id)) {
      throw new WorkforceError('conflict', 'This agent is no longer in the chat.', { details: { agentId: agent.id } });
    }
    const why = message.state === 'failed' ? `failed${message.meta.error ? ` (${excerpt(String(message.meta.error), 160)})` : ''}` : 'was stopped';
    // A turn the human asked for ('manual'): on the stopped run's task it continues that task (a pause ends).
    const taskId = message.taskId ?? (message.runId ? ctx.services.runs.get(message.runId)?.taskId : undefined);
    wakes.wake({
      agentId: agent.id, reason: 'manual', conversationId: message.conversationId, taskId,
      note: `${ctx.services.settings.get().profile.name.trim() || 'The person'} asked me to try again: my answer ${why}.`, coalesceKey: `retry:${messageId}`,
    });
    return { ok: true };
  });
  table.add('messages.schedule', { agent: 'open', params: {
    type: 'object',
    description: '`priority` \'important\' posts it as important (B-050 K4: \'silent\' posts it quietly).',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      body: { type: ['string', 'null'] },
      spec: { type: ['object', 'null'] },
      mentions: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
      priority: { type: 'string', enum: ['normal', 'important', 'silent', null] },
      ultra: { type: ['boolean', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    chatOrThrow(ctx.services, conversationId);
    const body = text(o, 'body', { max: MAX_BODY, multiline: true });
    const mentions = optIds(o, 'mentions', 50);
    const spec = optObj(o, 'spec') ?? bad('spec', 'a schedule spec ({at} | {cron} | {everyMs} | {times})');
    const post = scheduledPost(body, { mentions, priority: optOneOf(o, 'priority', POST_PRIORITIES), ultra: optBool(o, 'ultra') === true }); // B-050 K4: 'silent' too; B-057: Ultra suggested
    // The scheduler validates the spec (times, cron syntax, limits).
    return ctx.services.scheduler.create({ ownerId: HUMAN_ID, conversationId, spec: spec as ScheduleSpec, ...post });
  });
}
