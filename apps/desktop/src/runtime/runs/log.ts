// An agent's activity log, read from the run journal: its latest turns with every item (`splits`: its splits' runs too –
// the agents.log tool; the agent's page shows them under the parent's "Split" line instead), as one page (shared/api/methods-log.ts AgentLogPage). Nothing is written for it: every turn is journaled anyway
// (runs/journal.ts), so the log is there for everyone who looks – the person on the agent's page (agents.log RPC, rpc/handlers/runs.ts) and any
// agent (the agents.log tool). A page holds whole turns, as many as fit about MAX_ITEMS items (at least one).
// `hides`: turns in these chats or from other private places are left out and the page fills up with older ones (another CEO's own chat, rpc/actor.ts).
// Owns: the paging. Never: writes, decides who may see what (the callers do), or reshapes items.

import type { Db } from '../db/database.ts';
import type { AgentLogPage } from '../../shared/api/methods-log.ts';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import { RunItemRepo, RunRepo } from '../store/runs.ts';

const MAX_RUNS = 15;
const MAX_ITEMS = 400;
/** How many turns are read at once behind the first page, where turns are left out. */
const FURTHER = 200;

interface LogOptions {
  before?: number; maxRuns?: number; maxItems?: number; splits?: boolean; hides?: (conversationId: string | undefined, run: Run) => boolean;
}

/** The latest `count` turns (or some more), newest first; those `hides` leaves out do not count. */
export function latestTurns(db: Db, agentId: string, count: number, options: Pick<LogOptions, 'before' | 'splits' | 'hides'> = {}): Run[] {
  const { hides } = options;
  const runs = new RunRepo(db);
  const listed: Run[] = [];
  for (let before = options.before, size = count; ; size = FURTHER) {
    const page = runs.listByAgent(agentId, size, { topLevel: options.splits !== true, ...(before === undefined ? {} : { before }) });
    listed.push(...(hides ? page.filter((run) => !hides(run.conversationId, run)) : page));
    if (!hides || listed.length >= count || page.length < size) return listed;
    before = page[page.length - 1].startedAt;
  }
}

/** The turns before `before` (absent: the latest), oldest first, with their items. */
export function readAgentLog(db: Db, agentId: string, options: LogOptions = {}): AgentLogPage {
  const maxRuns = options.maxRuns ?? MAX_RUNS;
  const maxItems = options.maxItems ?? MAX_ITEMS;
  const listed = latestTurns(db, agentId, maxRuns + 1, options);
  const itemsRepo = new RunItemRepo(db);
  const runs = [];
  const parts: RunItem[][] = [];
  let count = 0;
  for (const run of listed.slice(0, maxRuns)) {
    const own = itemsRepo.list(run.id);
    if (runs.length && count + own.length > maxItems) break;
    runs.push(run);
    parts.push(own);
    count += own.length;
  }
  const more = runs.length < listed.length;
  const oldest = runs[runs.length - 1]?.startedAt;
  return { runs: runs.reverse(), items: parts.reverse().flat(), ...(more && oldest !== undefined ? { before: oldest } : {}) };
}
