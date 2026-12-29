// "## My chats" of the live part (owner 13.11.2026: "wo sie einfach die ganzen Chats sieht"): every chat the agent is in,
// one stable line each – `ch_… · <what it is and who is in it>` (KI-Texte 02.12.2026, owner: "was gibt's da für welche, in
// welchen ist es drin, mit welchen Leuten": "1:1 with Gerd (person)", "group "Title": Gerd (person), Lena – leads, me",
// "agents only "…"", "task thread "…""; archived ones marked), in a fixed order (newest chat first), so the section
// changes only on a join, a leave, a lead or a rename. A chat with lines I have not seen yet (after my cursor in it,
// never a line of mine, no status line) gets ` · N new · newest <author> <time>: "<preview>"`; the chat whose new lines
// come in this very input gets no mark, and one where a part of me stays says so instead (it reads them there). At most MAX_CHATS lines – chats with news always among them.
// Every line the agent receives carries the same chat id (context/render.ts lineLabel); a <chat to="…"> block names it.
// Owns: that section's lines and caps. Never: message text beyond the one preview line, or chats the agent is not in.
import type { RuntimeServices } from '../contracts.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { worthKeep } from '../chat/old-lines.ts';
import { chatTitleFor, memberName } from '../chat/titles.ts';
import { stayingParts, staysHere } from './stay-words.ts';
import { wordsOf } from '../../shared/text/plugin-label.ts';
import { dueText, profileZone } from './time.ts';
import { meetingLink } from '../../shared/model/outside-meeting.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';

const MAX_CHATS = 40;
const PREVIEW_CHARS = 100;
/** Unseen lines counted per chat (beyond: "N+ new"). */
const MAX_COUNTED = 50;

type Services = Pick<RuntimeServices, 'chats' | 'org' | 'settings'> & Partial<Pick<RuntimeServices, 'people' | 'clock' | 'splits' | 'db'>>;

/** " · 3 new · newest Jonas Thu 12 Nov 19:31: "…"" for lines after my cursor in `chat` ('' when none). */
function newsMark(services: Services, chat: ConversationSummary, agentId: string): string {
  if (isPrivatePhoneCall(chat.settings)) return ''; // its words go to its own turns only, never into another turn's input
  const cursor = chat.members.find((member) => member.memberId === agentId && !member.leftAt)?.readSeq ?? 0;
  const lines = services.chats.messages(chat.id, { afterSeq: cursor, limit: MAX_COUNTED })
    .filter((message) => message.authorId !== agentId && message.kind !== 'status' && message.state !== 'streaming');
  const newest = lines.at(-1);
  if (!newest) return '';
  const zone = profileZone(services);
  const now = services.clock?.now() ?? Date.now();
  const count = lines.length >= MAX_COUNTED ? `${MAX_COUNTED}+` : String(lines.length);
  const author = memberName(services, newest.authorId) ?? 'someone';
  return ` · ${count} new · newest ${author} ${dueText(newest.createdAt, zone, now)}: "${excerpt(wordsOf(newest.authorId, newest.body), PREVIEW_CHARS) || '(no text)'}"`;
}

/** Members named in a chat's line; beyond, "+N more". */
const MAX_MEMBERS = 6;

/** A member as its line names it: "Gerd (person)" for a person, the agent's name, "me". */
function who(services: Services, member: Pick<ConversationSummary['members'][number], 'memberId' | 'kind' | 'role'>, agentId: string): string {
  if (member.memberId === agentId) return 'me';
  const name = memberName(services, member.memberId);
  const shown = name ? `${name}${member.kind === 'human' ? ' (person)' : ''}` : member.kind === 'human' ? 'a person' : 'an agent';
  return `${shown}${member.role === 'lead' ? ' – leads' : ''}`;
}

/**
 * KI-Texte 02.12.2026 (owner: "was gibt's da für welche, in welchen ist es drin, mit welchen Leuten"): what the chat is and
 * who is in it – "1:1 with Gerd (person)", "group "Title": Gerd (person), Lena – leads, me", "agents only "Title": …",
 * "task thread "Title": …". A person is marked (person); the others are agents.
 */
function whatChat(services: Services, chat: ConversationSummary, agentId: string): string {
  const active = chat.members.filter((member) => !member.leftAt);
  const others = active.filter((member) => member.memberId !== agentId);
  const title = excerpt(chatTitleFor(services, chat.id, agentId) || 'Untitled chat', 80);
  if (!chat.task && others.length === 1) {
    const other = who(services, others[0], agentId).replace(/ – leads$/, '');
    return chat.titleNamed && !title.startsWith(memberName(services, others[0].memberId) ?? '\u0000') ? `1:1 with ${other} "${title}"` : `1:1 with ${other}`;
  }
  const kind = chat.task ? 'task thread' : active.some((member) => member.kind === 'human') ? 'group' : 'agents only';
  const names = [...others.slice(0, MAX_MEMBERS).map((member) => who(services, member, agentId)), 'me'];
  const more = others.length > MAX_MEMBERS ? `, +${others.length - MAX_MEMBERS} more` : '';
  return `${kind} "${title}": ${names.join(', ')}${more}`;
}

/** Where a meeting also takes place: its own link on Google Meet, Teams, Zoom … (settings.outsideLink). */
const outside = (chat: ConversationSummary, agentId: string): string => {
  if (!isMeeting(chat.settings) || !chat.settings.outsideLink) return '';
  if (meetingLink(chat.settings.outsideLink)?.service === 'zoom') return ' · has a Zoom link: a call here joins it once a person presses "Finish joining"; agents get no seat of their own there';
  if (chat.settings.outsideAgents && !chat.settings.outsideAgents.includes(agentId)) return ' · has an outside link that only other agents may join'; // b2 G6
  return ` · this meeting's outside link (call.outside joins it): ${chat.settings.outsideLink}`;
};

const invitedOnly = (chat: ConversationSummary): string => (isRestricted(chat.settings) ? ' · invite-only meeting: what is said here stays with its members' : '');

/** The offer beside a big chat from before; without a number, so the section stays the same from day to day. */
const offer = (services: Services, chat: ConversationSummary): string =>
  worthKeep(services.chats, chat, services.clock?.now() ?? Date.now()) ? ' · many messages older than a month; they go by themselves once keep is set (chat.update)' : '';

/** The stable line of one chat for `agentId`. */
export function overviewLine(services: Services, chat: ConversationSummary, agentId: string): string {
  return `${chat.id} · ${whatChat(services, chat, agentId)}${invitedOnly(chat)}${outside(chat, agentId)}${chat.archivedAt !== undefined ? ' · archived' : ''}${offer(services, chat)}`;
}

/** The section, '' when the agent is in no chat. `current`: the chat whose new lines this input carries (no mark). */
export function chatOverview(services: Services, agentId: string, current?: string): string {
  const chats = services.chats.list({ forMember: agentId, includeHidden: true })
    .filter((chat) => chat.members.some((member) => member.memberId === agentId && !member.leftAt))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  if (!chats.length) return '';
  const held = new Map(stayingParts(services, agentId).map((part) => [part.stay.conversationId, ` · ${staysHere(part.split.title)}`]));
  const marks = new Map(chats.map((chat) => [chat.id, chat.id === current ? '' : held.get(chat.id) ?? newsMark(services, chat, agentId)]));
  const withNews = chats.filter((chat) => marks.get(chat.id));
  const room = Math.max(0, MAX_CHATS - withNews.length);
  const shown = new Set([...withNews.slice(0, MAX_CHATS), ...chats.filter((chat) => !marks.get(chat.id)).slice(0, room)].map((chat) => chat.id));
  const lines = chats.filter((chat) => shown.has(chat.id)).map((chat) => `${overviewLine(services, chat, agentId)}${marks.get(chat.id)}`);
  if (chats.length > shown.size) lines.push(`(+${chats.length - shown.size} more – chat.list)`);
  return ['## My chats', ...lines].join('\n');
}
