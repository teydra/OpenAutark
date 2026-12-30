// What an employee's PC and the CEO's PC say to each other beyond the person's scope (tables.ts `employee`): the member
// rules access.ts calls (`goesBack`, `takenFrom`, `heldStatus`, `theirMaker`, `asPerson`), and whose plugin a plugin's id
// names between any two people (`theirPlugins`).
// Ids: the CEO's PC speaks to that PC in the person's terms, like the person's phone (people/perspective.ts): there
// 'human' is the person and the CEO is 'owner'. What comes back is mapped to this PC's ids before anything is checked;
// a message's secret handles (meta.secrets) are dropped both ways, the device it was sent from (meta.device) on the way to
// the person's PC unless the line is their own.
// Back: only what the person did in what came from that PC – their own lines in those chats, their changes of tasks
// assigned to them (origin marks, kv 'sync.origin') – checked like a line from their phone; anything else is left out
// quietly. An agent moved to that PC runs there with its setup; its finished lines come back like the person's, and so do
// those of the person's plugins, under the plugin's name. Every
// company agent reaches that PC without its setup; a chat started there with company agents goes to the company once
// (startedWith). On a PC that is only the person's seat (seat.ts) their shared open to-dos go to the company as tasks
// assigned to them, and a status change runs the task service there (heldStatus, moveStatus). One they delete or make
// private goes from the company again (access.ts wentThere, ownerOf).
// The marks stay when the person becomes a CEO of that company; only fromEmployer then answers no (its agents work for them).
// Owns: the id mapping on this link, the way back and its checks. Never: writes synced rows or sends.

import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { authorFrom, isPluginAuthor, pluginOf, pluginOwner } from '../../../shared/model/external-contacts.ts';
import { OWNER_ALIAS } from '../../../shared/model/people.ts';
import { COMPANY_ROOM_ID } from '../../chat/company-room.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { json, type Db } from '../../db/database.ts';
import { memberHere } from '../../numbers/entries.ts';
import { deviceRow, selfNumbers, userByNumber } from '../../numbers/store.ts';
import { membership } from '../../people/access.ts';
import { realId, viewId } from '../../people/perspective.ts';
import { KvRepo } from '../../store/kv.ts';
import { ownRoom, roomCame } from './own-room.ts';
import { seatAt } from './seat.ts';
import type { Wire } from './tables.ts';

/** A row as it travels (a unit of kinds/rows.ts). */
interface Unit { t: string; id: string; row?: Wire; gone?: true }

const WITHDRAWN = '{"meeting":"restricted"}';

/** A former member's archived shell, also as passed on to another PC of theirs. */
export function withdrawnMeeting(row: Wire): boolean {
  return row.settings === WITHDRAWN && row.created_by === SYSTEM_ID && row.title === '' && typeof row.archived_at === 'number'
    && Array.isArray(row.members) && row.members.some((m: Wire) => m.member_id === HUMAN_ID && m.left_at === row.archived_at);
}

export const ORIGIN = 'sync.origin';
/** The person's own to-dos that went to their company once (task key → that PC). */
const OWN = 'sync.own';
/** Columns that hold a member id, per table. */
const IDS: Readonly<Record<string, readonly string[]>> = {
  conversations: ['created_by'],
  messages: ['author_id'],
  tasks: ['created_by', 'assigned_by'],
  agents: ['created_by', 'person_manager_id'], // 21.11.2026: on the person's PC their own personal manager is theirs ('human')
  calendar_events: ['created_by'],
};
/** Columns with JSON in which a member id stands, per table. */
const IDS_WITHIN: Readonly<Record<string, readonly string[]>> = { conversations: ['members', 'settings'], messages: ['mentions'], tasks: ['waiting_on', 'ledger'] };

/**
 * 21.11.2026: what an agent runs with – it stays on the company's PCs; the person's PC only names the agent (its SYSTEM.md is
 * a file, and none goes there; `instructions`: the copy a PC of mine on an older release still puts in the row, which this
 * PC passes on – apply.ts). Konrad 26.11.2026 (company move, point 2): an agent the company moved to that very PC
 * (its row names it) takes it along.
 */
const SETUP = ['instructions', 'model_policy', 'permissions', 'budget'];

/** A JSON column with `change` applied; the same text when nothing changed. */
function mapJson(value: unknown, change: (parsed: unknown) => unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    const parsed = JSON.parse(value) as unknown;
    const next = change(parsed);
    return JSON.stringify(next) === JSON.stringify(parsed) ? value : JSON.stringify(next);
  } catch { return value; }
}

/** The unit in the person's terms (`toPerson`, on the way to their PC `peer`) or back in this PC's terms. */
export function asPerson<T extends Unit>(item: T, personId: string, toPerson: boolean, peer?: string, systemMd?: (agentId: string) => string): T {
  if (!item.row) return item;
  const map = (id: unknown) => (typeof id !== 'string' ? id : toPerson ? viewId(personId, id) : realId(personId, id));
  const row: Wire = { ...item.row };
  for (const column of IDS[item.t] ?? []) if (column in row) row[column] = map(row[column]);
  if (item.t === 'conversations') {
    // A former invitee needs their leaving row, not any later title, time, guests or members.
    // Archive a bare meeting instead of deleting the chat: it can be offered again under the same id.
    if (toPerson && Array.isArray(row.members)) {
      const left = (row.members as Wire[]).find((m) => m.member_id === personId && typeof m.left_at === 'number');
      if (left && typeof row.settings === 'string' && json<{ meeting?: string }>(row.settings, {})?.meeting === 'restricted') {
        return { ...item, row: {
          id: item.id, title: '', title_named: 0, space_id: null, created_by: SYSTEM_ID, pinned: 0,
          settings: WITHDRAWN, created_at: left.joined_at, updated_at: left.left_at, archived_at: left.left_at,
          members: [{ member_id: HUMAN_ID, kind: 'human', role: 'member', joined_at: left.joined_at, left_at: left.left_at }],
          // The same reference: their window can remove it, and a draft stays for the next invitation.
          ...(typeof row.chat_ref === 'string' ? { chat_ref: row.chat_ref } : {}),
        } };
      }
    }
    // The owner's read cursor (B-078) is for my own devices only.
    if (Array.isArray(row.members)) row.members = (row.members as Wire[]).map(({ read_id: _read, ...member }) => ({ ...member, member_id: map(member.member_id) }));
    row.settings = mapJson(row.settings, (settings) => {
      const { directPair: pair, ownOf } = (settings ?? {}) as { directPair?: unknown; ownOf?: unknown };
      if (!Array.isArray(pair) && ownOf === undefined) return settings;
      return { ...(settings as object), ...(Array.isArray(pair) ? { directPair: pair.map(map) } : {}), ...(ownOf === undefined ? {} : { ownOf: map(ownOf) }) };
    });
  }
  if (item.t === 'agents' && toPerson) {
    if (!(peer && row.device_id === peer)) for (const column of SETUP) delete row[column];
    // Schlank: SYSTEM.md is a file that goes to no employee's PC – for the agent moved to that PC it rides in its row (apply.ts takeSetup writes it there).
    else if (systemMd) row.instructions = systemMd(item.id);
  }
  if (item.t === 'messages') {
    row.mentions = mapJson(row.mentions, (list) => (Array.isArray(list) ? list.map(map) : list));
    row.meta = mapJson(row.meta, (meta) => {
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return meta;
      const { secrets: _secrets, ...rest } = meta as Record<string, unknown>;
      if (toPerson && item.row!.author_id !== personId) delete rest.device; // the author as stored here, before the mapping
      return rest;
    });
  }
  if (item.t === 'tasks') {
    // A human task without an id is the owner's: on the person's PC the person's own, here the CEO's.
    if (row.assignee_kind === 'human') {
      const id = row.assignee_id ?? null;
      row.assignee_id = toPerson ? (id === personId ? null : id === null || id === HUMAN_ID ? OWNER_ALIAS : id)
        : id === null || id === HUMAN_ID ? personId : id === OWNER_ALIAS ? null : id;
    }
    row.waiting_on = mapJson(row.waiting_on, (waiting) => {
      const on = waiting as { id?: unknown } | null;
      return on && typeof on.id === 'string' ? { ...on, id: map(on.id) } : waiting;
    });
  }
  return { ...item, row };
}

/** On an employee's PC: a chat, task or (21.11.2026) agent that came from `peer` (marked when it arrives, unmarked when it goes). */
export function markOrigin(db: Db, item: Unit, peer: string, now: number): void {
  if (item.t !== 'conversations' && item.t !== 'tasks' && item.t !== 'agents' && item.t !== 'accounts') return; // 22.11.2026: a plan's too (plan-peers.ts)
  const kv = new KvRepo(db);
  const key = `${item.t}/${item.id}`;
  if (key === `conversations/${COMPANY_ROOM_ID}` && !item.gone) roomCame(db, now);
  if (item.gone) kv.delete(ORIGIN, key);
  else if (kv.get<string>(ORIGIN, key) !== peer) kv.set(ORIGIN, key, peer, now);
}

const cameFrom = (db: Db, key: string) => new KvRepo(db).get<string>(ORIGIN, key);

/** 22.11.2026: the PC of the company a plan here came from (on an employee's PC and their other PCs); undefined for a plan of this company's own. */
export function planFrom(db: Db, accountId: string, strict = false): string | undefined {
  try { return cameFrom(db, `accounts/${accountId}`); } catch (error) { if (strict) throw error; return undefined; }
}

/** kv, on an employee's PC: the version of a company plan's row, or of its removal, that this PC followed last. */
const FOLLOWED = 'sync.plan';
interface Version { l: number; at: number; by: string; gone?: boolean }

/**
 * The version of a plan a member heard as "not for you", not a company deletion. It may have been raised locally
 * above a change on the member's PC (apply.ts). Older apps saved only FOLLOWED, never use that for a different line.
 */
export function withdrawnAt(db: Db, line: Version & { id: string; h: string }): number | undefined {
  if (!line.gone) return undefined;
  if (line.h.startsWith('member:')) return Number(line.h.slice(7));
  if (line.h) return undefined;
  const last = new KvRepo(db).get<Version>(FOLLOWED, line.id);
  return last?.gone && last.at === line.at && last.by === line.by && last.l <= line.l ? last.l : undefined;
}

/**
 * On an employee's PC: whether what the company says of a plan of its own counts, though the row here has a newer version. That
 * version is from here (a state, a name), or says the plan was taken off this PC; it says nothing of whether the company still
 * shares it. So only the company's word this PC followed before is weighed against it. A plan the person took off this PC
 * comes back when the company shares it once more, not for a mere change of it.
 */
export function companyCounts(db: Db, word: Version & { id: string; s: unknown }, here: { at: number; gone: boolean }): boolean {
  const last = new KvRepo(db).get<Version>(FOLLOWED, word.id);
  if (!last && planFrom(db, word.id) === undefined) return false; // a plan of this person's own
  if (!last) return !word.s || (!here.gone && word.at > here.at);
  if (word.s && here.gone && !last.gone) return false;
  if (word.l !== last.l) return word.l > last.l;
  return word.at !== last.at ? word.at > last.at : word.by > last.by;
}

/** The company's word on a plan is written here. One that took it back ends its mark as the company's only now, so a removal that failed is still known as the company's. */
export function followed(db: Db, { id, l, at, by, s }: Version & { id: string; s: unknown }, peer: string, now: number): void {
  new KvRepo(db).set(FOLLOWED, id, { l, at, by, gone: !s } satisfies Version, now);
  if (!s) markOrigin(db, { t: 'accounts', id, gone: true }, peer, now);
}

/**
 * Konrad 26.11.2026 (company move) on the employee's PC: the agent the company moved here (its row names this PC) brings its
 * SYSTEM.md in its row (asPerson) – it becomes the file here, so the agent runs with its own instructions. No other row does.
 */
export function takeSetup(s: Pick<RuntimeServices, 'agentCore'>, item: Unit, self: string): void {
  const setup = item.t === 'agents' && item.row?.device_id === self ? item.row.instructions : undefined;
  if (typeof setup !== 'string' || !setup.trim()) return;
  try { s.agentCore?.write(item.id, setup); } catch { /* the agent core logged it and shows its notice; the row still counts */ }
}

/**
 * Whether this PC's person is a CEO of the company PC `origin` belongs to: they lead the list this PC is in, and `origin`
 * stands in it, removed or not. The PC of another firm they work for never does; what is not known here says no.
 */
function ledHere(db: Db, origin: string): boolean {
  const self = selfNumbers(db);
  if (!self || !userByNumber(db, self.user) || memberHere(db)) return false;
  const row = deviceRow(db, 'id', origin);
  return row?.n !== undefined && !row.employer;
}

/** The company PC that sent this meeting to its member, even if the link has since closed. As for an agent,
 * a promotion to CEO makes the former employer's meeting local; the mark stays in case they become a member again. */
export function meetingFromEmployer(db: Db, conversationId: string): string | undefined {
  const pc = cameFrom(db, `conversations/${conversationId}`);
  return pc && !ownRoom(db, conversationId) && !ledHere(db, pc) ? pc : undefined;
}

/** The company PC an agent here came from while this person is only a member there (fromEmployer); undefined for an agent of this company. */
export function agentFromEmployer(db: Db, agentId: string): string | undefined {
  const origin = cameFrom(db, `agents/${agentId}`);
  return origin !== undefined && !ledHere(db, origin) ? origin : undefined;
}

/**
 * 21.11.2026: on an employee's PC (and their other PCs), an agent of the company they work for: it came from there. It
 * runs only on the company's PCs – never here, and a wake for it here is void (the company delivers the person's line).
 * 25.12.2026: no longer once the person is a CEO of that company. The mark stays and counts again if they become a member.
 */
export function fromEmployer(db: Db, agentId: string, strict = false): boolean {
  try { return agentFromEmployer(db, agentId) !== undefined; }
  catch (error) { if (strict) throw error; return false; }
}

/** A to-do of the person's own on their PC that their company sees too: open and shared. */
const ownOpen = (row: Wire) => !['done', 'dropped', 'cancelled'].includes(String(row.status));

/**
 * On an employee's PC: whether a changed row goes back to `peer` – this person's own line in a chat from there, their
 * change of a task from there that is theirs, or (D20, seat PCs only) a shared open to-do of their own: once
 * it went there, its later changes (done) follow it.
 */
export function goesBack(item: Unit, peer: string, db: Db, now: number): boolean {
  const row = item.row;
  // The company calendar goes both ways; a removal names no owner – the company's PC drops only a company appointment.
  if (item.t === 'calendar_events') return item.gone || row?.owner_id === 'company';
  if (!row || item.gone) return false;
  if (item.t === 'messages') {
    const chat = String(row.conversation_id);
    if (cameFrom(db, `conversations/${chat}`) !== peer || ownRoom(db, chat)) return false;
    if (row.author_kind === 'human') return row.author_id === HUMAN_ID && Boolean(membership(db, HUMAN_ID, chat));
    // Konrad 26.11.2026 (company move, point 2): the finished lines of a company agent the company moved here go back too.
    const author = String(row.author_id);
    // A line of a plugin of this person: a plugin is no member, so it goes where the person may write.
    if (row.author_kind === 'external') return pluginOf(author) !== undefined && row.kind === 'text' && row.state === 'final' && Boolean(membership(db, HUMAN_ID, chat));
    return row.author_kind === 'agent' && row.kind === 'text' && row.state === 'final' && Boolean(membership(db, author, chat))
      && fromEmployer(db, author) && Boolean(db.get('SELECT 1 FROM agents WHERE id = ? AND device_id IS NULL AND archived_at IS NULL', [author]));
  }
  if (item.t === 'conversations') {
    // 21.11.2026: a chat the person started here with agents of that company goes there once (its agents answer there);
    // from then on it is that company's like one that came from it – its lines go back, its later changes stay here.
    if (cameFrom(db, `conversations/${item.id}`) !== undefined || !startedWith(row, HUMAN_ID, (id) => companyAgent(db, id))) return false;
    new KvRepo(db).set(ORIGIN, `conversations/${item.id}`, peer, now);
    return true;
  }
  if (item.t !== 'tasks' || row.assignee_kind !== 'human' || (row.assignee_id ?? null) !== null) return false;
  const origin = cameFrom(db, `tasks/${item.id}`);
  if (origin) return origin === peer;
  // Their own to-do: one that went there once keeps following (done), a new one goes while it is open, and only from a seat.
  if (row.private) return false;
  const kv = new KvRepo(db);
  if (kv.get<string>(OWN, `tasks/${item.id}`) === peer) return true;
  if (!ownOpen(row) || !seatAt(db, now)) return false;
  kv.set(OWN, `tasks/${item.id}`, peer, now);
  return true;
}

/** 21.11.2026: on an employee's PC, an active agent of the company (fromEmployer). */
function companyAgent(db: Db, agentId: string): boolean {
  return fromEmployer(db, agentId) && Boolean(db.get('SELECT 1 FROM agents WHERE id = ? AND archived_at IS NULL', [agentId]));
}

/**
 * 21.11.2026: a chat `person` started with agents only (`isAgent` true for each): made by them, they the only human in it,
 * at least one agent, nobody left.
 */
function startedWith(row: Wire, person: string, isAgent: (id: string) => boolean): boolean {
  const members = Array.isArray(row.members) ? (row.members as Wire[]) : [];
  if (row.created_by !== person || row.archived_at || !members.some((member) => member.kind === 'agent')) return false;
  return members.every((member) => member.left_at == null && (member.kind === 'agent' ? isAgent(String(member.member_id)) : member.member_id === person));
}

/** A person's task status that changed on their PC: written through the task service here (moveStatus), not as a row. */
export interface StatusMove { id: string; status: string; result?: unknown }

/** On the CEO's PC: the task statuses that reached each person's PC (task status by `<peer>/<task id>`). */
const SENT = 'sync.sent';

/** On the CEO's PC: rows that reached the PC of a person (`peer`): the status of each task is remembered. */
export function noteSent(db: Db, peer: string, items: readonly Unit[], now: number): void {
  const kv = new KvRepo(db);
  for (const item of items) {
    if (item.t !== 'tasks' || !item.row) continue;
    const key = `${peer}/${item.id}`;
    if (kv.get<string>(SENT, key) !== String(item.row.status)) kv.set(SENT, key, String(item.row.status), now);
  }
}

/** On the CEO's PC: whether this one sent that task to a person's PC. */
export const wasSent = (db: Db, peer: string, task: string): boolean => new KvRepo(db).get<string>(SENT, `${peer}/${task}`) !== undefined;

/**
 * On the CEO's PC: a person's task row from `peer` keeps the status here. Only a status the person set – one that
 * differs from the last status that reached their PC (without a record: from the one here) – goes to `moves`; a row
 * that carries an old status (an offline edit of the title) changes no status.
 */
export function heldStatus<T extends Unit>(db: Db, item: T, moves: StatusMove[], peer: string): T {
  if (item.t !== 'tasks' || !item.row) return item;
  const here = db.get<Wire>('SELECT status, completed_at, result, waiting_on FROM tasks WHERE id = ?', [item.id]);
  if (!here || here.status === item.row.status) return item;
  const sent = new KvRepo(db).get<string>(SENT, `${peer}/${item.id}`);
  if (String(item.row.status) !== (sent ?? String(here.status))) {
    let result: unknown;
    try { result = typeof item.row.result === 'string' ? JSON.parse(item.row.result) : undefined; } catch { result = undefined; }
    moves.push({ id: item.id, status: String(item.row.status), result });
  }
  return { ...item, row: { ...item.row, status: here.status, completed_at: here.completed_at, result: here.result, waiting_on: here.waiting_on } };
}

/** Runs a held status change as the person (their phone's path: the follow-ups, the creator's wake). */
export function moveStatus(s: Pick<RuntimeServices, 'tasks' | 'log'>, move: StatusMove, personId: string): void {
  try {
    if (move.status === 'open') s.tasks.update(move.id, { status: 'open' }, personId);
    else if (move.status === 'done' || move.status === 'dropped' || move.status === 'cancelled') {
      const status = move.status === 'done' ? 'done' : 'dropped';
      const summary = (move.result as { summary?: unknown } | undefined)?.summary;
      s.tasks.finish(move.id, { status, summary: typeof summary === 'string' && summary.trim() ? summary : status === 'done' ? 'Done' : 'Dropped' }, personId);
    }
  } catch (error) {
    s.log.warn('synced task status not applied', { taskId: move.id, error: String((error as Error)?.message ?? error) });
  }
}

/**
 * On the CEO's PC: whether a row from the PC of `personId` (`from`; already in this PC's ids) is that person's to change –
 * or (Konrad 26.11.2026, company move point 2) a finished line of an agent of this company that runs on that very PC, or one
 * of a plugin of that person in a chat they are in.
 */
export function takenFrom(item: Unit, personId: string, db: Db, from: string): boolean {
  const row = item.row;
  if (item.t === 'calendar_events') {
    const here = db.get<{ owner_id: string }>('SELECT owner_id FROM calendar_events WHERE id = ?', [item.id]);
    return here ? here.owner_id === 'company' && (item.gone === true || row?.owner_id === 'company') : !item.gone && row?.owner_id === 'company';
  }
  if (!row || item.gone) return false;
  if (item.t === 'conversations') {
    // 21.11.2026: a new chat they started on their PC with agents of this company (active ones); a change of one stays there.
    return !db.get('SELECT 1 FROM conversations WHERE id = ?', [item.id]) && startedWith(row, personId, (id) => Boolean(db.get('SELECT 1 FROM agents WHERE id = ? AND archived_at IS NULL', [id])));
  }
  if (item.t === 'messages') {
    const chat = String(row.conversation_id);
    const here = db.get<{ author_id: string; conversation_id: string; kind: string }>('SELECT author_id, conversation_id, kind FROM messages WHERE id = ?', [item.id]);
    const author = String(row.author_id);
    const plugin = row.author_kind === 'external' && pluginOwner(author) === personId; // theirPlugins has put its owner into the id
    const theirs = row.author_kind === 'human' ? author === personId : plugin
      || row.author_kind === 'agent' && Boolean(db.get('SELECT 1 FROM agents WHERE id = ? AND device_id = ? AND archived_at IS NULL', [author, from]));
    return theirs && row.kind === 'text' && row.state === 'final'
      && Boolean(membership(db, plugin ? personId : author, chat)) && !db.get('SELECT 1 FROM conversations WHERE id = ? AND archived_at IS NOT NULL', [chat])
      && (!here || (here.author_id === author && here.conversation_id === chat && here.kind === 'text'));
  }
  // A task stays theirs on both sides (what hangs on it: hangs.ts). A new one is a shared open to-do of their own –
  // whoever made it on their PC (mostly an agent there, theirMaker).
  const theirs = (task: Wire | undefined) => task?.assignee_kind === 'human' && task.assignee_id === personId;
  if (item.t !== 'tasks' || !theirs(row)) return false;
  const here = db.get<Wire>('SELECT assignee_kind, assignee_id FROM tasks WHERE id = ?', [item.id]);
  return here ? theirs(here) : !row.private && ownOpen(row);
}

/**
 * On the CEO's PC: a new to-do from the person's PC whose maker this PC does not know (an agent of their PC) is theirs
 * here – the person stands in as its maker, so its follow-ups and wakes reach someone who is here. A plugin of their PC stays
 * its maker: its words are not the person's, and nobody wakes it (whose plugin it is: theirPlugins, before this).
 */
export function theirMaker<T extends Unit>(db: Db, item: T, personId: string): T {
  if (item.t !== 'tasks' || !item.row || db.get('SELECT 1 FROM tasks WHERE id = ?', [item.id])) return item;
  const known = (id: string) => id === HUMAN_ID || id === personId || isPluginAuthor(id) || Boolean(db.get('SELECT 1 FROM agents WHERE id = ?', [id]) ?? db.get('SELECT 1 FROM people WHERE id = ?', [id]));
  const row: Wire = { ...item.row };
  for (const column of ['created_by', 'assigned_by']) if (typeof row[column] === 'string' && !known(row[column] as string)) row[column] = personId;
  return { ...item, row };
}

/** The unit with every plugin's author id in it as `change` gives it back. */
function eachPlugin<T extends Unit>(item: T, change: (id: string) => string): T {
  if (!item.row) return item;
  const walk = (value: unknown): unknown => (typeof value === 'string' ? (isPluginAuthor(value) ? change(value) : value)
    : Array.isArray(value) ? value.map(walk)
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, walk(inner)])) : value);
  const row: Wire = { ...item.row };
  for (const column of [...(IDS[item.t] ?? []), ...(IDS_WITHIN[item.t] ?? [])]) if (column in row) row[column] = mapJson(walk(row[column]), walk);
  return { ...item, row };
}

/**
 * A unit from a device of another person (`from`; `self`: this device's own): a plugin's id says whose plugin it is, so one of
 * theirs is never taken for one here, and one of this device's person is itself again (external-contacts.ts authorFrom).
 * `member`: this device's data, when `from` is a member. A plugin that is not theirs then stands only where this device's own
 * row has it already (a to-do that is here keeps its maker in any case: tasks/repo.ts save).
 */
export function theirPlugins<T extends Unit>(item: T, from: string, self: string, member?: Db): T {
  if (!member) return eachPlugin(item, (id) => authorFrom(id, from, self));
  const here = item.t === 'tasks' ? member.get<Wire>('SELECT created_by, assigned_by, waiting_on, ledger FROM tasks WHERE id = ?', [item.id]) : undefined;
  const held = new Set<string>();
  if (here) eachPlugin({ t: item.t, id: item.id, row: here }, (id) => { held.add(id); return id; });
  return eachPlugin(item, (id) => { const named = authorFrom(id, from, self); return held.has(named) ? named : authorFrom(id, from); });
}
