// Repository for `agents`.
// Owns: SQL and row↔Agent mapping (JSON columns: avatar, skills, model_policy; the old `variant`, `budget`,
// `based_on`, `status_note` and – Schlank 26.11.2026, SYSTEM.md is the agent's instructions – `instructions` columns
// stay in the table, unread and unwritten – a new row takes their defaults). `status` is only the person's pause: any
// other value an older version left (its per-step 'working', 'waiting', 'error') reads as 'idle' – whether an agent works
// is never stored (it works while it has a running run, chat/live.ts).
// F-52: an agent's manager may be a person of the organisation – stored in person_manager_id
// (manager_id references agents), both read as Agent.managerId. Which column: isHumanActor, the one split
// (shared/model/people.ts) – the identity rebuild merges both columns into one users reference.
// F14: the list with archived agents leaves out those that left no trace (listWithArchived).
// Umzug 21.11.2026: `homes` (migration 113, a JSON list of PC ids, default '[]') reads as Agent.homes – absent when empty.
// Never: validation, org rules or events (org/service.ts).

import { json, toJson, type Db, type Row } from '../db/database.ts';
import type { Agent } from '../../shared/model/org.ts';
import { compact, nul, opt, optNumber } from './rows.ts';
import { isHumanActor } from '../../shared/model/people.ts';

function toAgent(row: Row): Agent {
  return compact({
    id: String(row.id),
    name: String(row.name),
    role: String(row.role ?? ''),
    avatar: json<Agent['avatar']>(row.avatar, { kind: 'initials', value: '?', color: 0 }),
    spaceId: opt<string>(row.space_id),
    managerId: opt<string>(row.person_manager_id) ?? opt<string>(row.manager_id), // F-52: a person, else an agent
    team: opt<string>(row.team),
    mode: String(row.mode),
    skills: json<string[]>(row.skills, []),
    modelPolicy: json<Agent['modelPolicy']>(row.model_policy, {}),
    deviceId: opt<string>(row.device_id),
    homes: homesOf(row.homes),
    status: row.status === 'paused' ? 'paused' : 'idle',
    template: opt<string>(row.template),
    voice: opt<string>(row.voice),
    createdBy: String(row.created_by),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    archivedAt: optNumber(row.archived_at),
  });
}

const COLUMNS = `id, name, role, avatar, space_id, manager_id, team, mode, skills, model_policy,
  device_id, status, template, created_by, created_at, updated_at, archived_at, voice, homes`;

/** The stored list of PC ids; undefined when it is empty or unreadable. */
function homesOf(value: unknown): string[] | undefined {
  const list = json<unknown>(value, []);
  const ids = Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  return ids.length ? ids : undefined;
}

export class AgentRepo {
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  list(includeArchived = false): Agent[] {
    const where = includeArchived ? '' : 'WHERE archived_at IS NULL';
    return this.db.all(`SELECT * FROM agents ${where} ORDER BY created_at, rowid`).map(toAgent);
  }

  /**
   * F14: the active agents and the archived ones that left a trace here – a run, a chat, a task given to or made by
   * them. An archived agent without any (a first-run Manager retired at link-up, a hire undone at once) stays out.
   */
  listWithArchived(): Agent[] {
    return this.db.all(
      `SELECT * FROM agents a WHERE a.archived_at IS NULL
         OR EXISTS (SELECT 1 FROM runs r WHERE r.agent_id = a.id)
         OR EXISTS (SELECT 1 FROM members m WHERE m.member_id = a.id)
         OR EXISTS (SELECT 1 FROM tasks t WHERE t.assignee_id = a.id OR t.created_by = a.id)
       ORDER BY a.created_at, a.rowid`,
    ).map(toAgent);
  }

  get(id: string): Agent | undefined {
    const row = this.db.get('SELECT * FROM agents WHERE id = ?', [id]);
    return row ? toAgent(row) : undefined;
  }

  /** Total rows including archived ones (seed check). */
  count(): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM agents')?.n ?? 0);
  }

  /** Direct reports (not archived). */
  reports(managerId: string): Agent[] {
    return this.db.all('SELECT * FROM agents WHERE manager_id = ? AND archived_at IS NULL ORDER BY created_at, rowid', [managerId]).map(toAgent);
  }

  /**
   * Inserts or fully replaces the row. Einfach-Runde 2 point 1: a manager in any person form (isHumanActor – 'human',
   * 'owner' on an employee's PC, 'per_…') goes to person_manager_id; only an agent goes to manager_id, which references
   * agents(id) – 'owner' there failed the foreign key on every save of such an agent (1,158 warnings in one company).
   */
  save(agent: Agent): void {
    const toPerson = isHumanActor(agent.managerId);
    this.db.tx(() => {
      this.saveRow({ ...agent, managerId: toPerson ? undefined : agent.managerId });
      this.db.run('UPDATE agents SET person_manager_id = ? WHERE id = ?', [toPerson ? agent.managerId! : null, agent.id]);
    });
  }

  private saveRow(agent: Agent): void {
    this.db.run(
      `INSERT INTO agents (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, avatar = excluded.avatar,
         space_id = excluded.space_id, manager_id = excluded.manager_id, team = excluded.team,
         mode = excluded.mode, skills = excluded.skills,
         model_policy = excluded.model_policy,
         device_id = excluded.device_id, status = excluded.status,
         template = excluded.template, updated_at = excluded.updated_at, archived_at = excluded.archived_at,
         voice = excluded.voice, homes = excluded.homes`,
      [
        agent.id, agent.name, agent.role, toJson(agent.avatar), nul(agent.spaceId), nul(agent.managerId), nul(agent.team),
        agent.mode, toJson(agent.skills), toJson(agent.modelPolicy),
        nul(agent.deviceId), agent.status, nul(agent.template),
        agent.createdBy, agent.createdAt, agent.updatedAt, nul(agent.archivedAt), nul(agent.voice), toJson(agent.homes ?? []),
      ],
    );
  }
}
