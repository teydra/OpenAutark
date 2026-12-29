// RPC handlers: chats (list/get/create/update/members/archive/unarchive/delete/read/search/thread). Messages live in
// messages.ts, block answers/state/events in blocks.ts – all
// registered from here.
// Owns: param checks, scope rules and the human side of these flows (B-083: settings.temperatures is the person's
// temperature suggestion per agent, 0..1). Phones with 'chat' may rename/pin/mute, change members and (un)archive; hiding a
// chat stays on the PC. Deleting a chat stays owner-only. A chat has no mode of its own (13.11.2026: the mode belongs to
// the agent) – settings.mode is not written. B-078: settings.parentId places a chat under another one (null: back on top;
// chat/children.ts checks it). Quests 20.11.2026: chats.thread finds or makes a task's room (tasks/thread.ts – rebuild
// tasks P6: no message threads); chats.threadNews names the tasks whose room has unread lines.
// Old messages go by themselves (chat/old-lines.ts): chats.oldLines says what a time would take, chats.oldRemoved what went.
// One handler for every caller (point 22, rpc/actor.ts): a person of the organisation (F-52) lists, opens, reads and
// searches only chats they read (people/access.ts chatAccess – F13 a CEO every company chat), from their visible time on,
// ids in their view; starts chats and changes members by their own rules (people/rpc-chats.ts); opens a task's room only
// when they read the task. A meeting's own link (settings.outsideLink) can be given when it is made.
// A meeting's time (when) is set here; meetings.upcoming lists the ones ahead that the caller reads.
// People choose live room entry and topic matching, independently of who sees the chat.
// Never: business logic – it delegates to the chat service.

import '../../../shared/api/methods-chat-work.ts'; // chats.look (module augmentation)
import { checkChatTarget } from '../chat-target.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { KEEP_TIMES, type ConversationSettings, type ConversationSummary, type KeepTime } from '../../../shared/model/chat.ts';
import { OUTSIDE_LINK_HELP, OUTSIDE_LINK_MAX, outsideLinkOf } from '../../../shared/model/meeting-addresses.ts';
import { seatLink } from '../../../shared/model/outside-meeting.ts';
import { isHumanActor } from '../../../shared/model/people.ts';
import { isMeeting, isRestricted, whenOf, type MeetingWhen } from '../../../shared/model/meeting.ts';
import { canMatchRoom } from '../../../shared/model/room-topics.ts';
import { timedMeetings } from '../../calendar/meetings.ts';
import { INVITED_ADD } from '../../chat/members-change.ts';
import { chatTitleFor, memberName } from '../../chat/titles.ts';
import { looked } from '../../chat/ask-words.ts';
import { setParent } from '../../chat/children.ts';
import { oldLines, oldRemoved } from '../../chat/old-lines.ts';
import { SHARED_ROOMS, sharedRooms } from '../../chat/shared-rooms.ts';
import { membership, readsTask } from '../../people/access.ts';
import { saidHere } from '../../person/said.ts';
import { asideScope } from '../../security/person-click.ts';
import { isPersonScope } from '../../security/rpc-guard.ts';
import { chatNeed } from '../../security/rpc-needs.ts';
import { threadNews, threadOf } from '../../tasks/thread.ts';
import { sidebarChat } from '../../../shared/text/chat-sections.ts';
import { displayTitle } from '../../../shared/text/chat-names.ts';
import { bad, id, ids, input, isIdLike, num, oneOf, onlyKeys, optBool, optId, optIds, optMemberIds, optNum, optOneOf, optText, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';
import { actorOf, readerDevice, type Actor } from '../actor.ts';
import { personChats, personMembers, personNewChat } from '../../people/rpc-chats.ts';
import { register as registerBlocks } from './blocks.ts';
import { registerMessages } from './messages.ts';
import { rememberConversation } from './system.ts';
import { offerMoment } from '../../offers/offers.ts';

const MAX_BODY = 100_000;
/** Chat settings a client may send. Never 'system': only the runtime marks app-owned chats (C1). */
const SETTINGS_KEYS = ['notifications', 'sound', 'mode', 'image', 'hiddenFromList', 'parentId', 'everyone', 'guests', 'outsideLink', 'outsideAgents', 'keep'] as const; // No model, effort or temperature (15.12.2026: a chat carries no model choice). No 'history': nobody sets what a later joiner reads (people/history-seam.ts)

/** Chat settings a phone/browser may change: all but hiding a chat from the list (the owner's window changes all). */
function checkDeviceSettings(ctx: HandlerContext, settings: Partial<ConversationSettings> | undefined): void {
  if (ctx.scope.kind !== 'device' || !settings) return;
  if ('hiddenFromList' in settings) {
    throw new WorkforceError('forbidden', 'Hiding a chat is only possible on the PC.', { details: { param: 'settings.hiddenFromList' } });
  }
}

/** A meeting's outside link as it is stored – only one a seat can open (shared/model/outside-meeting.ts); an empty text clears it. */
function outsideLink(value: unknown, param = 'settings.outsideLink'): string | undefined {
  if (typeof value === 'string' && !value.trim()) return undefined;
  const link = typeof value === 'string' ? outsideLinkOf(value) : undefined;
  if (!link || !seatLink(link)) throw new WorkforceError('bad_request', OUTSIDE_LINK_HELP, { details: { param } });
  return link;
}

/** Only on a person's own screen. A member can choose at creation, not change settings later through chats.update. */
function roomOptions(ctx: HandlerContext, o: Record<string, unknown>, patch: ConversationSettings, conversationId?: string): void {
  if (!('roomEntry' in o || 'roomMatching' in o)) return;
  const creator = conversationId === undefined && ctx.scope.kind === 'person'; // personNewChat already checked startChats
  if (asideScope(ctx.scope) || (!creator && !isPersonScope(ctx.scope))) {
    throw new WorkforceError('forbidden', 'Only a person chooses meeting entry or topic matching.');
  }
  const chat = conversationId === undefined ? undefined : ctx.services.chats.get(conversationId);
  const next = { ...chat?.settings, ...patch }; // an outside link may change in this same update
  if (!isMeeting(next) || next.temporary || next.source || next.direct || chat?.archivedAt !== undefined) {
    bad('roomEntry' in o ? 'roomEntry' : 'roomMatching', 'an active meeting, not a temporary or app call');
  }
  if ('roomEntry' in o) patch.roomEntry = oneOf(o, 'roomEntry', ['open', 'ask'] as const);
  if ('roomMatching' in o) {
    if (!canMatchRoom(next)) bad('roomMatching', 'a company room without an outside link');
    if (typeof o.roomMatching !== 'boolean') bad('roomMatching', 'true or false');
    patch.roomMatching = o.roomMatching;
  }
}

function settingsOf(value: unknown): Partial<ConversationSettings> | undefined {
  if (value === undefined || value === null) return undefined;
  const o = input(value);
  onlyKeys(o, [...SETTINGS_KEYS, 'roomMatching', 'roomEntry'], 'settings'); // roomOptions reads the two choices: null cannot clear them
  const out: Record<string, unknown> = {};
  // null clears a key (JSON has no undefined).
  for (const key of SETTINGS_KEYS) if (key in o) out[key] = o[key] === null ? undefined : o[key];
  if (out.notifications !== undefined) optOneOf(out, 'notifications', ['default', 'all', 'mentions', 'off']);
  if (out.sound !== undefined) optBool(out, 'sound');
  if (out.hiddenFromList !== undefined) optBool(out, 'hiddenFromList');
  delete out.mode; // the mode is the agent's own (agents.update), never a chat's
  if (out.image !== undefined) text(out, 'image', { max: 120 });
  if (out.parentId !== undefined) id(out, 'parentId');
  if (out.everyone !== undefined) optBool(out, 'everyone');
  if (out.guests !== undefined) optOneOf(out, 'guests', ['ask', 'direct', 'off']);
  if (out.outsideLink !== undefined) out.outsideLink = outsideLink(out.outsideLink);
  if (out.outsideAgents !== undefined) out.outsideAgents = ids(out, 'outsideAgents', 50); // b2 G6: who may join the link
  if (out.keep !== undefined) optOneOf(out, 'keep', KEEP_TIMES);
  return out as Partial<ConversationSettings>;
}

/** A meeting's time as given: an end after its start and still ahead; null (and nothing) is no time. */
function meetingWhen(value: unknown, now: number): MeetingWhen | undefined {
  if (value === undefined || value === null) return undefined;
  const when = whenOf(value);
  if (!when) throw new WorkforceError('bad_request', 'A meeting time needs a start and a later end, at most 7 days long.', { details: { param: 'when' } });
  if (when.end <= now) throw new WorkforceError('bad_request', 'That time is already over.', { details: { param: 'when' } });
  return when;
}

/** People of the organisation call these too (rpc/actor.ts decides what each sees). */
const PEOPLE = { agent: 'open', person: 'member' } as const;

/** Only http/ws.ts binds an agent to a client scope, after checking its proof.
 * A launch token alone names nobody. Recheck the bound agent on each search. */
function searchCaller(ctx: HandlerContext): Actor | { kind: 'agent'; id: string } {
  const { scope } = ctx;
  if (scope?.kind === 'person' || scope?.kind === 'device') {
    if (isIdLike(scope.deviceId) && !('agentId' in scope)) return actorOf(ctx);
  } else if (scope?.kind === 'owner') {
    if (isPersonScope(scope) || scope.page || scope.plugin !== undefined) return actorOf(ctx); // a page's and a plugin's scope are the runtime's own (rpc/page-client.ts, plugins/host/process.ts); they find what the person's window finds
    const id = scope.agentId;
    if (!scope.person && !scope.main && !scope.desktop && isIdLike(id) && !isHumanActor(id) && !id.startsWith('ext:')) {
      const agent = ctx.services.org.get(id);
      if (agent?.id === id && agent.archivedAt === undefined) return { kind: 'agent', id };
    }
  }
  throw new WorkforceError('forbidden', 'Chat search requires a verified caller.');
}

/** A summary as this caller sees it, with the name the app shows them for that chat (`displayTitle`: the phone bubble reads
 *  it here and derives none of its own). Left out when nothing names it. */
function named(services: HandlerContext['services'], who: Actor, summary: ConversationSummary): ConversationSummary {
  const seen = who.summary(summary);
  const active = summary.members.filter((member) => member.leftAt === undefined);
  if (summary.task) return seen; // a shared room already carries its task title, subject to the caller's task access
  const title = displayTitle(summary, active, who.id, (memberId) => memberName(services, memberId));
  return title ? { ...seen, displayTitle: title } : seen;
}

export function register(table: HandlerTable): void {
  // ---------------------------------------------------------------- chats
  table.add('chats.list', { ...PEOPLE, params: { type: 'object', properties: { chatRef: { type: 'string', maxLength: 128 }, includeHidden: { type: ['boolean', 'null'] }, search: { type: ['string', 'null'], maxLength: 200 }, rooms: { type: ['boolean', 'null'] } } } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const search = optText(o, 'search', { max: 200, allowEmpty: true });
    // The phone's outbox also needs rooms outside the sidebar. A reference supplies no access of its own.
    if (o.chatRef !== undefined) {
      const paired = ctx.scope.kind === 'person' && ctx.scope.secure && ctx.scope.tokenId === undefined;
      if (ctx.scope.kind !== 'device' && !paired) return [];
      const row = ctx.services.db.get<{ id: string }>('SELECT id FROM conversations WHERE chat_ref = ?', [text(o, 'chatRef', { max: 128 })]);
      const access = row && who.access(row.id);
      if (!access || access.readOnly) return [];
      return who.listed([ctx.services.chats.summary(access.chat.id)]).map(chat => named(ctx.services, who, chat));
    }
    const chats = who.person ? personChats(ctx.services, who.person) // their chats with their counts, never an app-owned one
      : who.listed(ctx.services.chats.list({ includeHidden: optBool(o, 'includeHidden'), search }));
    const roomIds = optBool(o, 'rooms') ? sharedRooms(ctx.services.db, SHARED_ROOMS, {
      personId: who.person?.id, search, nameOf: (id) => memberName(ctx.services, id),
    }) : [];
    const readable = roomIds.map((id) => who.access(id)?.chat).filter((chat) => chat !== undefined);
    const rooms = readable.length ? who.listed(ctx.services.chats.summaries(readable)) : [];
    return [...chats, ...rooms].map((chat) => named(ctx.services, who, chat)).filter((chat) => !chat.task || chat.shared);
  });
  table.add('chats.get', { ...PEOPLE, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const who = actorOf(ctx);
    const access = who.reads(id(input(params)));
    const summary = named(ctx.services, who, ctx.services.chats.summary(access.chat.id));
    return access.readOnly ? { ...summary, readOnly: true } : summary;
  });
  table.add('chats.look', { ...PEOPLE, params: { type: 'object', description: 'Somebody has this chat before them while work runs for it: its jobs may get short progress lines (runtime/chat/glance.ts), its open questions (asks: their to-dos) a few words each.', properties: { id: { type: 'string', maxLength: 128 }, asks: { type: 'array', items: { type: 'string', maxLength: 128 }, maxItems: 20 } }, required: ['id'] } }, (params, ctx) => {
    const o = input(params), who = actorOf(ctx), { chat } = who.reads(id(o)), asks = optIds(o, 'asks', 20);
    if (asideScope(ctx.scope)) return { ok: true }; // an agent with the app on its own screen is nobody who looks
    return { ok: true, ...looked(ctx.services, chat.id, asks, who.id) };
  });
  table.add('chats.create', { ...PEOPLE, agent: chatNeed, params: {
    type: 'object',
    description: 'people (F-52): person ids',
    properties: {
      title: { type: ['string', 'null'], maxLength: 120 },
      room: { type: 'boolean', enum: [true] },
      roomMatching: { type: 'boolean' },
      roomEntry: { type: 'string', enum: ['open', 'ask'] },
      access: { type: 'string', enum: ['company', 'restricted'] },
      when: { type: ['object', 'null'] },
      outsideLink: { type: ['string', 'null'], maxLength: OUTSIDE_LINK_MAX },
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
    const access = optOneOf(o, 'access', ['company', 'restricted']);
    const restricted = access === 'restricted';
    if (restricted && optBool(o, 'room')) throw new WorkforceError('bad_request', 'A meeting is for the company or only for invited people, not both.', { details: { param: 'access' } });
    const room = access === 'company' || optBool(o, 'room');
    const meeting = room || restricted;
    const link = outsideLink(o.outsideLink ?? '', 'outsideLink');
    if (link && !meeting) throw new WorkforceError('bad_request', 'Only a meeting (room) has a link.', { details: { param: 'outsideLink' } });
    const when = meetingWhen(o.when, ctx.services.clock.now());
    if (when && !meeting) throw new WorkforceError('bad_request', 'Only a meeting (room) has a time.', { details: { param: 'when' } });
    // F-52: a person with the right to start chats, with agents of their spaces and active people – the owner only when named.
    const members = who.person ? personNewChat(ctx, who.person, o, meeting) : { agentIds: (meeting ? optIds(o, 'agentIds', 50) : ids(o, 'agentIds', 50)) ?? [], spaceId: optId(o, 'spaceId'), people: optIds(o, 'people', 50) }; // chat/create.ts checks each person
    const title = optText(o, 'title', { max: 120, allowEmpty: true });
    if (restricted && !title?.trim()) throw new WorkforceError('bad_request', 'An invite-only meeting needs a title.', { details: { param: 'title' } });
    const everyone = access === 'company'; // chat/everyone.ts: each person is in it and lists it, also who joins later
    const marks: Partial<ConversationSettings> = { ...(room ? { room: true } : {}), ...(everyone ? { everyone } : {}), ...(restricted ? { meeting: 'restricted' } : {}), ...(link ? { outsideLink: link } : {}), ...(when ? { when } : {}) };
    roomOptions(ctx, o, marks);
    const conversation = chats.create({ title, ...members, createdBy: who.id, ...(meeting ? { settings: marks } : {}) });
    const first = optText(o, 'firstMessage', { max: MAX_BODY, allowEmpty: true, multiline: true });
    if (first?.trim()) saidHere(ctx.services, ctx.scope, chats.send({ conversationId: conversation.id, body: first, authorId: who.id, authorKind: 'human', readOn: readerDevice(ctx) }));
    rememberConversation(ctx, conversation.id);
    if (!first?.trim() && isPersonScope(ctx.scope)) offerMoment(ctx.services); // a new, still empty chat: a quiet moment for one offer (3.1.176)
    const made = chats.get(conversation.id) ?? conversation;
    if (who.person && meeting && made.settings.roomEntry) marks.roomEntry = made.settings.roomEntry; // include the saved default too
    return who.person ? { ...made, createdBy: HUMAN_ID, settings: meeting ? marks : {} } : made; // theirs, in their view, none of the owner's settings
  });
  table.add('chats.update', { agent: chatNeed, params: {
    type: 'object',
    properties: {
      id: { type: ['string', 'null'], maxLength: 128 },
      chatRef: { type: 'string', maxLength: 128 },
      title: { type: ['string', 'null'], maxLength: 120 },
      pinned: { type: ['boolean', 'null'] },
      settings: { type: ['object', 'null'] },
      when: { type: ['object', 'null'] },
    },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const settings = settingsOf(o.settings);
    checkDeviceSettings(ctx, settings);
    const conversationId = id(o);
    checkChatTarget(ctx.services, conversationId, o.chatRef);
    actorOf(ctx).mayAct(conversationId);
    if (settings) roomOptions(ctx, input(o.settings), settings, conversationId);
    // An invite-only meeting: who else comes in is a person's decision, never an agent's (chat/members-change.ts holds the members).
    if (settings && ['guests', 'outsideLink', 'outsideAgents'].some((key) => key in settings) && !isPersonScope(ctx.scope) && isRestricted(ctx.services.chats.get(conversationId)?.settings ?? {})) {
      throw new WorkforceError('forbidden', 'Only a person changes who can come into an invite-only meeting.', { details: { conversationId } });
    }
    if (settings && 'parentId' in settings) { // B-078: checked and written by chat/children.ts, never as a plain setting
      setParent(ctx.services, conversationId, settings.parentId ?? null, HUMAN_ID);
      delete settings.parentId;
    }
    let changed = settings;
    if (o.when !== undefined) { // null takes the time away
      if (!isMeeting(ctx.services.chats.get(conversationId)?.settings ?? {})) throw new WorkforceError('bad_request', 'Only a meeting (room) has a time.', { details: { param: 'when' } });
      changed = { ...settings, when: meetingWhen(o.when, ctx.services.clock.now()) };
    }
    return ctx.services.chats.update(conversationId, { title: optText(o, 'title', { max: 120 }), pinned: optBool(o, 'pinned'), settings: changed }, HUMAN_ID);
  });
  // A person's own meeting, not general access to chats.update. Reading as a CEO is not membership.
  table.add('meetings.reschedule', { agent: 'person', person: 'member', params: {
    type: 'object',
    description: 'A member of the organisation sets, moves or clears the time of a meeting they started and still belong to.',
    properties: {
      id: { type: 'string', maxLength: 128 },
      chatRef: { type: 'string', maxLength: 128 },
      when: { type: ['object', 'null'], properties: { start: { type: 'number' }, end: { type: 'number' } }, required: ['start', 'end'], additionalProperties: false },
    },
    required: ['id', 'when'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const who = actorOf(ctx);
    if (!who.person) throw new WorkforceError('forbidden', 'Only organisation members use this method.');
    const o = input(params);
    const { chat, member } = who.reads(id(o));
    checkChatTarget(ctx.services, chat.id, o.chatRef);
    if (!member || chat.createdBy !== who.id) throw new WorkforceError('forbidden', 'Only the person who started the meeting can change its time here.');
    if (!isMeeting(chat.settings)) throw new WorkforceError('bad_request', 'Only a meeting has a time.');
    const when = meetingWhen(o.when, ctx.services.clock.now());
    ctx.services.chats.update(chat.id, { settings: { when } }, who.id);
    return { ok: true };
  });
  table.add('meetings.upcoming', { ...PEOPLE, params: {
    type: 'object',
    description: 'the meetings with a time that have not ended, soonest first: only those the caller reads. until: only ones that start before it (epoch ms).',
    properties: { limit: { type: ['number', 'null'] }, until: { type: ['number', 'null'] } },
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params ?? {});
    const who = actorOf(ctx);
    const limit = Math.min(Math.max(1, Math.floor(optNum(o, 'limit') ?? 50)), 200);
    const chats = who.person ? personChats(ctx.services, who.person) : who.listed(ctx.services.chats.list({ includeHidden: true }));
    const readable = new Set(chats.map((chat) => chat.id));
    const meetings = timedMeetings(ctx.services.db, ctx.services.clock.now(), optNum(o, 'until')).filter((meeting) => readable.has(meeting.id)).slice(0, limit);
    return { meetings: meetings.map(({ id: meetingId, title, start, end, access }) => ({ meetingId, title, start, end, access })) };
  });
  table.add('chats.oldLines', { agent: 'open', params: {
    type: 'object',
    description: 'what `settings.keep` with this time would take from the chat today; offer: a chat without a time that is worth asking about (runtime/chat/old-lines.ts).',
    properties: { id: { type: 'string', maxLength: 128 }, keep: { type: 'string', enum: [...KEEP_TIMES] } },
    required: ['id', 'keep'],
    additionalProperties: false,
  } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const { chat } = who.reads(id(o));
    who.mayAct(chat.id); // only whoever can set the time is asked
    return oldLines(ctx.services, chat, o.keep as KeepTime, ctx.services.clock.now());
  });
  table.add('chats.oldRemoved', { ...PEOPLE, params: { type: 'object', description: 'Per chat: messages from before this time went from this PC as old – a phone that was away lets its copies go too.' } }, (_params, ctx) => {
    const who = actorOf(ctx);
    return oldRemoved(ctx.services.db).filter((chat) => who.access(chat.conversationId));
  });
  table.add('chats.thread', { ...PEOPLE, params: {
    type: 'object',
    description: 'a task\'s room – found, or made with the task\'s people (runtime/tasks/thread.ts); its id is the task\'s (rebuild tasks P6: message threads are gone).',
    properties: { taskId: { type: 'string', maxLength: 128 }, taskCreatedAt: { type: 'integer', minimum: 0 } },
    required: ['taskId'],
    additionalProperties: false,
  } }, (params, ctx) => { // a task's room (one the caller reads – a person joins it), its id the task's
    const who = actorOf(ctx);
    const taskId = id(input(params), 'taskId');
    if (params.taskCreatedAt !== undefined && params.taskCreatedAt !== ctx.services.tasks.get(taskId)?.createdAt) {
      throw new WorkforceError('unavailable', 'Waiting for the task list to refresh.');
    }
    return who.summary(ctx.services.chats.summary(threadOf(ctx.services, taskId, who.id).id));
  });
  table.add('chats.threadNews', { ...PEOPLE, params: { type: 'object', description: 'The tasks whose room holds lines the caller has not read – the dot on a task.' } }, (_params, ctx) => threadNews(ctx.services, actorOf(ctx).id));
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
    who.mayAct(id(o));
    // This call writes as the person of this PC, so for an invite-only meeting an agent's or a plugin's scope must not add.
    if (change.add?.length && !isPersonScope(ctx.scope) && isRestricted(ctx.services.chats.get(id(o))?.settings ?? {})) throw new WorkforceError('forbidden', INVITED_ADD, { details: { conversationId: id(o) } });
    return ctx.services.chats.setMembers(id(o), change, HUMAN_ID);
  });
  table.add('chats.archive', { agent: 'open', params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const conversationId = id(input(params));
    actorOf(ctx).mayAct(conversationId);
    ctx.services.chats.archive(conversationId);
    return { ok: true };
  });
  const UNARCHIVE = 'the chat comes back into the list (archiving only hides it; its agents keep working).';
  table.add('chats.unarchive', { agent: 'open', params: { type: 'object', description: UNARCHIVE, properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => { // C2
    const conversationId = id(input(params));
    actorOf(ctx).mayAct(conversationId);
    ctx.services.chats.unarchive(conversationId);
    return { ok: true };
  });
  table.add('chats.delete', { agent: 'open', secure: true, params: { type: 'object', properties: { id: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const conversationId = id(input(params));
    actorOf(ctx).mayAct(conversationId);
    ctx.services.chats.remove(conversationId);
    return { ok: true };
  });
  table.add('chats.markRead', { ...PEOPLE, params: { type: 'object', properties: { chatRef: { type: 'string', maxLength: 128 }, id: { type: ['string', 'null'], maxLength: 128 }, seq: { type: ['integer', 'null'], minimum: 0 }, messageId: { type: ['string', 'null'], maxLength: 128 } } } }, (params, ctx) => {
    const o = input(params);
    const who = actorOf(ctx);
    const { chat, member, readOnly } = who.reads(id(o));
    checkChatTarget(ctx.services, chat.id, params.chatRef);
    if (asideScope(ctx.scope)) return { ok: true }; // 14.1.8: an agent has the app open on its own screen – the person read nothing. No error: the page would take its mark back and send it again
    // phone-local 02.12.2026: a phone that reads its local store names the newest line it read by id (its seqs are its own) – this PC's seq of it; a line not here (yet) moves nothing
    const line = optId(o, 'messageId');
    const read = line === undefined ? num(o, 'seq', { min: 0 }) : ctx.services.chats.message(line)?.conversationId === chat.id ? ctx.services.chats.message(line)!.seq : undefined;
    // Migration 150: with the device it was read on – this PC's window, the phone's or browser's own (context/read-receipts.ts "read 1.5").
    if (read !== undefined && !readOnly && (!who.person || member)) ctx.services.chats.markRead(chat.id, who.id, read, readerDevice(ctx)); // F13: a CEO reading a company chat they are not in keeps no cursor there
    rememberConversation(ctx, chat.id);
    return { ok: true };
  });
  table.add('chats.search', { ...PEOPLE, params: {
    type: 'object',
    properties: {
      text: { type: ['string', 'null'], maxLength: 200 },
      sidebar: { type: ['boolean', 'null'] },
      conversationId: { type: ['string', 'null'], maxLength: 128 },
      limit: { type: ['integer', 'null'], minimum: 1, maximum: 100 },
    },
  } }, (params, ctx) => {
    const o = input(params);
    const who = searchCaller(ctx);
    const query = text(o, 'text', { max: 200 });
    const conversationId = optId(o, 'conversationId');
    if (conversationId) {
      if (who.kind === 'person') who.reads(conversationId);
      if (who.kind === 'agent' && !membership(ctx.services.db, who.id, conversationId)) {
        throw new WorkforceError('not_found', 'Chat not found.');
      }
    }
    const limit = optNum(o, 'limit', { min: 1, max: 100 }) ?? 30;
    if (who.kind === 'agent') {
      // Both search modes apply active membership in SQL before selecting messages or limiting hits.
      const titles = new Map<string, string>();
      return ctx.services.chats.search(query, { conversationId, memberId: who.id, limit }).map(({ message, snippet }) => {
        const chatId = message.conversationId;
        if (!titles.has(chatId)) titles.set(chatId, chatTitleFor(ctx.services, chatId, who.id));
        return { message, conversationTitle: titles.get(chatId)!, snippet };
      });
    }
    const sidebar = !conversationId && optBool(o, 'sidebar');
    const chats = new Map<string, { title: string; from: number } | null>(); // K2: titled as the caller sees it; a person's hits from their visible time on
    const reads = (chatId: string) => {
      if (!chats.has(chatId)) {
        const access = who.access(chatId);
        const shown = access && (!access.readOnly || conversationId) && (!sidebar ||
          sidebarChat({ settings: access.chat.settings, members: ctx.services.chats.members(chatId) }, who.id));
        // A company chat may be readable even though its task is not. Its title is no search result then,
        // and the sidebar must not offer a jump through a task the reader cannot open.
        const task = shown && who.person ? ctx.services.tasks?.get(chatId) : undefined;
        const hiddenTask = task && who.person && !readsTask(ctx.services.db, who.id, task);
        if (!access || !shown || (sidebar && hiddenTask)) chats.set(chatId, null);
        else chats.set(chatId, { title: hiddenTask ? '' : task?.title ?? chatTitleFor(ctx.services, chatId, who.id), from: access.from });
      }
      return chats.get(chatId);
    };
    // More than asked for: some are in chats this caller does not have. Another CEO's own chats are full of the same words, so
    // where their hits left too few of the caller's own, it searches again without those chats.
    const without = new Set<string>();
    for (;;) {
      const found = ctx.services.chats.search(query, { conversationId, limit: limit * 4, ...(without.size ? { excludeConversations: [...without] } : {}) });
      const seen = found.filter(({ message }) => { const chat = reads(message.conversationId); return !!chat && message.createdAt >= chat.from; }).slice(0, limit);
      const left = without.size;
      if (seen.length < limit && !conversationId) for (const { message } of found) if (sidebar ? !reads(message.conversationId) : who.others(message.conversationId)) without.add(message.conversationId);
      if (without.size === left) return seen.map(({ message, snippet }) => ({ message: who.message(message), conversationTitle: reads(message.conversationId)!.title, snippet }));
    }
  });

  registerMessages(table); // messages.* (messages.ts)
  registerBlocks(table);
}
