// RPC handlers: messages (list/send/edit/delete/stop/retry), registered from chats.ts (split from it, Einfach-Runde
// 2, point 22). Messages are sent as 'human' – B-050 K4 at a level: normal, important or silent, never both; a line carries
// no model choice (15.12.2026). B-085: messages.send from an
// agent's own wf (owner scope with agentId) posts as that agent (sendAsAgent). 16.11.2026: the person's messages.send and
// messages.edit store a pasted key in the secrets catalog first and carry its handle (secrets/text-capture.ts addKeysSaved).
// One handler for every caller where the rules are the same through who calls (point 22, rpc/actor.ts): messages.list (a
// person from their visible time on, ids in their view),
// messages.edit / messages.delete (a person only their own text messages in a chat they are still in; the owner's phones
// only what the owner wrote; nobody changes what a person wrote but that person) and messages.stop (in a chat the caller
// reads). A person's messages.send follows its own rules at nearly every step and stays a variant
// (people/rpc-chats.ts). Both reject a queued message bound to an earlier meeting audience.
// A plugin's send, edit and delete stand under its own name and touch only its own lines (rpc/plugin-writes.ts), in chats the
// person of this PC may write in.
// 04.12.2026: an agent's wf send answers with `repair` – the notes for an ask block that became nothing (agents/repair-notes.ts).
// Owns: param checks, scope rules and the human side of these flows. Never: business logic – it delegates to the chat
// service, dispatcher and wake queue.

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { excerpt } from '../../../shared/text/chat-names.ts';
import type { Attachment, Message, SendMessageInput } from '../../../shared/model/chat.ts';
import { pluginOf } from '../../../shared/model/external-contacts.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { messageIdFor } from '../../chat/message-repo.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { bad, id, input, notFound, optBool, optId, optMemberIds, optNum, optOneOf, optText, text, type Obj } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { actorOf, readerDevice, type Actor } from '../actor.ts';
import { checkRoomSend } from '../../chat/room-visibility.ts';
import { checkChatTarget, screenAuthor, screenReceipt } from '../chat-target.ts';
import { asPlugin, lineKey, ownLine, pluginIn, placeOf, without, type PluginWriter } from '../plugin-writes.ts';
import { membership } from '../../people/access.ts';
import { rememberConversation } from './system.ts';
import { attachedSecrets } from '../../secrets/chat-capture.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { addKeysSaved } from '../../secrets/text-capture.ts';
import { stayIn } from '../../calls/stay.ts';
import { callLogOf } from '../../calls/wiring.ts';
import { callDevice } from './calls.ts';
import { wentOld } from '../../chat/old-lines.ts';
import { saidHere } from '../../person/said.ts';
import { markRefusal, markedLine, todos } from '../../agents/chat-line.ts';
import { stopInChat } from '../../agents/stop-in-chat.ts';
import { takeUpHeld } from '../../agents/held-turns.ts';
import { goOn } from '../../agents/team-rest.ts';
import { stopTeams } from '../../agents/team-stop.ts';
import { repairNotesOf } from '../../agents/repair-notes.ts'; // 04.12.2026: an agent's wf hears of an ask block that became nothing

const MAX_BODY = 100_000;
const MAX_ATTACHMENTS = 20;
/** messages.send's params – the person's line (an agent's own wf posts with the same keys, sendAsAgent). */
const SEND_PARAMS = {
  type: 'object', description: "A line carries no model choice (the agent's own model decides); secrets: catalog handles; marks: dictation marks (B-082); speech: a line said live (SM8); via: 'phone' for a line typed into the phone's use bubble.",
  properties: {
    conversationId: { type: 'string', maxLength: 128 }, chatRef: { type: 'string' }, body: { type: ['string', 'null'], maxLength: MAX_BODY },
    roomPublished: { type: 'string', maxLength: 64 },
    attachments: { type: ['array', 'null'], maxItems: MAX_ATTACHMENTS }, mentions: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
    priority: { enum: ['normal', 'important', null] }, silent: { type: ['boolean', 'null'] }, replyTo: { type: ['string', 'null'], maxLength: 128 },
    clientId: { type: ['string', 'null'], maxLength: 100 }, speech: { type: ['object', 'null'] }, secrets: {}, ultra: { type: ['boolean', 'null'] }, marks: {}, via: { enum: ['phone', null] },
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
  who.mayAct(message.conversationId);
  if (message.authorKind === 'human' && isPersonId(message.authorId)) {
    throw new WorkforceError('forbidden', 'Only the person who wrote this message can change it.', { details: { messageId } });
  }
  if (ctx.scope.kind !== 'device') return;
  if (message.authorKind !== 'human' || message.authorId !== HUMAN_ID) throw new WorkforceError('forbidden', 'Only your own messages can be changed from this device.', { details: { messageId } });
}

/**
 * Attachments must be stored files; size/mime come from the store, never from the client (also the task door – point 22:
 * one copy; `fromStore`: the name and length too, `max` its own limit).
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

/** What only the person's lines carry: an agent's own wf sends text, attachments, mentions, a level and replyTo. */
const PERSON_ONLY = ['speech', 'secrets', 'ultra', 'marks', 'chatRef', 'roomPublished'] as const;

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
  const loud = levelOf(o);
  const level = loud.silent ? 'quiet' : loud.priority === 'important' ? 'push' : 'normal';
  const unmarkable = markRefusal(body, level, { s: services, agentId, conversationId }); // as chat.send: a mark that would be wrong sends nothing
  if (unmarkable) throw new WorkforceError('bad_request', unmarkable, { details: { param: 'body' } });
  const attachments = attachmentsOf(services, o.attachments);
  const mentions = optMemberIds(o, 'mentions', 20);
  const runId = services.dispatcher.activity().find((item) => item.agentId === agentId && !item.split)?.runId;
  const message = services.chats.send({
    conversationId, ...markedLine(body, level), authorId: agentId, authorKind: 'agent', ...loud, ...(attachments.length ? { attachments } : {}),
    ...(mentions?.length ? { mentions } : {}), ...(optId(o, 'replyTo') ? { replyTo: optId(o, 'replyTo') } : {}), ...(runId ? { runId } : {}),
  });
  todos(services, message);
  // 04.12.2026 (A3 rule 3): an ask block that became nothing (invalid, or a to-do without its question and context) is said
  // in the answer – the agent's wf prints it – as a turn's text gets it in its next turn (agents/repair-notes.ts)
  const repair = repairNotesOf(body);
  return repair.length ? { ...message, repair } as Message : message;
}

/** messages.send of a plugin's own code: its line, under its name (rpc/plugin-writes.ts). It joins no chat, and its ask blocks become no to-dos. */
function sendAsPlugin(ctx: HandlerContext, plugin: PluginWriter, conversationId: string, o: Obj): Message {
  without(o, [...PERSON_ONLY, 'via'], 'line (text, attachments, mentions, priority or silent, replyTo)');
  const body = text(o, 'body', { max: 60_000, allowEmpty: true, multiline: true });
  if (!body.trim()) bad('body', 'text'); // files go with text
  const attachments = attachmentsOf(ctx.services, o.attachments);
  const mentions = optMemberIds(o, 'mentions', 20);
  const replyTo = optId(o, 'replyTo');
  const clientId = optText(o, 'clientId', { max: 100 });
  const place = placeOf(ctx.services, plugin, conversationId);
  actorOf(ctx).mayAct(place.conversationId);
  chatOrThrow(ctx.services, place.conversationId);
  const key = clientId ? lineKey(ctx.services, plugin, clientId) : undefined;
  const sent = key ? ctx.services.chats.message(messageIdFor(place.conversationId, key, 0)) : undefined;
  if (sent && pluginOf(sent.authorId) === plugin.id) return sent; // the same line given again, also when the plugin's title was another one then
  return ctx.services.chats.send({
    ...place, body, authorId: plugin.author, authorKind: 'external', ...levelOf(o), ...(attachments.length ? { attachments } : {}),
    ...(mentions?.length ? { mentions } : {}), ...(replyTo ? { replyTo } : {}), ...(key ? { clientId: key } : {}),
  });
}

export function registerMessages(table: HandlerTable): void {
  table.add('messages.list', { agent: 'open', person: 'member', params: {
    type: 'object',
    properties: {
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      chatRef: { type: 'string', maxLength: 128 },
      beforeSeq: { type: ['integer', 'null'], minimum: 0 },
      before: { type: ['string', 'null'], maxLength: 128 },
      limit: { type: ['integer', 'null'], minimum: 1, maximum: 200 },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const { chat, from } = who.reads(id(o, 'conversationId'));
    checkChatTarget(ctx.services, chat.id, params.chatRef);
    // phone-local 02.12.2026: a phone that reads its local store names its oldest line by id (its seqs are its own) – this PC's seq of it
    const before = optId(o, 'before');
    const at = before === undefined ? undefined : ctx.services.chats.message(before);
    if (before !== undefined && !at && wentOld(ctx.services.db, before)) return []; // its oldest line went as an old one: nothing older is left
    if (before !== undefined && at?.conversationId !== chat.id) notFound('Line');
    return ctx.services.chats.messages(chat.id, { beforeSeq: at ? at.seq : optNum(o, 'beforeSeq', { min: 0 }), limit: optNum(o, 'limit', { min: 1, max: 200 }) ?? 60 })
      .filter((message) => message.createdAt >= from).map(who.message);
  });
  addKeysSaved(table, 'messages.send', SEND_PARAMS, (params, ctx) => {
    const o = input(params);
    const conversationId = id(o, 'conversationId');
    const boundScreen = params.chatRef !== undefined && (ctx.scope.kind === 'device'
      || (ctx.scope.kind === 'owner' && ctx.scope.agentId === undefined && ctx.scope.plugin === undefined));
    if (boundScreen) {
      const receipt = screenReceipt(ctx, conversationId, params.chatRef, o.clientId); // also after queued key capture
      if (receipt) { actorOf(ctx).mayAct(conversationId); return receipt; }
    } else checkChatTarget(ctx.services, conversationId, params.chatRef);
    const own = asPlugin(ctx, (plugin) => sendAsPlugin(ctx, plugin, conversationId, o));
    if (own) return own;
    const chat = chatOrThrow(ctx.services, conversationId);
    if (ctx.scope.kind === 'owner' && ctx.scope.agentId) return sendAsAgent(ctx, ctx.scope.agentId, conversationId, o); // B-085: an agent's own wf
    actorOf(ctx).mayAct(conversationId);
    checkRoomSend(chat, params);
    const body = text(o, 'body', { max: MAX_BODY, allowEmpty: true, multiline: true });
    const attachments = attachmentsOf(ctx.services, o.attachments);
    const secrets = attachedSecrets(ctx.services, conversationId, o.secrets);
    if (!body.trim() && !attachments.length && !secrets.length) bad('body', 'text or an attachment');
    const level = levelOf(o);
    const ultra = optBool(o, 'ultra'); // B-057 (owner 30.10.2026): Ultra suggested for this one message – a hint, the agent decides
    const via = optOneOf(o, 'via', ['phone'] as const); // the phone's use bubble: the agent reads where the line came from
    const mentions = optMemberIds(o, 'mentions', 50);
    // A line said live belongs to this device's call in the chat (the one speech.call names, else the open one, else the one running there, else a new
    // one – calls/call-log.ts).
    const speech = o.speech as { live?: unknown; call?: unknown; stay?: unknown } | undefined;
    const device = speech?.live === true && isPersonScope(ctx.scope) ? { ...callDevice(ctx), ...stayIn(speech.stay) } : undefined;
    const log = device ? callLogOf(ctx.services) : undefined;
    // Audit 20.12.2026: a line an agent just typed into this window or the phone app (computer.* / phone.*) is that agent's, never the person's (chat/driven-input.ts).
    const driver = boundScreen ? undefined : screenAuthor(ctx, params.chatRef, o.clientId);
    const typist = driver ? ctx.services.org.get(driver) : undefined;
    if (typist && typist.archivedAt === undefined) {
      if (!ctx.services.chats.members(conversationId).some((m) => m.memberId === typist.id && m.leftAt === undefined)) throw new WorkforceError('forbidden', `${typist.name} is typing on this screen and is no member of this chat: the line is not sent in the person's name.`, { details: { agentId: typist.id } });
      const typed = ctx.services.chats.send({ conversationId, chatRef: params.chatRef, body, attachments, authorId: typist.id, authorKind: 'agent', clientId: optText(o, 'clientId', { max: 100 }), meta: { typedBy: typist.id } });
      rememberConversation(ctx, conversationId);
      return typed;
    }
    const callId = device && log ? log.start(conversationId, device, ctx.signal, typeof speech?.call === 'string' ? speech.call : undefined) : undefined;
    const message = ctx.services.chats.send({
      conversationId, chatRef: params.chatRef, body, attachments, mentions, ...level,
      replyTo: optId(o, 'replyTo'),
      clientId: optText(o, 'clientId', { max: 100 }), authorId: HUMAN_ID, authorKind: 'human', readOn: readerDevice(ctx), // migration 150: where he read
      speech: o.speech as SendMessageInput['speech'], // SM8: validated and capped by the chat service (chat/speech-meta.ts)
      marks: o.marks as SendMessageInput['marks'], // B-082: checked against the body there too (cleanMarks)
      meta: { ...(via ? { via } : {}), ...(secrets.length ? { secrets } : {}), ...(ultra ? { ultra: true as const } : {}), ...(callId && device ? { call: { id: callId, participant: `device:${device.key}`, name: device.name } } : {}) },
    });
    saidHere(ctx.services, ctx.scope, message);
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
    const plugin = pluginIn(ctx.scope);
    if (plugin !== undefined) return ctx.services.chats.edit(messageId, body, ownLine(ctx, plugin, messageId).authorId);
    mayChange(ctx, who, messageId);
    return who.message(ctx.services.chats.edit(messageId, body, who.id));
  }, { person: 'member' });
  table.add('messages.delete', { agent: 'open', person: 'member', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    const messageId = id(input(params));
    const plugin = pluginIn(ctx.scope);
    if (plugin === undefined) mayChange(ctx, who, messageId);
    ctx.services.chats.removeMessage(messageId, plugin === undefined ? who.id : ownLine(ctx, plugin, messageId).authorId);
    return { ok: true };
  });
  table.add('messages.stop', { agent: 'open', person: 'member', params: {
    type: 'object',
    properties: { conversationId: { type: ['string', 'null'], maxLength: 128 }, agentId: { type: ['string', 'null'], maxLength: 128 } },
  } }, async (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const conversationId = who.reads(id(o, 'conversationId')).chat.id;
    who.mayAct(conversationId);
    const agentId = optId(o, 'agentId');
    // 3.1.65: the owner's Stop reaches everyone under the chat's agents, on every PC; a colleague's only what runs in this chat
    if (!agentId && who.kind === 'owner') return { ok: true, offline: await stopTeams(ctx.services, conversationId, who.id) };
    await stopInChat(ctx.services, conversationId, agentId, who.id);
    return { ok: true };
  });
  table.add('messages.retry', { agent: 'open', params: { type: 'object', properties: { messageId: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const messageId = id(input(params), 'messageId');
    const { chats, org, wakes } = ctx.services;
    const message = chats.message(messageId) ?? notFound('Message', { messageId });
    actorOf(ctx).mayAct(message.conversationId);
    const by = ctx.services.settings.get().profile.name.trim() || 'The person';
    if (takeUpHeld(ctx.services, message, by)) return { ok: true }; // 3.1.37: the line about a turn that no longer starts by itself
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
    goOn(ctx.services, [agent.id]);
    wakes.wake({
      agentId: agent.id, reason: 'manual', conversationId: message.conversationId, taskId,
      note: `${by} asked me to try again: my answer ${why}.`, coalesceKey: `retry:${messageId}`,
    });
    return { ok: true };
  });
}
