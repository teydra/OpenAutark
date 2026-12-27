// The default 1:1 of two members: one chat per pair (settings.direct + settings.directPair), any kinds – the owner, a
// person, an agent; two agents too. findOrCreateDirect is the one place that finds or makes it: the marked chat of the
// pair (archived or not), else the newest untitled (or member-named) chat of exactly these two – not archived, app-owned,
// a work room or a voice room – adopted and marked, else a new untitled one. The mark ends when one of the pair leaves
// (members-change.ts keepDirectPair); a 1:1 stays two (members-change.ts refuses joins). Work never moves into a 1:1 –
// a task lives in its own room (tasks/thread.ts).
// A 1:1 comes into being on first open (rpc chats.direct) or first line – never at a hire or a start. An archived agent
// takes its 1:1 with the owner out of the list (keepArchivedDirects); restored, the same chat comes back.
// Two CEOs (own-pair.ts): each has their own default 1:1 with an agent, though both rows say `human`. A new one names its CEO
// (settings.ownOf); another CEO's is never found or adopted here, and one nobody can be named for stays the first CEO's.
// Meant is the CEO of this PC unless the caller names one (`whose`): an agent works for either CEO (tools/builtin/chat-rooms.ts).
// Owns: finding, adopting and creating the default 1:1 on demand, and keeping it hidden while its agent is archived.
// Never: makes one at a hire or a start, adds a third member, renames a chat, adopts a chat named after a topic.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { ConversationSettings } from '../../shared/model/chat.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { onlyNames } from '../../shared/text/chat-names.ts';
import type { Logger, OrgService, RuntimeServices } from '../contracts.ts';
import { activePerson } from '../people/repo.ts';
import { ownChats, type OwnChats, type OwnDeps } from './own-pair.ts';
import { json } from '../db/database.ts';
import { memberName } from './titles.ts';
import '../contracts/people.ts';

type DirectDeps = Pick<RuntimeServices, 'db' | 'chats'> & Partial<Pick<RuntimeServices, 'people' | 'clock' | 'settings' | 'numbers'>> & { org?: Pick<OrgService, 'get'> };
/** What the archive follow needs: the org's agents, the bus that announces an archive or a restore, a log for a failure. */
type FollowDeps = DirectDeps & Pick<RuntimeServices, 'bus'> & { org: Pick<OrgService, 'get' | 'list'>; log?: Pick<Logger, 'warn'> };

const ACTIVE = 'EXISTS (SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.member_id = ? AND m.left_at IS NULL)';
const COUNT = '(SELECT COUNT(*) FROM members m WHERE m.conversation_id = c.id AND m.left_at IS NULL)';
/** Both bound ids are active members of a chat that is not app-owned. */
const BOTH = `json_extract(c.settings, '$.system') IS NULL AND ${ACTIVE} AND ${ACTIVE}`;
const NEWEST = 'COALESCE(c.last_message_at, c.created_at) DESC, c.created_at DESC';

export function isDirect(chat: { settings: { direct?: boolean } }): boolean {
  return chat.settings.direct === true;
}

/** The pair as a mark stores it (settings.directPair): the two ids sorted. */
export function pairOf(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

interface OwnRow { id: string; created_by: string; created_at: number; settings: string }
const OWN_ROW = 'c.id, c.created_by, c.created_at, c.settings';

/** The rule that tells the CEOs' 1:1s apart, for the pair of a CEO and an agent; undefined for every other pair. */
function ownersOf(s: OwnDeps, a: string, b: string): OwnChats | undefined {
  const other = a === HUMAN_ID ? b : b === HUMAN_ID ? a : undefined;
  return other === undefined || isPersonId(other) ? undefined : ownChats(s);
}

/** Whose 1:1 this row is. The pair alone counts: an older mark may hold a further member. */
function ownerOf(own: OwnChats, row: OwnRow, agentId: string): string | undefined {
  return own.of({ id: row.id, createdBy: row.created_by, createdAt: row.created_at, settings: json<ConversationSettings>(row.settings, {}) },
    [{ memberId: HUMAN_ID, kind: 'human' }, { memberId: agentId, kind: 'agent' }]);
}

/** The default 1:1 of `a` and `b` (archived too; a visible one first, should there be more); undefined when none. `whose`: see the header. */
export function findDirect(s: OwnDeps, a: string, b: string, pairOnly = false, whose?: string): string | undefined {
  const [low, high] = pairOf(a, b);
  const rows = s.db.all<OwnRow>(
    `SELECT ${OWN_ROW} FROM conversations c WHERE json_extract(c.settings, '$.direct') = 1 AND ${BOTH}${pairOnly ? ` AND ${COUNT} = 2` : ''}
       AND ((json_extract(c.settings, '$.directPair[0]') = ? AND json_extract(c.settings, '$.directPair[1]') = ?)
         OR (json_extract(c.settings, '$.directPair') IS NULL AND ${COUNT} = 2))
     ORDER BY c.archived_at IS NOT NULL, ${NEWEST}`,
    [a, b, low, high],
  );
  const own = rows.length ? ownersOf(s, a, b) : undefined;
  if (!own) return rows[0]?.id;
  const agentId = a === HUMAN_ID ? b : a;
  const ceo = whose ?? own.me;
  const mine = rows.find((row) => ownerOf(own, row, agentId) === ceo);
  if (mine || ceo !== HUMAN_ID) return mine?.id;
  return rows.find((row) => ownerOf(own, row, agentId) === undefined)?.id; // nobody else's for certain: it was the first CEO's before
}

/** The newest chat of exactly `a` and `b` that may become their default 1:1 (see the header). */
function findAdoptable(s: DirectDeps, a: string, b: string, whose?: string): string | undefined {
  const rows = s.db.all<OwnRow & { title: string; title_named: number }>(
    `SELECT ${OWN_ROW}, c.title, c.title_named FROM conversations c WHERE c.archived_at IS NULL AND ${BOTH} AND ${COUNT} = 2
       AND COALESCE(json_extract(c.settings, '$.hiddenFromList'), 0) = 0 AND json_extract(c.settings, '$.room') IS NULL AND json_extract(c.settings, '$.meeting') IS NULL ORDER BY ${NEWEST}`,
    [a, b],
  );
  const names = [a, b].map((id) => memberName(s, id)).filter((name): name is string => Boolean(name));
  const own = rows.length ? ownersOf(s, a, b) : undefined;
  // Adopting names the CEO for good, so with two of them only a chat that is certainly this one's.
  const mine = (row: OwnRow): boolean => {
    const owner = own && ownerOf(own, row, a === HUMAN_ID ? b : a);
    return !own || owner === (whose ?? own.me) || (!own.several && owner === undefined);
  };
  return rows.find((row) => (!row.title_named || onlyNames(row.title, names)) && mine(row))?.id;
}

/** `id` may have a default 1:1: the owner, an active person, or an agent the org knows. */
function checkMember(s: DirectDeps, id: string): void {
  if (id === HUMAN_ID) return;
  if (isPersonId(id)) {
    if (!activePerson(s.db, id)) throw new WorkforceError('not_found', 'This person is not in the organisation.', { details: { personId: id } });
    return;
  }
  if (!s.org?.get(id)) throw new WorkforceError('not_found', 'Agent not found.', { details: { agentId: id } });
}

/**
 * The default 1:1 of `a` and `b` (found, adopted or created – see the header); returns its id.
 * `pairOnly`: skip legacy direct chats with an extra member (e.g. for a private call).
 * `createdBy` (default `a`): who starts a new one (its 'owner' member when human, its lead when an agent). `whose`: see the header.
 */
export function findOrCreateDirect(s: DirectDeps, a: string, b: string, opts: { createdBy?: string; pairOnly?: boolean; whose?: string } = {}): string {
  if (a === b) throw new WorkforceError('bad_request', 'Choose someone else.');
  checkMember(s, a);
  checkMember(s, b);
  const by = opts.createdBy ?? a;
  const own = ownersOf(s, a, b);
  const mark = { direct: true, directPair: pairOf(a, b), ...(own?.several ? { ownOf: opts.whose ?? own.me } : {}) };
  return s.db.tx(() => {
    const found = findDirect(s, a, b, opts.pairOnly, opts.whose);
    if (found) return found;
    const adopted = findAdoptable(s, a, b, opts.whose);
    if (adopted) {
      s.chats.update(adopted, { settings: mark }, by);
      return adopted;
    }
    const pair = [a, b];
    return s.chats.create({
      agentIds: pair.filter((id) => id !== HUMAN_ID && !isPersonId(id)),
      humans: pair.includes(HUMAN_ID),
      people: pair.filter((id) => isPersonId(id)),
      createdBy: by,
      settings: mark,
    }).id;
  });
}

/**
 * The members that have a default 1:1 with the owner (value: one of them is still listed, not archived) – findDirect's rule for every partner at once, in one
 * query over the owner's own memberships (members_member index), so a start stays cheap on a large database.
 */
function ownerPartners(s: Pick<RuntimeServices, 'db'>): Map<string, boolean> {
  const rows = s.db.all<{ id: string; listed: number }>(
    `SELECT m.member_id AS id, MAX(c.archived_at IS NULL) AS listed FROM members h
       JOIN conversations c ON c.id = h.conversation_id
       JOIN members m ON m.conversation_id = c.id AND m.member_id <> h.member_id AND m.left_at IS NULL
     WHERE h.member_id = ? AND h.left_at IS NULL AND json_extract(c.settings, '$.direct') = 1 AND json_extract(c.settings, '$.system') IS NULL
       AND ((json_extract(c.settings, '$.directPair[0]') = min(m.member_id, h.member_id) AND json_extract(c.settings, '$.directPair[1]') = max(m.member_id, h.member_id))
         OR (json_extract(c.settings, '$.directPair') IS NULL AND ${COUNT} = 2))
     GROUP BY m.member_id`,
    [HUMAN_ID],
  );
  return new Map(rows.map((row) => [row.id, row.listed === 1]));
}

/**
 * The first run's chat (main.ts, right after the seed makes the Manager): the person's 1:1 with the Manager, so the list is
 * not empty and onboarding.start finds it. The one 1:1 that is made without a first open or line. Never throws.
 */
export function firstDirect(s: Pick<FollowDeps, 'db' | 'chats' | 'org' | 'log' | 'numbers'>, agentId: string): string | undefined {
  try {
    return findOrCreateDirect(s, HUMAN_ID, agentId, { createdBy: HUMAN_ID });
  } catch (error) {
    s.log?.warn('first chat with the Manager not made', { agentId, error: String(error) });
    return undefined;
  }
}

/** The owner's default 1:1 with an archived agent leaves the list (archive: history kept; events as the person's own archive); returns whether it did. */
function hideDirect(s: Pick<DirectDeps, 'db' | 'chats' | 'numbers'>, agentId: string): boolean {
  const id = findDirect(s, HUMAN_ID, agentId);
  if (!id || s.chats.get(id)?.archivedAt !== undefined) return false;
  s.chats.archive(id);
  return true;
}

/** A restored agent's default 1:1 is back in the list – the same chat (findDirect), never a new one. */
function showDirect(s: Pick<DirectDeps, 'db' | 'chats' | 'numbers'>, agentId: string): void {
  const id = findDirect(s, HUMAN_ID, agentId);
  if (id && s.chats.get(id)?.archivedAt !== undefined) s.chats.unarchive(id);
}

/**
 * Keeps the owner's default 1:1 with an agent in step with its archive (main.ts, at start): at the start the 1:1 of every
 * archived agent that is still listed is archived (one query over the owner's chats), then an agent archived – or restored –
 * takes its chat out of the list – or back – right after the org announces it (agent.upserted; an agent not known to be
 * archived is skipped without a query, so status changes stay free). Right after, not inside: a microtask, so a change whose
 * transaction is rolled back moves nothing. It makes no chat – a hire and a restore only touch one that exists. Never throws:
 * a failure is logged. Returns the unsubscribe.
 */
export function keepArchivedDirects(s: FollowDeps): () => void {
  const hidden = new Set<string>();
  const queued = new Set<string>();
  let stopped = false;
  try {
    const have = ownerPartners(s);
    const archived = s.org.list({ includeArchived: true }).filter((agent) => agent.archivedAt);
    for (const agent of archived) hidden.add(agent.id);
    s.db.tx(() => { for (const agent of archived) if (have.get(agent.id)) hideDirect(s, agent.id); });
  } catch (error) {
    s.log?.warn('default chats of archived agents not hidden', { error: String(error) });
  }
  const follow = (agentId: string): void => {
    queued.delete(agentId);
    const agent = s.org.get(agentId);
    if (stopped || !agent) return;
    try {
      if (agent.archivedAt) {
        hidden.add(agentId);
        hideDirect(s, agentId);
      } else if (hidden.delete(agentId)) {
        showDirect(s, agentId); // restored: its chat comes back – found, never made anew
      }
    } catch (error) {
      s.log?.warn('default chat of the agent not kept in step', { agentId, error: String(error) });
    }
  };
  const off = s.bus.on('agent.upserted', (agent) => {
    if (queued.has(agent.id) || (!agent.archivedAt && !hidden.has(agent.id))) return;
    queued.add(agent.id);
    queueMicrotask(() => follow(agent.id));
  });
  return () => { stopped = true; off(); };
}
