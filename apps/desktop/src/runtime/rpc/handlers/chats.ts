// RPC handlers: chats (list/get/create/update/members/archive/unarchive/delete/read/search/thread). Messages live in
// messages.ts, block answers/state/events in blocks.ts and the external agents' connect in bridges/external-rpc.ts – all
// registered from here.
// Owns: param checks, scope rules and the human side of these flows (B-083: settings.temperatures is the person's
// temperature suggestion per agent, 0..1). Phones with 'chat' may rename/pin/mute, change members and (un)archive; hiding a
// chat stays on the PC. Deleting a chat stays owner-only. A chat has no mode of its own (13.11.2026: the mode belongs to
// the agent) – settings.mode is not written. B-078: settings.parentId places a chat under another one (null: back on top;
// chat/children.ts checks it) and chats.thread finds or opens the thread on a message – or (Quests 20.11.2026) a task's
// own thread (tasks/thread.ts); chats.threadNews names the tasks whose thread has unread lines.
// One handler for every caller (point 22, rpc/actor.ts): a person of the organisation (F-52) lists, opens, reads and
// searches only chats they read (people/access.ts chatAccess – F13 a CEO every company chat), from their visible time on,
// ids in their view; starts chats and changes members by their own rules (people/rpc-chats.ts); opens a task's thread only;
// a connector opens its own chat only (chats.get, projected – rpc/scopes.ts externalChat).
// Never: business logic – it delegates to the chat service.

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { HINT_ID } from '../../../shared/model/model-guide.ts';
import { chatTitleFor } from '../../chat/titles.ts';
import { openThread, setParent } from '../../chat/children.ts';
import { threadNews, threadOf } from '../../tasks/thread.ts';
import { bad, id, ids, input, num, obj, onlyKeys, optBool, optId, optIds, optMemberIds, optNum, optOneOf, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { actorOf } from '../actor.ts';
import { personChats, personMembers, personNewChat } from '../../people/rpc-chats.ts';
import { register as registerBlocks } from './blocks.ts';
import { registerMessages } from './messages.ts';
import { rememberConversation } from './system.ts';
import { registerExternalAgents } from '../../bridges/external-rpc.ts'; // C8

export { attachmentsOf } from './messages.ts'; // people/rpc-tasks.ts (the tasks rebuild's) still imports it from here

const MAX_BODY = 100_000;
/** Chat settings a client may send. Never 'system': only the runtime marks app-owned chats (C1). */
const SETTINGS_KEYS = ['notifications', 'sound', 'models', 'efforts', 'mode', 'image', 'hiddenFromList', 'modelHints', 'temperatures', 'history', 'parentId'] as const; // modelHints: SG soft model suggestion; temperatures (B-083): the person's temperature suggestion per agent; history (F-52): what people who join later see

/** Chat settings a phone/browser may change: all but hiding a chat from the list (the owner's window changes all). */
function checkDeviceSettings(ctx: HandlerContext, settings: Partial<ConversationSettings> | undefined): void {
  if (ctx.scope.kind !== 'device' || !settings) return;
  if ('hiddenFromList' in settings) {
    throw new WorkforceError('forbidden', 'Hiding a chat is only possible on the PC.', { details: { param: 'settings.hiddenFromList' } });
  }
}

function settingsOf(value: unknown): Partial<ConversationSettings> | undefined {
  if (value === undefined || value === null) return undefined;
  const o = input(value);
  onlyKeys(o, SETTINGS_KEYS, 'settings');
  const out: Record<string, unknown> = {};
  // null clears a key (JSON has no undefined).
  for (const key of SETTINGS_KEYS) if (key in o) out[key] = o[key] === null ? undefined : o[key];
  if (out.notifications !== undefined) optOneOf(out, 'notifications', ['default', 'all', 'mentions', 'off']);
  if (out.sound !== undefined) optBool(out, 'sound');
  if (out.hiddenFromList !== undefined) optBool(out, 'hiddenFromList');
  delete out.mode; // the mode is the agent's own (agents.update), never a chat's
  if (out.image !== undefined) text(out, 'image', { max: 120 });
  if (out.history !== undefined) optOneOf(out, 'history', ['join', 'full']);
  if (out.parentId !== undefined) id(out, 'parentId');
  for (const key of ['models', 'efforts', 'modelHints'] as const) {
    if (out[key] === undefined) continue;
    const record = obj(out, key);
    for (const [agentId, choice] of Object.entries(record)) {
      if (typeof choice !== 'string' || choice.length > 200 || agentId.length > 128) bad(`settings.${key}`, 'agent id → model/effort text');
      if (key === 'modelHints' && !HINT_ID.test(choice)) bad('settings.modelHints', 'agent id → model id'); // SG: it reaches prompts
    }
  }
  if (out.temperatures !== undefined) { // B-083: agent id → 0..1 (the composer's suggestion; routing/policies.ts chatChoice)
    for (const [agentId, value] of Object.entries(obj(out, 'temperatures'))) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1 || agentId.length > 128) bad('settings.temperatures', 'agent id → a number 0..1');
    }
  }
  return out as Partial<ConversationSettings>;
}

/** People of the organisation call these too (rpc/actor.ts decides what each sees). */
const PEOPLE = { agent: 'open', person: 'member' } as const;

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- chats
  table.add('chats.list', { ...PEOPLE, params: { type: 'object', properties: { includeHidden: { type: ['boolean', 'null'] }, search: { type: ['string', 'null'], maxLength: 200 } } } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    if (who.person) return personChats(ctx.services, who.person).map(who.summary); // their chats with their counts, never an app-owned one
    return ctx.services.chats.list({ includeHidden: optBool(o, 'includeHidden'), search: optText(o, 'search', { max: 200, allowEmpty: true }) });
  });
  table.add('chats.get', { ...PEOPLE, external: true, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    return who.summary(ctx.services.chats.summary(who.reads(id(input(params))).chat.id));
  });
  table.add('chats.create', { ...PEOPLE, params: {
    type: 'object',
    description: 'people (F-52): person ids',
    properties: {
      title: { type: ['string', 'null'], maxLength: 120 },
      agentIds: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
      spaceId: { type: ['string', 'null'], maxLength: 128 },
      firstMessage: { type: ['string', 'null'] },
      people: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    const o = input(params);
    const { chats } = ctx.services;
    // F-52: a person with the right to start chats, with agents of their spaces and active people – the owner only when named.
    const members = who.person ? personNewChat(ctx, who.person, o) : { agentIds: ids(o, 'agentIds', 50), spaceId: optId(o, 'spaceId'), people: optIds(o, 'people', 50) }; // chat/create.ts checks each person
    const conversation = chats.create({ title: optText(o, 'title', { max: 120, allowEmpty: true }), ...members, createdBy: who.id });
    const first = optText(o, 'firstMessage', { max: MAX_BODY, allowEmpty: true, multiline: true });
    if (first?.trim()) chats.send({ conversationId: conversation.id, body: first, authorId: who.id, authorKind: 'human' });
    rememberConversation(ctx, conversation.id);
    const made = chats.get(conversation.id) ?? conversation;
    return who.person ? { ...made, createdBy: HUMAN_ID, settings: {} } : made; // theirs, in their view, none of the owner's settings
  });
  table.add('chats.update', { agent: 'open', params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      title: { type: ['string', 'null'], maxLength: 120 },
      pinned: { type: ['boolean', 'null'] },
      settings: { type: ['object', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const settings = settingsOf(o.settings);
    checkDeviceSettings(ctx, settings);
    const conversationId = id(o);
    if (settings && 'parentId' in settings) { // B-078: checked and written by chat/children.ts, never as a plain setting
      setParent(ctx.services, conversationId, settings.parentId ?? null, HUMAN_ID);
      delete settings.parentId;
    }
    return ctx.services.chats.update(conversationId, { title: optText(o, 'title', { max: 120 }), pinned: optBool(o, 'pinned'), settings }, HUMAN_ID);
  });
  table.add('chats.thread', { ...PEOPLE, params: {
    type: 'object',
    description: 'the thread on a message – found, or opened now with its chat\'s members (runtime/chat/children.ts); with `taskId` the task\'s own thread, whose id is the task\'s (runtime/tasks/thread.ts).',
    properties: { messageId: { type: ['string', 'null'], maxLength: 128 }, taskId: { type: ['string', 'null'], maxLength: 128 } },
    additionalProperties: false,
  } }, (params, ctx) => { // B-078: the thread on a message (found, or opened with its chat's members); a task's own thread
    const who = actorOf(ctx);
    const o = input(params);
    if (who.person) onlyKeys(o, ['taskId']); // a person opens a task's own thread (one they read – they join it), never a message's
    const taskId = who.person ? id(o, 'taskId') : optId(o, 'taskId');
    const thread = taskId ? threadOf(ctx.services, taskId, who.id) : openThread(ctx.services, id(o, 'messageId'), who.id);
    return who.summary(ctx.services.chats.summary(thread.id));
  });
  table.add('chats.threadNews', { ...PEOPLE, params: { type: 'object', description: 'The tasks whose thread holds lines the caller has not read – the dot on a task.' } }, (_params, ctx) => threadNews(ctx.services, actorOf(ctx).id));
  table.add('chats.members', { ...PEOPLE, params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      add: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
      remove: { type: ['array', 'null'], items: { type: 'string' }, maxItems: 50 },
      lead: { type: ['string', 'null'], maxLength: 128 },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    if (who.person) return personMembers(ctx, who, o).map(who.member); // who started it changes its members (people/rpc-chats.ts)
    const change = { add: optIds(o, 'add', 50), remove: optMemberIds(o, 'remove', 50), lead: optId(o, 'lead') };
    return ctx.services.chats.setMembers(id(o), change, HUMAN_ID);
  });
  table.add('chats.archive', { agent: 'open', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const conversationId = id(input(params));
    ctx.services.chats.archive(conversationId);
    return { ok: true };
  });
  const UNARCHIVE = 'the chat comes back into the list (archiving only hides it; its agents keep working).';
  table.add('chats.unarchive', { agent: 'open', params: { type: 'object', description: UNARCHIVE, properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => { // C2
    const conversationId = id(input(params));
    ctx.services.chats.unarchive(conversationId);
    return { ok: true };
  });
  table.add('chats.delete', { agent: 'open', secure: true, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const conversationId = id(input(params));
    ctx.services.chats.remove(conversationId);
    return { ok: true };
  });
  table.add('chats.markRead', { ...PEOPLE, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 }, seq: { type: ['integer', 'null'], minimum: 0 } } } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const { chat, member } = who.reads(id(o));
    if (!who.person || member) ctx.services.chats.markRead(chat.id, who.id, num(o, 'seq', { min: 0 })); // F13: a CEO reading a company chat they are not in keeps no cursor there
    rememberConversation(ctx, chat.id);
    return { ok: true };
  });
  table.add('chats.search', { ...PEOPLE, params: {
    type: 'object',
    properties: {
      text: { type: ['string', 'null'], maxLength: 200 },
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      limit: { type: ['integer', 'null'], minimum: 1, maximum: 100 },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const query = text(o, 'text', { max: 200 });
    const conversationId = optId(o, 'conversationId');
    if (conversationId && who.person) who.reads(conversationId);
    const limit = optNum(o, 'limit', { min: 1, max: 100 }) ?? 30;
    const chats = new Map<string, { title: string; from: number } | null>(); // K2: titled as the caller sees it; a person's hits from their visible time on
    const reads = (chatId: string) => {
      if (!chats.has(chatId)) { const access = who.access(chatId); chats.set(chatId, access ? { title: chatTitleFor(ctx.services, chatId, who.id), from: access.from } : null); }
      return chats.get(chatId);
    };
    return ctx.services.chats.search(query, { conversationId, limit: who.person ? limit * 4 : limit })
      .filter(({ message }) => { const chat = reads(message.conversationId); return !!chat && message.createdAt >= chat.from; })
      .slice(0, limit)
      .map(({ message, snippet }) => ({ message: who.message(message), conversationTitle: reads(message.conversationId)!.title, snippet }));
  });

  registerMessages(table); // messages.* (messages.ts)
  registerExternalAgents(table); // C8: chats.connectExternal ('manage', secure) and the external agents' variants
  registerBlocks(table);
}
