// The tables linked PCs share, row by row (kinds/rows.ts moves them): stored files' metadata (their bytes: blobs.ts),
// spaces, people, chats with their members, agents, tasks, the calendar, accounts (metadata; a plan's login: kinds/logins.ts),
// messages (a streaming answer too, with its live values) and the chats' shared notes – in this order, so what a row points at arrives before
// it. Per table: its key (`key`, default id), what never leaves this PC (`skip`: per-PC counters, cursors, live
// state), what travels but is no change on its own (`soft`: updated_at), the row as it leaves (`view`), how an incoming one is written – through the repositories that keep the full-text indexes
// (messages, tasks) or as an upsert of its columns – and the service event that follows. Which rows an employee's
// PC gets: the chats its person is or was in (so a removal arrives), their messages the person may read, the tasks
// the person may read (people/access.ts – so a reassignment in their chats arrives; what comes back: employee.ts).
// Not synced (per PC): devices, tokens, push subscriptions, runs, wakes, context items, engine
// sessions, kv, vectors, drafts, splits, spend, the model catalog (each PC lists what its accounts run) – the
// users and devices travel as units of their own (kinds/numbers.ts), push subscriptions too (kinds/push.ts); phones have
// no tokens since identity-sync P8. The owner's read cursor travels with the chat's members as the last read message's id
// (B-078; a person's stays per PC), with the device it moved on (migration 150, kinds/rows.ts 'reads'). Not yet: connected calendars and colleagues' appointments, the media library. Secrets travel encrypted (kinds/secrets.ts), files and settings as their own units (kinds/files.ts, kinds/settings.ts).
// Owns: these rules. Never: decides who wins (apply.ts, the version order) or sends anything (the engine).

import type { SQLInputValue } from 'node:sqlite';
import type { RuntimeServices } from '../../contracts.ts';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import type { NotesUpdated } from '../../../shared/model/notes.ts';
import { json, type Db, type Row } from '../../db/database.ts';
import { linkQuote, settleAllQuotes, settleQuotes } from '../../chat/kept-quotes.ts';
import { isCeo, mayReadMessage, mayReadTask } from '../../people/access.ts';
import { ConversationRepo } from '../../chat/conversation-repo.ts';
import { writeChat } from './chat-ref.ts';
import { MessageRepo, toMessage } from '../../chat/message-repo.ts';
import { messageFileIds, queueReclaim } from '../../chat/reclaim.ts';
import { TaskRepo } from '../../tasks/repo.ts';
import { keepTheirs } from '../../tasks/changes.ts';
import { keepHandled } from '../../tasks/timers.ts';
import { CalendarRepo } from '../../calendar/repo.ts';
import { cardCame } from '../../files/tool-outputs.ts';
import { chatChanged, chatReplaced } from './chat-hold.ts';
import { chatStands } from './deleted-chats.ts';
import { Feed } from './feed.ts';
import { advanceFirstReads } from './first-reads.ts';
import { readWaits, takeMarks } from './read-marks.ts';
import { droppedLoginFiles, removeLoginFiles } from './login-cleanup.ts';
import { SpaceRepo } from '../../store/spaces.ts';
import { byAddress } from '../../accounts/address-home.ts';
import { arrivingHome, onePerPc } from '../../accounts/cli-homes.ts';
import { isTakingOut, takingOut } from '../../accounts/taking-out.ts';
import { keyWord } from '../../accounts/new-key.ts';
import { onlyWord } from '../../accounts/only-me.ts';
import { removedHere } from '../../accounts/removed-rows.ts';
import type { Account, ProviderId } from '../../../shared/model/providers.ts';
import { keepHeard } from '../../knowledge/acl.ts';
import { holdsDevice } from '../../company/rules.ts';
import { selfId, syncedFrom } from './home.ts';
import { tellAgain } from './came-again.ts';
import { planFrom, withdrawnMeeting } from './employee.ts';
import { whose } from './plan-owner.ts';
import { personPlan } from './plan-peers.ts';
import '../../contracts/people.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { toTask } from '../../../shared/model/from-row.ts';

/** A row as it travels: column → JSON value. */
export type Wire = Record<string, unknown>;

/** How a batch is written: `first` – the first link-up's history (it counts as read); `at`: when the incoming change was made; `from`: the linked device it came from; `older`: kinds/kind.ts Ctx. */
export interface Apply { s: RuntimeServices; first: boolean; marks?: boolean; at?: number; from?: string; older?: boolean }

export interface Table {
  name: string;
  /** The row's key column (default 'id'); the unit's id is its value. */
  key?: string;
  skip?: readonly string[];
  soft?: readonly string[];
  /** The row as it leaves this PC; undefined: this row stays here. */
  view?(row: Wire, self: string, s: RuntimeServices): Wire | undefined;
  /** Writes an incoming row; true when a reference it named is not here yet (it was left out); 'kept' when part of what is here stayed (it goes back). */
  write?(row: Wire, ctx: Apply, existed: boolean): boolean | void | 'kept';
  /** Removes a row the other PC removed (with its event). */
  drop(id: string, ctx: Apply): void | 'kept';
  /** A row removed here is removed on this PC only: no other PC hears of it, and it may come again (feed.ts hereOnly). */
  dropsHere?: true;
  /** The service event after a write. */
  emit(id: string, ctx: Apply, existed: boolean): void;
  /** A row held here came again from `ctx.from` (kinds/kind.ts). */
  again?(row: Wire, ctx: Apply): void;
  /** What stands of a row whatever the versions say (kinds/kind.ts). */
  stands?(id: string, came: Wire | null, gone: boolean, db: Db, me?: string): 'here' | 'came' | undefined;
  /** The column that names the row's chat: nothing is taken for a deleted one (deleted-chats.ts). */
  chat?: string;
  /** Whether an employee's PC gets the row (absent: never). */
  employee?(row: Wire, personId: string, db: Db): boolean;
  /**
   * A part that merges on its own and is never a row edit (the owner's read cursor): `strip` leaves it out of what is
   * compared and stamped, `part` is what of it travels, `take` merges it from every incoming row, winning or not
   * (true when what is here is further than what came).
   */
  merged?: { strip(row: Wire): Wire; part(row: Wire): unknown; take(row: Wire, ctx: Apply): boolean };
}

const columns = new WeakMap<Db, Map<string, Set<string>>>();

function columnsOf(db: Db, table: string): Set<string> {
  let tables = columns.get(db);
  if (!tables) columns.set(db, (tables = new Map()));
  let known = tables.get(table);
  if (!known) tables.set(table, (known = new Set(db.all<{ name: string }>(`PRAGMA table_info(${table})`).map((column) => column.name))));
  return known;
}

export const sqlValue = (value: unknown): SQLInputValue =>
  value === undefined || value === null ? null : typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint' ? value : JSON.stringify(value);

/** Inserts or updates the columns of `row` this table has (a newer PC's extra columns are left out). */
export function upsert(db: Db, table: string, row: Wire, key: readonly string[] = ['id']): void {
  const known = columnsOf(db, table);
  const cols = Object.keys(row).filter((column) => known.has(column));
  const set = cols.filter((column) => !key.includes(column)).map((column) => `"${column}" = excluded."${column}"`);
  db.run(
    `INSERT INTO ${table} (${cols.map((column) => `"${column}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
     ON CONFLICT(${key.join(', ')}) ${set.length ? `DO UPDATE SET ${set.join(', ')}` : 'DO NOTHING'}`,
    cols.map((column) => sqlValue(row[column])),
  );
}

/** The row as it leaves this PC (undefined: missing, or it stays here). */
export function readRow(s: RuntimeServices, table: Table, id: string, self: string): Wire | undefined {
  // A phone can receive the parent and its lines on different pages. Sample both in one read:
  // this is the parent here, not evidence that a particular send was accepted (message.meta.chatRef).
  const sql = table.name === 'messages'
    ? 'SELECT m.*, c.chat_ref FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ?'
    : `SELECT * FROM ${table.name} WHERE ${table.key ?? 'id'} = ?`;
  const raw = s.db.get<Row>(sql, [id]);
  if (!raw) return undefined;
  const row: Wire = { ...raw };
  for (const column of table.skip ?? []) delete row[column];
  return table.view ? table.view(row, self, s) : row;
}

/** What is compared of a row: everything but its soft columns. */
export function compared(table: Table, row: Wire): Wire {
  const out = table.merged ? table.merged.strip(row) : { ...row };
  for (const column of table.soft ?? []) delete out[column];
  return out;
}

const exists = (db: Db, table: string, id: unknown) => typeof id === 'string' && Boolean(db.get(`SELECT 1 FROM ${table} WHERE id = ?`, [id]));

// A stored file's metadata (id = the bytes' sha256, so a row never changes its content); its use count and text
// cache are this PC's. Its bytes come when first needed (blobs.ts); each PC clears its own unused files. Another card for
// bytes that are only a tool's answer here keeps them here, also one that is older than this PC's and is not written.
const files: Table = {
  name: 'files', skip: ['refs', 'text_preview'], dropsHere: true,
  write: (row, { s }) => { cardCame(s.db, row); upsert(s.db, 'files', row); },
  again: (row, { s }) => cardCame(s.db, row),
  drop: () => {},
  emit: () => {},
};

const spaces: Table = {
  name: 'spaces',
  drop: () => {}, // spaces are archived, never deleted
  emit: (id, { s }) => { const space = new SpaceRepo(s.db).get(id); if (space) s.bus.emit('space.upserted', space); },
};

const people: Table = {
  name: 'people', soft: ['updated_at', 'scopes', 'manager_id'],
  // The role, and the rights with the manager, are decided on lines of their own (kinds/assigned.ts): a row brings them only
  // with a person new here.
  write: ({ scopes, manager_id, ...row }, { s }, existed) => {
    const known = existed ? undefined : s.numbers?.userOf(String(row.id));
    if (known && (known.role === 'ceo') !== (json<{ role?: unknown }>(String(scopes), {}).role === 'ceo') && known.ref !== HUMAN_ID) throw new Error('their role was decided anew: the row comes again with it');
    const wasCeo = existed && isCeo(s.db, String(row.id));
    upsert(s.db, 'people', existed ? row : { ...row, scopes, manager_id });
    if (!wasCeo && isCeo(s.db, String(row.id))) settleAllQuotes(s);
  },
  // People are revoked; F14: one who never joined is removed – here as on my other PC (row, tokens, open code; person.removed).
  // Removed there while a device was given to them apart (company/give.ts): they are in, so the row stays and goes back.
  drop: (id, { s }) => {
    if (holdsDevice(s.numbers, id)) return 'kept';
    if (s.people) s.people.forget(id); else s.db.run('DELETE FROM people WHERE id = ?', [id]);
    return undefined;
  },
  emit: (id, { s }) => { const person = s.people?.get(id); if (person) s.bus.emit('person.upserted', person); },
};

/** A private space's mark stays: a PC that never made it (an older release, or away through a move) sends the row without. */
function privateKept(db: Db, chat: Wire): Wire {
  const isPrivate = "SELECT 1 FROM spaces WHERE kind = 'private' AND id = ?";
  const here = db.get<{ space: string | null }>('SELECT space_id AS space FROM conversations WHERE id = ?', [sqlValue(chat.id)])?.space;
  if (!here || !db.get(isPrivate, [here]) || (chat.space_id && db.get(isPrivate, [sqlValue(chat.space_id)]))) return chat;
  return { ...chat, space_id: here };
}

const conversations: Table = {
  // `space_id`: set when the chat is made, and marked by each PC for itself when its agent moves into a private space
  // (chat/agent-space.ts) – a mark is no edit and must not outrank a rename or an archive made elsewhere.
  name: 'conversations', skip: ['last_message_at', 'last_seq'], soft: ['updated_at', 'space_id'],
  // B-078: the owner's read cursor travels as `read_id` (the last message read; seqs are per PC), so a read on one of my
  // devices clears the badge on all; one naming a message not here yet waits for it (read-marks.ts).
  // It is no edit of the chat: outside the compared row, merged by the furthest from every row that comes (`merged`).
  // Migration 150: the 'reads' unit (kinds/rows.ts) also brings where the person read (`read_on`, the row itself never) – a
  // cursor that waits for its message moves without it.
  view: (row, _self, s) => ({ ...row, members: new ConversationRepo(s.db).syncMembers(String(row.id)) }),
  merged: {
    strip: (row) => (Array.isArray(row.members) ? { ...row, members: (row.members as Wire[]).map(({ read_id: _read, ...member }) => member) } : { ...row }),
    part: (row) => (Array.isArray(row.members) ? (row.members as Wire[]) : []).flatMap((member) => (typeof member.read_id === 'string' ? [[member.member_id, member.read_id]] : [])),
    take: takeMarks,
  },
  write: (row, { s }, existed) => {
    const { members, ...conversation } = row;
    const stays = existed && chatStands(s.db, String(row.id), row, false) === 'here'; // only its members join ours
    // A withdrawal takes no retention preference from here: that local edit could outrank the next invitation.
    const here = existed && !stays ? s.db.get<{ at: number; chat_ref: string }>('SELECT created_at AS at, chat_ref FROM conversations WHERE id = ?', [sqlValue(row.id)]) : undefined;
    const later = !stays && writeChat(s.db, conversation, existed, (chat) => {
      upsert(s.db, 'conversations', privateKept(s.db, chat));
      if (here && here.chat_ref !== chat.chat_ref) s.db.afterCommit(() => chatReplaced(s, String(row.id)));
    }, !withdrawnMeeting(row));
    if (here && Number(row.created_at) > Number(here.at)) new Feed(s.db, () => s.clock.now()).bumpChat(String(row.id));
    // A member that joins here has read what is here (its cursor is this PC's seq, never the other PC's); a read_id is
    // taken after the write (`merged.take`, rows.ts).
    for (const member of Array.isArray(members) ? (members as Wire[]) : []) {
      s.db.run(
        `INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at, left_at)
         VALUES (?, ?, ?, ?, (SELECT last_seq FROM conversations WHERE id = ?), ?, ?)
         ON CONFLICT(conversation_id, member_id) DO UPDATE SET kind = excluded.kind, role = excluded.role, joined_at = excluded.joined_at, left_at = excluded.left_at`,
        [sqlValue(row.id), sqlValue(member.member_id), sqlValue(member.kind), sqlValue(member.role), sqlValue(row.id), sqlValue(member.joined_at), sqlValue(member.left_at)],
      );
    }
    keepHeard(s.db, String(row.settings), members, s.clock.now());
    settleQuotes(s, String(row.id));
    return stays || later ? 'kept' : undefined;
  },
  drop: (id, { s }) => s.chats.remove(id),
  stands: (id, came, gone, db) => chatStands(db, id, came, gone),
  emit: (id, { s }) => chatChanged(s, id),
  employee: (row, personId) => Array.isArray(row.members) && (row.members as Wire[]).some((member) => member.member_id === personId),
};

/** A turn that started this long after a lease change was made had not heard of it (runtime clocks differ a little). */
const LEASE_SLACK_MS = 60_000;

// Schlank 26.11.2026: an agent's instructions are its SYSTEM.md, which travels as a file (files.ts) – the old
// `instructions` column never leaves, and the one a PC on an older release still sends is no change and is not written.
const agents: Table = {
  name: 'agents', skip: ['status_note', 'instructions'], soft: ['updated_at', 'instructions'],
  // A home-less agent lives on this PC. Its status is the person's pause or none (store/agents.ts: an older value reads as
  // 'idle'); whether it works travels as its running runs (sync/live.ts), never in this row.
  view: (row, self) => ({ ...row, device_id: row.device_id ?? self, status: row.status === 'paused' ? 'paused' : 'idle' }),
  write: ({ instructions: _old, ...row }, { s, at }) => {
    const status = row.status === 'paused' ? 'paused' : 'idle';
    const manager = row.manager_id && !exists(s.db, 'agents', row.manager_id);
    const space = row.space_id && !exists(s.db, 'spaces', row.space_id);
    // Umzug 21.11.2026: one spelling for "this PC" – a row naming this PC's own id is stored without one (NULL = this PC).
    const here = row.device_id !== null && row.device_id !== undefined && row.device_id === selfId(s.db);
    // 3.4.24 (10.12.2026: agents lost portraits, voices, names, settings): a lease-only write (a move – Org.edit keeps updated_at)
    // never wins the profile. When the row here has the newer profile, only device_id and homes come from the incoming row, and the merge goes back ('kept').
    // Edge: with a missing manager or space in the same row, `true` wins and the kept part does not go back until the agent's next edit (returning 'kept' would send manager_id: null back).
    const local = s.db.get<Row>('SELECT * FROM agents WHERE id = ?', [sqlValue(row.id)]);
    const keep = local !== undefined && Number(local.updated_at) > Number(row.updated_at);
    const incoming: Row = { ...row, status, ...(manager ? { manager_id: null } : {}), ...(space ? { space_id: null } : {}), ...(here ? { device_id: null } : {}) };
    // A PC that was cut off takes an agent over on its old copy (feedback 116E0DB2): when this PC ran a turn of the agent
    // well after that change, it went on holding the agent – the lease stays here and goes back.
    const held = local !== undefined && local.device_id === null && typeof incoming.device_id === 'string' && at !== undefined
      && Boolean(s.db.get('SELECT 1 FROM runs WHERE agent_id = ? AND started_at > ? AND (device_id IS NULL OR device_id = ?)', [sqlValue(row.id), at + LEASE_SLACK_MS, selfId(s.db)]));
    const lease = held ? local!.device_id : incoming.device_id;
    const homes = (Object.hasOwn(row, 'homes') ? row.homes : local?.homes) ?? '[]'; // a row without them changes none, null is none (the column takes no NULL)
    upsert(s.db, 'agents', keep ? { ...local, device_id: lease, homes } : { ...incoming, device_id: lease, homes });
    if (held) return 'kept';
    if (manager || space) return true;
    // 'kept' only when a kept column really differs from the incoming row (a differing time alone needs no round trip)
    return keep && Object.keys(incoming).some((key) => !['device_id', 'homes', 'updated_at'].includes(key) && local![key] !== incoming[key]) ? 'kept' : undefined;
  },
  drop: () => {}, // agents are archived, never deleted
  emit: (id, { s }) => { const agent = s.org.get(id); if (agent) s.bus.emit('agent.upserted', agent); },
  // Owner 21.11.2026 ("natürlich sieht man alle anderen Agenten"): an employee's PC knows every agent of the company –
  // its chats name them and the person can start one with any; what an agent tells whom is the agent's own judgment.
  // Its setup stays here (employee.ts asPerson): it runs only on its own PC.
  employee: () => true,
};

/** Umzug 21.11.2026 (PCSEC H2): a security request's to-do keeps its client id apr:<id> on every PC, so an answer there finds it. */
const approvalClient = (row: Wire): string | undefined => (typeof row.client_id === 'string' && row.client_id.startsWith('apr:') && row.created_by === SYSTEM_ID ? row.client_id : undefined);

const tasks: Table = {
  name: 'tasks', soft: ['updated_at', 'client_id'], // client_id: no change on its own (a PC before this one never sends it)
  view: (row) => { if (!approvalClient(row)) delete row.client_id; return row; }, // every other client id stays here
  write: (row, { s }) => {
    const repo = new TaskRepo(s.db);
    const chat = row.conversation_id && !exists(s.db, 'conversations', row.conversation_id);
    const parent = row.parent_id && !exists(s.db, 'tasks', row.parent_id);
    const task = toTask({ ...row, ...(chat ? { conversation_id: null } : {}), ...(parent ? { parent_id: null } : {}) });
    const current = repo.get(task.id);
    if (!current) { repo.insert(task, approvalClient(row)); return Boolean(chat || parent); }
    const kept = [keepHandled(task, current), keepTheirs(task, current)].includes(true);
    task.rev = Math.max(task.rev, current.rev + 1); // an open window takes only a higher rev (ui/lib/task-map.ts)
    repo.save(task, current.rev);
    return chat || parent ? true : kept ? 'kept' : undefined;
  },
  drop: (id, { s }) => {
    const repo = new TaskRepo(s.db);
    const task = repo.get(id);
    repo.delete(id, s.clock.now()); // deleted on another PC counts here too: a plugin of this one does not make it again
    s.bus.emit('task.removed', { id, ...(task?.conversationId ? { conversationId: task.conversationId } : {}) });
  },
  emit: (id, { s }) => { const view = s.tasks.get(id); if (view) s.bus.emit('task.upserted', view); },
  employee: (row, personId, db) => mayReadTask(db, personId, toTask(row)),
};

/** A CLI plan here that is the login `row` names: same provider and e-mail – any, for a login each PC has one of (AF-024: also Gemini CLI's default home). */
const sameLogin = (db: Db, row: Wire): boolean => db.all<{ email: string | null; home: string | null }>(
  "SELECT email, home FROM accounts WHERE provider = ? AND auth = 'cli' AND id <> ?", [sqlValue(row.provider), sqlValue(row.id)],
).some((other) => (onePerPc(row.provider as ProviderId, Boolean(row.home)) && onePerPc(row.provider as ProviderId, Boolean(other.home)))
  || (Boolean(row.email) && other.email === row.email));

const accounts: Table = {
  name: 'accounts', skip: ['state', 'limits', 'cooling_until', 'checked_at', 'device_id', 'plan_voice', 'check_message'], soft: ['home'],
  // A plan's login travels (kinds/logins.ts), also one this PC found in a CLI's default home; its home on another PC is that
  // PC's own folder for it (or the default home of a CLI with one sign-in per PC), and a login the other PC has itself
  // stays one account there. What else a PC found (an environment key, a local model server) stays on it.
  // CEO order U14: a plan always goes to all of its user's own PCs; `this_pc_only` now means not shared with the members and
  // travels with the row, as `only_for` does: whose alone it is among several CEOs. A PC that may not have it any more is
  // sent a removal instead (access.ts outgoing).
  view: ({ detected, ...row }) => (detected && row.auth !== 'cli' ? undefined : row), // whether a PC found it is that PC's
  write: (row, { s }, existed) => {
    const { home, ...rest } = row;
    if (existed) { // the mark and the yes to a key go by the key they were given for (3.1.42), whose alone a plan is by the later choice (only-me.ts); what stays of them here goes back
      const here = s.db.get<Row>('SELECT * FROM accounts WHERE id = ?', [sqlValue(row.id)])!;
      const [key, only] = [keyWord(here, row as Row), onlyWord(here, row as Row)];
      upsert(s.db, 'accounts', { ...rest, ...key, ...only });
      return key || only ? 'kept' : undefined;
    }
    const provider = row.provider as ProviderId;
    if (row.auth === 'cli' && isTakingOut(s.db, provider)) throw new Error('a plan of its CLI is just being taken out here'); // asked for again (engine retry)
    if (row.auth === 'cli' && sameLogin(s.db, row)) return;
    const own = row.auth === 'cli' ? !onePerPc(provider, Boolean(home)) : Boolean(home);
    const there = own || row.auth === 'cli' ? arrivingHome(s.host?.app, s.paths.accounts, { id: String(row.id), provider, ...(typeof row.email === 'string' ? { email: row.email } : {}) }, own) : null;
    if (there === undefined) { s.log.info('plan not taken: the one sign-in of its CLI on this PC may be another person\'s', { account: String(row.id), provider }); return; }
    byAddress.mark(s.db, String(row.id), there, s.clock.now()); // which of two plans at one address has that home, its login tells
    upsert(s.db, 'accounts', { ...rest, home: there });
  },
  drop: (id, { s }) => {
    // 17.11.2026: the login files this PC copied for it go with the row (login-cleanup.ts), so no token stays where the person did not want it
    const account = s.accounts.get(id);
    void takingOut(s.db, account ? [account.provider] : [], async () => {
      await s.accounts.remove(id, { synced: true });
      if (!account) return;
      using leases = new DisposableStack();
      await removeLoginFiles(droppedLoginFiles(s.host?.app, s.paths.accounts, account, s.accounts.list(), leases));
    }).catch((error: unknown) => s.log.warn('synced account not removed', { id, error: String(error) }));
  },
  emit: (id, { s }) => { const account = s.accounts.get(id); if (account) s.bus.emit('account.upserted', account); },
  // 25.12.2026: a plan its person removed here, everywhere, stays removed, whatever another PC changed of it meanwhile; one added since
  // comes, and so does one that names another CEO as its owner: on their PC it stands too (plan-owner.ts 'mine'), and the two would answer each other for ever
  stands: (id, came, gone, db, me) => (gone && came && [undefined, me].includes(whose(came.only_for)) && removedHere(db, id, came.created_at) ? 'here' : undefined),
  // 22.11.2026 (owner: plans "für alle in der Firma aktiviert … auf jedem PC"): a plan on all PCs of this company goes to every
  // employee's PC too – a CLI plan with a login home of its own (one kept on this PC never leaves, view); one that came from
  // another company stays (plan-peers.ts)
  employee: (row, _personId, db) => personPlan({ provider: row.provider as ProviderId, auth: row.auth as Account['auth'] }) && planFrom(db, String(row.id)) === undefined,
};

// A streaming answer travels like any message (its live values in meta). One that ends here after other lines came –
// or a silent one (a background run's live row, whose seq never took the chat's place) – moves to the end: a fresh seq
// of this PC, as on the PC where it ran (chat/publish-message.ts), so no colleague's cursor here has passed it.
// Schlank 26.11.2026 (one id): a line a phone gave to two PCs has the same id on both (chat/message-repo.ts messageIdFor),
// so the second copy meets the first here as an update – one row. client_id stays behind: only older rows carry one.
const messages: Table = {
  name: 'messages', skip: ['seq', 'client_id'], soft: ['chat_ref'], chat: 'conversation_id',
  write: (row, ctx, existed) => {
    const { s } = ctx;
    const convs = new ConversationRepo(s.db);
    const msgs = new MessageRepo(s.db);
    const message = toMessage({ ...row, seq: 0 });
    const chat = convs.get(message.conversationId);
    if (!chat || (row.chat_ref !== undefined && chat.chatRef !== row.chat_ref)) throw new Error('its chat is not here');
    if (existed) {
      const here = msgs.get(message.id)!;
      if (here.conversationId !== message.conversationId) throw new Error('its chat changed');
      message.seq = here.seq;
      const ended = here.state !== message.state && message.state !== 'streaming';
      if (ended && ((here.state === 'streaming' && here.silent) || msgs.postedAfter(here.conversationId, here.id, here.seq))) {
        message.seq = convs.nextSeq(here.conversationId, s.clock.now(), { quiet: message.silent });
        msgs.moveToSeq(message.id, message.seq);
        convs.advanceReadIfCaughtUp(here.conversationId, message.authorId, message.seq);
      }
      const linked = linkQuote(s, message, here);
      msgs.update(message);
      return linked ? 'kept' : undefined;
    }
    message.seq = convs.nextSeq(chat.id, Math.max(message.createdAt, chat.lastMessageAt ?? 0), { quiet: message.silent }); // a fresh seq of this PC; a silent line moves no row here either
    const linked = linkQuote(s, message);
    msgs.insert(message);
    readWaits(s, chat.id, message.id);
    if (ctx.first) advanceFirstReads(s.db, chat.id, message.seq, s.clock.now(), ctx.marks ? HUMAN_ID : ''); // with marks the owner's own say what was read
    else if (message.authorKind === 'human') convs.advanceRead(chat.id, message.authorId, message.seq);
    else convs.advanceReadIfCaughtUp(chat.id, message.authorId, message.seq);
    return linked ? 'kept' : undefined;
  },
  drop: (id, { s }) => {
    const msgs = new MessageRepo(s.db);
    const message = msgs.get(id);
    msgs.delete(id);
    if (!message) return;
    queueReclaim(s.files, messageFileIds(message)); // as on the PC that deleted it: what nothing else here uses goes
    s.bus.emit('message.removed', { id, conversationId: message.conversationId });
    chatChanged(s, message.conversationId);
  },
  // No second delivery here: the PC where a message was written decided once whom it wakes (responders, guards),
  // and its wakes for agents at home on another PC travel there with the rows (wakes.ts handOver).
  emit: (id, { s, from }, existed) => {
    const message = s.chats.message(id);
    if (!message) return;
    if (from) syncedFrom.set(message, from);
    s.bus.emit(existed ? 'message.updated' : 'message.created', message);
    if (from && existed) tellAgain(s.bus, message);
    chatChanged(s, message.conversationId);
  },
  again: (row, { s, from }) => {
    if (row.kind !== 'status' || !from) return;
    const message = toMessage({ ...row, seq: 0 }); // as that device says it
    syncedFrom.set(message, from);
    tellAgain(s.bus, message);
  },
  // The person's own rule (people/access.ts): their chats' messages from their join on, unless the chat shares its history.
  employee: (row, personId, db) => {
    const chat = db.get<{ id: string; settings: string }>('SELECT id, settings FROM conversations WHERE id = ?', [sqlValue(row.conversation_id)]);
    return Boolean(chat) && mayReadMessage(db, personId, { id: chat!.id, settings: json<ConversationSettings>(chat!.settings, {}) }, { createdAt: Number(row.created_at) });
  },
};

// A chat's shared notes (notes/store.ts: one text per chat, last write wins); they go with their chat.
const notes: Table = {
  name: 'chat_notes', key: 'conversation_id', chat: 'conversation_id',
  write: (row, { s }) => {
    if (!exists(s.db, 'conversations', row.conversation_id)) throw new Error('its chat is not here');
    upsert(s.db, 'chat_notes', row, ['conversation_id']);
  },
  drop: () => {},
  emit: (id, { s }) => {
    const row = s.db.get<{ version: number; updated_at: number }>('SELECT version, updated_at FROM chat_notes WHERE conversation_id = ?', [id]);
    if (row) s.bus.emit('notes.updated', { conversationId: id, version: Number(row.version), updatedAt: Number(row.updated_at) } satisfies NotesUpdated);
  },
};

// The calendar (14.12.2026): the company's appointments (owner 'company') are shared with every linked PC, the person's own
// (owner 'human') with their own PCs only. A colleague's rows (per_…) and what a connected calendar brought stay where they are.
const calendar: Table = {
  name: 'calendar_events', soft: ['updated_at'],
  view: (row) => (row.source_id === 'local' && (row.owner_id === 'company' || row.owner_id === 'human') ? row : undefined),
  write: (row, { s }) => {
    const lost = Boolean(row.task_id) && !exists(s.db, 'tasks', row.task_id);
    upsert(s.db, 'calendar_events', lost ? { ...row, task_id: null } : row);
    return lost;
  },
  drop: (id, { s }) => {
    const row = s.db.get<{ owner_id: string }>('SELECT owner_id FROM calendar_events WHERE id = ?', [id]);
    if (row && s.db.run('DELETE FROM calendar_events WHERE id = ?', [id]).changes) s.bus.emit('calendar.removed', { id, ownerId: String(row.owner_id) });
  },
  emit: (id, { s }) => { const event = new CalendarRepo(s.db).get(id); if (event) s.bus.emit('calendar.upserted', event); },
  employee: (row) => row.owner_id === 'company',
};

/** In apply order. */
export const TABLES: readonly Table[] = [files, spaces, people, conversations, agents, tasks, calendar, accounts, messages, notes];
export const TABLE = new Map(TABLES.map((table) => [table.name, table]));
