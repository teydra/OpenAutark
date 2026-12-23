// The saved runs as the search sees them (2.1.133): the answers of every agent's newest finished runs in one word index in memory,
// and for one agent the hits among its own and its teammates' runs, each named as whose it is, split parts marked as parts.
// Owns: that index, and what a run is called and answered. Never: decides whose run may be read (acl.ts runReach), ranks runs against
// other sources (search.ts) or shows a run whole (run-text.ts).

import { setImmediate } from 'node:timers/promises';
import type { Db } from '../db/database.ts';
import type { SearchHit } from '../../shared/model/knowledge.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { runReach, type RunPlace } from './acl.ts';
import { WordIndex } from './words.ts';

/** Runs indexed at most, the newest of all agents. An older one is still found by the note its range got (tagger.ts), which opens
 *  with its turns. */
const RUNS_MAX = 6000;
/** Runs read and indexed in one go: about 40 ms; the first search of a session has them all to read. */
const RUNS_BATCH = 100;

export interface SavedRun extends RunPlace { id: string; ended_at: number; model: string | null }

/** The text of a turn's final answer. */
export function answerOf(db: Db, runId: string): string {
  return db.all<{ data: string }>(`SELECT data FROM run_items WHERE run_id = ? AND kind = 'note' AND name = 'Answer' ORDER BY seq`, [runId])
    .map((row) => { try { return String((JSON.parse(row.data) as { text?: unknown }).text ?? ''); } catch { return ''; } }).join('');
}

/** What a split part's turn was: "part 2 "title" of <goal>". */
export function partOf(db: Db, splitId: string): string | undefined {
  const row = db.get<{ idx: number; title: string; goal: string }>('SELECT s.idx, s.title, g.goal FROM splits s JOIN split_groups g ON g.id = s.group_id WHERE s.id = ?', [splitId]);
  return row && `part ${row.idx} "${row.title}" of the split "${excerpt(row.goal, 80)}"`;
}

/** What a hit and an opened run call it; `whose` as runReach says it. */
export function runName(db: Db, run: RunPlace, whose: string): string {
  const part = run.split_id ? partOf(db, run.split_id) : undefined;
  if (whose === 'mine') return part ?? 'my earlier answer';
  return part ? `${whose}'s ${part}` : `${whose}'s earlier answer`;
}

export class SavedRuns {
  private readonly db: Db;
  /** Every agent's answers; who may find which is decided per search (hits). */
  private readonly index = new WordIndex();

  constructor(db: Db) { this.db = db; }

  /** The finished runs that gave an answer, newest first, with the index holding exactly them. Called one at a time (search.ts
   *  afterWalk). A database that cannot be read gives none: the other sources still answer. */
  async refresh(): Promise<SavedRun[]> {
    try {
      const runs = this.db.all<SavedRun>(
        `SELECT r.id, r.agent_id, r.conversation_id, r.task_id, r.split_id, r.ended_at, r.model FROM runs r WHERE r.ended_at IS NOT NULL
           AND EXISTS (SELECT 1 FROM run_items i WHERE i.run_id = r.id AND i.kind = 'note' AND i.name = 'Answer')
         ORDER BY r.started_at DESC LIMIT ?`, [RUNS_MAX]);
      const docs = runs.map((run) => ({
        id: run.id, version: String(run.ended_at),
        text: () => ({ title: (run.split_id && partOf(this.db, run.split_id)) || '', description: '', body: answerOf(this.db, run.id) }),
      }));
      while (!this.index.sync(docs, RUNS_BATCH)) await setImmediate();
      return runs;
    } catch { return []; }
  }

  /** The saved answers `agentId` may read among `runs` (refresh), best first, the best scored 1; `teammate`: what a colleague's
   *  score counts, `lineChars`: the hit's line at most. */
  hits(query: string, limit: number, agentId: string, runs: SavedRun[], { teammate, lineChars }: { teammate: number; lineChars: number }): SearchHit[] {
    const byId = new Map(runs.map((run) => [run.id, run]));
    const whose = runReach(this.db, agentId);
    const found = this.index.search(query, limit, (id) => { const run = byId.get(id); return !!run && whose(run) !== undefined; },
      (id, score) => (byId.get(id)!.agent_id === agentId ? score : score * teammate));
    return found.map(({ id, score }) => {
      const run = byId.get(id)!;
      return {
        id: `turn:${id}`, kind: 'turn' as const, title: `${runName(this.db, run, whose(run)!)}${run.model ? ` · ${run.model}` : ''}`,
        line: excerpt(answerOf(this.db, id), lineChars, query), when: run.ended_at, score: score / (found[0].score || 1),
      };
    });
  }
}
