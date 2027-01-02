// What earlier opens (knowledge.open) say about a source, read from the tool calls the runs already keep – nothing is recorded for it.
// Two things: what the agent opened lately, and (3.1.34, 23.12.2026) what stood behind results that held: the tasks in which anyone
// here opened a source, and how many of them ended with a passed check or a person's own word. A task that only its agent calls
// done says nothing for a source and nothing against it but its place in the average. Each source is held against that average, so
// one opened in nearly every task gains nothing, and a few cases move it little. What it cannot see: work that comes with a check
// (code) ends proven more often than work that rarely does (a letter), so it may only decide between near equals on one question.
// Owns: those two readings and how an opened id is spelled as a hit's. Never: names a task, or what the ranking makes of it (search.ts).

import type { Db } from '../db/database.ts';
import { RUN_OF_AGENT } from '../store/runs.ts';
import { memoryId, type MemoryTree } from './memory-tree.ts';

/** How long an open counts as lately. */
export const OPENED_SPAN = 7 * 24 * 3600_000;
/** Older tasks were done with older texts. */
const PROVEN_SPAN = 90 * 24 * 3600_000;
/** So many average cases stand beside a source's own: one good end is mostly luck. */
const AVERAGE_CASES = 4;
/** The reading walks every open there is (10 µs each), so it holds for a while. */
const KEEP_MS = 10 * 60_000;

/** `lift`: 0 = no better than the average, 1 = always. `checked`: how many checked results it stood behind. */
export interface Proof { checked: number; lift: number }

/** The id a hit carries for what knowledge.open was asked: a bare skill name, a note by its path or colon path, an address; '' for none. */
function hitIdOf(tree: MemoryTree, args: string): string {
  let id = '', file = '';
  try {
    const asked = JSON.parse(args) as { id?: unknown; file?: unknown };
    id = String(asked.id ?? '').trim();
    file = typeof asked.file === 'string' ? asked.file.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\.md$/i, '') : '';
  } catch { return ''; } // a cut preview: no id
  if (!id) return '';
  const [prefix, ...rest] = id.split(':');
  if (prefix === 'note' || (prefix !== 'skill' && /\.md$/i.test(id) && !/^https?:/i.test(id))) {
    try { return `note:${memoryId(tree.fileRel(prefix === 'note' ? rest.join(':') : id))}`; } catch { return ''; } // outside the memory folder
  }
  return `${id.includes(':') ? id.replace(/^(skill:.+)\.md$/i, '$1') : `skill:${id}`}${file ? `/${file}` : ''}`;
}

/** Hit id → when the agent last opened it, this week. */
export function openedLately(db: Db, tree: MemoryTree, agentId: string, now: number): Map<string, number> {
  const opened = new Map<string, number>();
  for (const row of db.all<{ args: string; at: number }>(
    `SELECT json_extract(i.data, '$.args') AS args, MAX(i.created_at) AS at FROM runs r JOIN run_items i ON i.run_id = r.id
      WHERE ${RUN_OF_AGENT} AND r.started_at > ? AND i.kind = 'tool_call' AND i.name = 'knowledge.open' GROUP BY args`, [agentId, now - OPENED_SPAN])) {
    const id = hitIdOf(tree, row.args);
    if (id) opened.set(id, Math.max(row.at, opened.get(id) ?? 0));
  }
  return opened;
}

/** Hit id → how it stood behind checked results; a split part's opens count for the task its group worked on. */
export class ProvenSources {
  private readonly db: Db;
  private readonly tree: MemoryTree;
  private kept?: { at: number; proofs: Map<string, Proof> };

  constructor(db: Db, tree: MemoryTree) { this.db = db; this.tree = tree; }

  read(now: number): ReadonlyMap<string, Proof> {
    if (!this.kept || now - this.kept.at >= KEEP_MS || now < this.kept.at) this.kept = { at: now, proofs: this.count(now) };
    return this.kept.proofs;
  }

  private count(now: number): Map<string, Proof> {
    const held = new Map<string, boolean>(); // task → did its result hold
    const behind = new Map<string, Set<string>>(); // source → its tasks
    for (const row of this.db.all<{ args: string; task: string; held: number }>(
      `SELECT json_extract(i.data, '$.args') AS args, t.id AS task,
              t.status = 'done' AND COALESCE(CASE WHEN json_valid(t.result) THEN json_extract(t.result, '$.verification') END, '') IN ('verified', 'reported_by_human') AS held
         FROM run_items i JOIN runs r ON r.id = i.run_id
         LEFT JOIN splits s ON s.id = r.split_id LEFT JOIN split_groups g ON g.id = s.group_id
         JOIN tasks t ON t.id = COALESCE(r.task_id, g.task_id)
        WHERE i.kind = 'tool_call' AND i.name = 'knowledge.open' AND t.status IN ('done', 'dropped') AND t.completed_at > ?
        GROUP BY args, t.id`, [now - PROVEN_SPAN])) {
      const id = hitIdOf(this.tree, row.args);
      if (!id) continue;
      held.set(row.task, row.held === 1);
      if (!behind.has(id)) behind.set(id, new Set());
      behind.get(id)!.add(row.task);
    }
    const average = [...held.values()].filter(Boolean).length / (held.size || 1);
    const proofs = new Map<string, Proof>();
    for (const [id, tasks] of behind) {
      const checked = [...tasks].filter((task) => held.get(task)).length;
      const share = (checked + AVERAGE_CASES * average) / (tasks.size + AVERAGE_CASES);
      if (checked) proofs.set(id, { checked, lift: average < 1 ? Math.max(0, (share - average) / (1 - average)) : 0 });
    }
    return proofs;
  }
}
