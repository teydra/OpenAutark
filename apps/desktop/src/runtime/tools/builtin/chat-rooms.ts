// Opening chats (B-050 K1/K3; CEO 19.12.2026: one tool for one act): chat.open took over chat.direct and chat.create.
// Every member counts the same – agent ids, "human" (the person) and people of the organisation (per_…, checked like
// chat/members-change.ts does: active, not revoked), named by id or by name (chat-joins.ts). A colleague is seated only
// with agents they may work with (chat-joins.ts scopeRefusal).
//  - One name (`with` a string): the agent's one default 1:1 with them (chat/direct.ts findOrCreateDirect: found, adopted
//    or made now, K1: no second chat of the pair). A title, `hidden`, `parent` or `room` asks for a new chat of just the two.
//  - A list: a chat (work group) of the agent and those named, even of two; the agent leads it. `hidden` keeps it out of
//    the person's list from its creation on. No one else, but a title: a work room of the agent alone, which others join
//    later. B-078: `parent` places the new chat under one of my chats (chat/children.ts).
//  With two CEOs "human" is the one whose own chat this turn is in, else this PC's (chat/own-pair.ts); a later CEO named by
//  their record gets the 1:1 their own PC opens, whose row says `human` too.
//  An old chat.create call with one member and nothing else still opens the pair's 1:1, as it did (fromCreate).
//  Both answer the chat id and the title the agent sees (shared/text/chat-names.ts displayTitle).
// Owns: this tool definition. Never: adds a member the org or the people register does not know, or finds the
// default 1:1 itself (direct.ts is the one place).

import type { ToolContext, ToolDef } from '../types.ts';
import { failure, json } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { isPersonId } from '../../../shared/model/people.ts';
import { findDirect, findOrCreateDirect } from '../../chat/direct.ts';
import { ownChats } from '../../chat/own-pair.ts';
import { setParent } from '../../chat/children.ts';
import { meetingTime } from './chat-meeting-time.ts';
import { ceoAlias, namedChoices, scopeRefusal } from './chat-joins.ts';
import { defineTool, internal, memberIds, readChat, viewTitle } from './util.ts';

const MEMBER = { type: 'string', minLength: 1, maxLength: 200 };

interface OpenArgs { with: string | string[]; title?: string; hidden?: boolean; parent?: string; room?: boolean; access?: 'restricted'; start?: string; end?: string }

/** The chat's id with the title the agent sees. */
function answer(ctx: ToolContext, chatId: string): ReturnType<typeof json> {
  return json({ ok: true, chatId, title: viewTitle(ctx, ctx.services.chats.get(chatId)!, ctx.services.chats.members(chatId)) });
}

/**
 * With two CEOs, which one `other` is: by their record, or as `human` the one whose own chat this turn is in; undefined: this PC's, or no CEO.
 * `said`, the agent's own word for them: a name stands for the same CEO in every chat.
 */
export function ceoMeant(ctx: ToolContext, other: string, said: string = HUMAN_ID): string | undefined {
  const own = other === HUMAN_ID || isPersonId(other) ? ownChats(ctx.services) : undefined;
  if (!own?.several) return undefined;
  if (other !== HUMAN_ID) return own.isCeo(other) ? other : undefined;
  if (!ceoAlias(said)) return HUMAN_ID;
  const room = readChat(ctx);
  return room === undefined ? undefined : own.inChat(room);
}

/** The agent's default 1:1 with `other`: an existing one as it is (nothing new is opened), else checked and made (findOrCreateDirect). */
function openDirect(ctx: ToolContext, other: string, said: string): ReturnType<typeof json> | ReturnType<typeof failure> {
  const whose = ceoMeant(ctx, other, said);
  const row = whose === undefined ? other : HUMAN_ID; // both CEOs' own rows say `human`
  const found = findDirect(ctx.services, ctx.agent.id, row, false, whose)
    ?? (row === other ? undefined : findDirect(ctx.services, ctx.agent.id, other)); // one that names them by their record, from before
  if (found) return answer(ctx, found); // already shared: nothing new is opened
  const why = scopeRefusal(ctx, [], [ctx.agent.id, other]);
  if (why) return failure(`Nothing was opened. ${why}`);
  return answer(ctx, findOrCreateDirect(ctx.services, ctx.agent.id, row, { createdBy: ctx.agent.id, whose }));
}

/** ChatService.create's member fields for the caller plus `ids` (already checked). */
function membersOf(ctx: ToolContext, ids: string[]) {
  return {
    agentIds: [ctx.agent.id, ...ids.filter((id) => id !== HUMAN_ID && !isPersonId(id))],
    humans: ids.includes(HUMAN_ID),
    people: ids.filter((id) => isPersonId(id)),
  };
}

/** A title that names the chat a test: "Test by Sara", "Test_by_Sara_layout", "Test: echo", "Testchat …". */
export const testTitle = (title: string | undefined): boolean => /^\s*test(?:[\s_:\-–]|chat|lauf|$)/iu.test(title ?? '');

/** Asks for more than the pair's default 1:1: a title, hidden, a parent or a voice room. */
const more = (args: { title?: unknown; hidden?: unknown; parent?: unknown; room?: unknown }): boolean =>
  (typeof args.title === 'string' && args.title.trim() !== '') || !!args.hidden || !!args.parent || !!args.room;

/** A new chat of the agent and `ids`, which the agent leads; `nothing` starts a refusal. */
function newChat(ctx: ToolContext, ids: string[], args: OpenArgs, nothing: string, said?: string): ReturnType<typeof json> | ReturnType<typeof failure> {
  const why = scopeRefusal(ctx, [], [ctx.agent.id, ...ids]);
  if (why) return failure(`${nothing} ${why}`);
  const restricted = args.access === 'restricted';
  // createConversation makes a restricted meeting's human row this PC's CEO, even in a group.
  // Never substitute that CEO for another one, meant by their name or by the chat this turn is in.
  if (restricted && ids.includes(HUMAN_ID)) {
    const meant = ceoMeant(ctx, HUMAN_ID, said);
    if (meant && meant !== ownChats(ctx.services)?.me) return failure(`${nothing} This meeting would invite a different CEO than the one meant. Ask for it from that CEO's own PC.`);
  }
  const time = args.start === undefined ? undefined : meetingTime(ctx, args.start, args.end);
  if (time && 'refused' in time) return failure(`${nothing} ${time.refused}`);
  const hidden = args.hidden || testTitle(args.title); // an agent's test chat stays out of the person's list
  const ownOf = !restricted && ids.length === 1 && ids[0] === HUMAN_ID && !args.room ? ceoMeant(ctx, HUMAN_ID, said) : undefined;
  const settings = {
    ...(hidden ? { hiddenFromList: true } : {}),
    ...(args.room ? { room: true as const } : {}),
    ...(restricted ? { meeting: 'restricted' as const } : {}),
    ...(time ? { when: time.when } : {}),
    ...(ownOf ? { ownOf } : {}),
  };
  const conversation = ctx.services.chats.create({ title: args.title?.trim() || undefined, ...membersOf(ctx, ids), createdBy: ctx.agent.id, lead: ctx.agent.id, settings });
  if (args.parent) {
    try { setParent(ctx.services, conversation.id, args.parent, ctx.agent.id); } catch (error) {
      return json({ ok: true, chatId: conversation.id, note: `The chat is open on top: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return answer(ctx, conversation.id);
}

/** A chat.create call as chat.open reads it: `members` is `with`, none is `[]`. One member and nothing more was the
 *  pair's default 1:1 there (K1), so it stays one name. */
function fromCreate(args: Record<string, unknown>): Record<string, unknown> {
  if (Object.hasOwn(args, 'with')) return args;
  const { members, ...rest } = args;
  if (members === undefined) return { ...rest, with: [] };
  const named = Array.isArray(members) && members.every((id) => typeof id === 'string') ? memberIds({ members }) : [];
  return { ...rest, with: named.length === 1 && !more(rest) ? named[0] : members };
}

const openChat = defineTool<OpenArgs>({
  name: 'chat.open',
  replaces: { 'chat.direct': true, 'chat.create': fromCreate },
  oldFields: { topic: 'title', members: 'with' },
  description: 'Opens a chat with one or several others and returns its id. With one name it is my 1:1 with them, the same one each time unless a title asks for a new chat of us two. With a list it is a group that I lead: "human" brings the person in, and without them it is a room of us agents that the person can look into. For a meeting limited to me and the people or agents I name, give a title and set access to "restricted". A line reaches it by that id.',
  inputSchema: {
    type: 'object',
    properties: {
      with: {
        anyOf: [MEMBER, { type: 'array', items: MEMBER, maxItems: 30 }],
        description: 'An agent id, "human", a person\'s per_… id or a name. A list of up to 30 makes a group, even of two.',
      },
      title: { type: 'string', maxLength: 120, description: "A group's name, or the subject of a new 1:1." },
      parent: { type: 'string', minLength: 1, maxLength: 64, description: 'A chat of mine it sits under.' },
      hidden: { type: 'boolean', description: "true: not in the person's chat list." },
      room: { type: 'boolean', description: 'true: a voice room anyone in the company can enter, shown under Calls.' },
      access: { type: 'string', enum: ['restricted'], description: 'Only the members named in "with" and I are invited. Needs a title; no room, hidden or parent.' },
      start: { type: 'string', maxLength: 60, description: 'For a room or invite-only meeting: an ISO time or e.g. "tomorrow 15:00".' },
      end: { type: 'string', maxLength: 60, description: 'With start: when it ends. Defaults to one hour after the start.' },
    },
    required: ['with'],
    additionalProperties: false,
  },
  category: 'think',
  needs: {},
  describe: (args) => args.access ? internal(`Invite-only meeting: ${args.title ?? ''}`) : Array.isArray(args.with)
    ? internal(`Create chat ${args.title ?? ''}`.trim())
    : internal(`1:1 chat with ${args.with}${args.title?.trim() ? ` about "${args.title.trim()}"` : ''}`),
  async run(args, ctx) {
    if (args.access !== undefined) {
      if (args.access !== 'restricted' || args.room || args.hidden || args.parent) return failure('Use access "restricted" without room, hidden or parent for an invite-only meeting.');
      if (!args.title?.trim()) return failure('An invite-only meeting needs a title.');
    }
    if (args.start !== undefined || args.end !== undefined) {
      if (!args.room && !args.access) return failure('Only a meeting has a time. Choose access "restricted" or room: true.');
      if (!args.start?.trim() || (args.end !== undefined && !args.end.trim())) return failure('Give a start and a later end, or omit end for a one-hour meeting.');
    }
    const list = Array.isArray(args.with);
    const named = namedChoices(ctx, list ? memberIds({ members: args.with as string[] }) : [args.with as string], args.access === 'restricted');
    if (typeof named === 'string') return failure(named);
    if (!list) {
      const other = named[0]?.id;
      if (!other || other === ctx.agent.id) return failure('Choose someone else: a 1:1 is with another member.');
      return more(args) ? newChat(ctx, [other], args, 'Nothing was opened.', named[0].said) : openDirect(ctx, other, named[0].said);
    }
    const explicit = named.find(({ id, said }) => id === HUMAN_ID && !ceoAlias(said));
    const members = new Set(named.map(({ id }) => id));
    members.delete(ctx.agent.id);
    if (named.length > 1 && named.some(({ id, said }) => id === HUMAN_ID && ceoAlias(said))) {
      const own = ownChats(ctx.services);
      if (own?.several) {
        const room = readChat(ctx);
        const alias = (room && own.inChat(room)) || own.me;
        if (alias !== HUMAN_ID && explicit) {
          return failure('Nothing was created: the alias and the name mean different CEOs. Name each CEO by their full name.');
        }
        // If this CEO is already named by their own record, a second seat would look like another CEO.
        if (alias !== HUMAN_ID && members.has(alias)) members.delete(HUMAN_ID);
      }
    }
    const ids = [...members];
    // A work room of the agent alone (others join later, chat.update add) needs a title – as before B-050.
    if (!ids.length && !args.title?.trim()) return failure('Nothing was created: name at least one other in with, or a title for a room of my own.');
    return newChat(ctx, ids, args, 'Nothing was created.', explicit?.said);
  },
});

export const chatRoomTools: ToolDef[] = [openChat];
