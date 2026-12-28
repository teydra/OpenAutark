// Two CEOs in one company: a row says `human` for whichever of them it means, so a chat of `human` and one agent does not
// say whose it is. This names the CEO it belongs to: settings.ownOf, written when the chat is made (direct.ts, create.ts),
// else what the chat's id shows – the device it was made on, and whose that device was then –, unless somebody left it: then
// it was a group, which both CEOs may have used. What cannot be told stays unknown, and an unknown chat is treated as before:
// every CEO has it. With one CEO nothing here changes anything.
// A restricted meeting (shared/model/meeting.ts) is stricter: it is shut to every CEO who is not invited, also the only one.
// Owns: whose own chat, group seat or writing device this is. Never: writes, guesses, or assigns an owner to groups, people's chats, a voice room, a task's room.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Conversation, ConversationSettings, Member } from '../../shared/model/chat.ts';
import { inMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { parseStamp } from '../../shared/stamp.ts';
import type { UserEntry } from '../numbers/types.ts';
import type { RuntimeServices } from '../contracts.ts';
import { json } from '../db/database.ts';
import { deviceKey, giftOf, givenAt } from '../devices/sync/kinds/assigned.ts';
import { memberDirect } from '../devices/sync/member-direct.ts';
import '../contracts/numbers.ts';

export type OwnDeps = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'numbers'>>;
type Chat = Pick<Conversation, 'id' | 'createdBy' | 'createdAt' | 'settings'>;
type InChat = Pick<Member, 'memberId' | 'kind'> & Partial<Pick<Member, 'leftAt'>>;

export interface OwnChats {
  /** The CEO of this PC, by their record: `human` is the first CEO, `per_…` a later one. */
  me: string;
  /** The company has, or had, another CEO. */
  several: boolean;
  /** The CEO records in this snapshot, including former ones for reading old lines. */
  ceos: readonly UserEntry[];
  /** Whose device this was when a person wrote, only when known. */
  ceoOn(device: number, at: number): string | undefined;
  /** Whose own chat with one agent this is, by their record; undefined: nobody's own, or not known. In a restricted meeting: whom `human` means. */
  of(chat: Chat, members: readonly InChat[]): string | undefined;
  /** The same for a stored chat, by its id. */
  inChat(id: string): string | undefined;
  /** The stored chat `id` is another CEO's own. */
  theirs(id: string): boolean;
  /** The ids of all of those, for a list that leaves them out before it counts. */
  allTheirs(): string[];
  /** This record is a CEO of the company now. */
  isCeo(ref: string): boolean;
  /** It is known to be another CEO's own, or a restricted meeting this PC's CEO is not in. */
  others(chat: Chat, members: readonly InChat[]): boolean;
  /** The same for the CEO `ref`, whose phone asks this PC (devices/sync/phone-chats.ts). */
  hiddenFrom(ref: string, chat: Chat, members: readonly InChat[]): boolean;
}

/** Whose a device is. `given`: a CEO gave it to them – from `since` on (undefined: not known when); who had it before is not kept. */
interface Maker { ref: string; ceo: boolean; given: boolean; since?: number }

/** The rule for this PC's CEO; undefined on a member's PC and before the numbers are given – there nothing is told apart. */
export function ownChats(s: OwnDeps): OwnChats | undefined {
  const numbers = s.numbers;
  const self = numbers?.self();
  if (!numbers || !self) return undefined;
  const people = numbers.users().filter((user) => user.kind === 'human');
  const mine = people.find((user) => user.n === self.user);
  if (mine?.role !== 'ceo' || mine.status !== 'active') return undefined;
  const me = mine.ref;
  const ceos = people.filter((user) => user.role === 'ceo');
  const several = ceos.some((user) => user.ref !== me);
  const later = ceos.filter((user) => user.ref !== HUMAN_ID).map((user) => user.addedAt ?? 0);
  /** From here on "the CEO" an agent wrote to could be a later one. */
  const second = later.length ? Math.min(...later) : Infinity;

  const makers = new Map<number, Maker | undefined>();
  const makerOf = (n: number): Maker | undefined => {
    if (makers.has(n)) return makers.get(n);
    const device = numbers.device(n);
    const user = device && people.find((entry) => entry.n === device.user);
    const given = device !== undefined && giftOf(s.db, deviceKey(device)).from !== undefined;
    const since = given ? givenAt(s.db, deviceKey(device)) : undefined;
    const maker = user && { ref: user.ref, ceo: user.role === 'ceo', given, ...(since === undefined ? {} : { since }) };
    makers.set(n, maker);
    return maker;
  };
  let moved: boolean | undefined;
  /** Whether any device of the company ever went to another person: then an id without a device says nothing. */
  const anyMoved = (): boolean =>
    (moved ??= numbers.devices({ withRemoved: true }).some((device) => giftOf(s.db, deviceKey(device)).from !== undefined));

  const ceoOn = (device: number, at: number): string | undefined => {
    const maker = makerOf(device);
    if (!maker?.ceo || (maker.given && (maker.since === undefined || at < maker.since))) return undefined;
    return maker.ref;
  };

  const byId = (chat: Chat): string | undefined => {
    const stamp = parseStamp(chat.id);
    if (!stamp?.device) return anyMoved() ? undefined : HUMAN_ID; // older than the numbers: then only the first CEO had a PC here
    const ref = ceoOn(stamp.device, chat.createdAt);
    if (ref !== HUMAN_ID) return chat.createdBy === HUMAN_ID ? ref : undefined;
    // An agent on the first CEO's PC may have opened it to report to the other one.
    return chat.createdBy === HUMAN_ID || chat.settings.direct || chat.createdAt < second ? HUMAN_ID : undefined;
  };

  const isTaskRoom = (id: string): boolean => s.db.get('SELECT 1 AS found FROM tasks WHERE id = ?', [id]) !== undefined;
  const wasGroup = (id: string): boolean =>
    s.db.get('SELECT 1 AS found FROM members WHERE conversation_id = ? AND left_at IS NOT NULL AND kind <> \'external\' LIMIT 1', [id]) !== undefined;

  const whose: OwnChats['of'] = (chat, members) => {
    if (chat.settings.system || chat.settings.room) return undefined; // a voice room is open to the whole company
    const active = members.filter((member) => member.leftAt === undefined && member.kind !== 'external');
    if (isRestricted(chat.settings)) return active.some((member) => member.memberId === HUMAN_ID) ? chat.settings.ownOf ?? HUMAN_ID : undefined; // however many are in it
    const person = active.find((member) => member.kind === 'human');
    if (!person || active.length > 2 || active.some((member) => member !== person && member.kind === 'human')) return undefined;
    if (person.memberId !== HUMAN_ID) return people.find((user) => user.ref === person.memberId)?.role === 'ceo' ? person.memberId : undefined;
    if (chat.settings.ownOf !== undefined || !several) return chat.settings.ownOf;
    // Before promotion this member's PC called them human, even when the agent opened it elsewhere.
    if (me !== HUMAN_ID && chat.settings.direct && memberDirect(s.db, chat.id, numbers.device(self.device))) return me;
    const maker = byId(chat);
    return maker !== undefined && wasGroup(chat.id) ? undefined : maker;
  };
  const hiddenFrom: OwnChats['hiddenFrom'] = (ref, chat, members) => {
    if (isRestricted(chat.settings)) return !inMeeting(ref, chat.settings, members);
    const owner = whose(chat, members);
    return owner !== undefined && owner !== ref && !isTaskRoom(chat.id); // a task's room is the company's
  };
  const others: OwnChats['others'] = (chat, members) => hiddenFrom(me, chat, members);
  const of: OwnChats['of'] = (chat, members) => {
    const owner = whose(chat, members);
    return owner === me || others(chat, members) ? owner : undefined;
  };
  const stored = (id: string): { chat: Chat; members: InChat[] } | undefined => {
    const row = s.db.get<{ createdBy: string; createdAt: number; settings: string }>(
      'SELECT created_by AS createdBy, created_at AS createdAt, settings FROM conversations WHERE id = ?', [id]);
    return row && { chat: { ...row, id, settings: json<ConversationSettings>(row.settings, {}) },
      members: s.db.all<Pick<Member, 'memberId' | 'kind'>>('SELECT member_id AS memberId, kind FROM members WHERE conversation_id = ? AND left_at IS NULL', [id]) };
  };
  const inChat: OwnChats['inChat'] = (id) => {
    const held = stored(id);
    return held && of(held.chat, held.members);
  };
  const theirs: OwnChats['theirs'] = (id) => {
    const held = stored(id);
    return held !== undefined && others(held.chat, held.members);
  };
  // Only a chat of one person and at most one more can be somebody's own, and a restricted meeting; `theirs` decides.
  const allTheirs: OwnChats['allTheirs'] = () => s.db.all<{ id: string }>(
    `SELECT conversation_id AS id FROM members WHERE left_at IS NULL AND kind <> 'external'
      GROUP BY conversation_id HAVING COUNT(*) <= 2 AND SUM(kind = 'human') = 1
     UNION SELECT id FROM conversations WHERE json_extract(settings, '$.meeting') IS NOT NULL`).map((row) => row.id).filter(theirs);
  const isCeo: OwnChats['isCeo'] = (ref) => ceos.some((user) => user.ref === ref && user.status === 'active');
  return { me, several, ceos, ceoOn, of, inChat, theirs, allTheirs, isCeo, others, hiddenFrom };
}

/** In a group the human seat can name the first CEO only if all other active CEOs have separate
 * seats. A topic that grew into a group may still mark that seat for a different CEO. */
export function firstCeoSeated(own: OwnChats, chat: Chat, members: readonly InChat[]): boolean {
  if (!own.isCeo(HUMAN_ID) || (chat.settings.ownOf && chat.settings.ownOf !== HUMAN_ID)) return false;
  return own.ceos.every((ceo) => ceo.status !== 'active' || members.some((member) =>
    member.kind === 'human' && member.leftAt === undefined && member.memberId === ceo.ref));
}

/**
 * Whether the person `ref` is invited to a restricted meeting; HUMAN_ID is the person of this PC (a later CEO is invited by
 * their own record, not by a `human` row that is the first CEO's). On a member's PC `human` is the member.
 */
export function invited(s: OwnDeps, settings: Chat['settings'], members: readonly InChat[], ref: string = HUMAN_ID): boolean {
  const me = ref === HUMAN_ID ? ownChats(s)?.me : ref;
  const rows = members.filter((member) => member.leftAt === undefined);
  return me === undefined ? rows.some((member) => member.memberId === HUMAN_ID) : inMeeting(me, settings, rows);
}

/** `chats` without the own ones of another CEO: what a list for the person at this PC shows. */
export function withoutOthers<T extends Chat & { members: readonly InChat[] }>(s: OwnDeps, chats: T[]): T[] {
  const own = chats.length ? ownChats(s) : undefined;
  return own ? chats.filter((chat) => !own.others(chat, chat.members)) : chats;
}
