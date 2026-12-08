// Owns: detecting stale local file observations in the context ledger.
// File observations that are still in context must not masquerade as current after another writer changes the file,
// or changes its folder (a newer copy may stand under a new name).
// One rule for file and folder: with a recorded version, any difference is a change; without one (rows from before
// versions were recorded, or a stat that has not landed), a modification after the row's own time is.
import { stat } from 'node:fs/promises';
import { dirname, normalize } from 'node:path';
import type { Logger } from '../../contracts.ts';
import type { ContextLedger } from '../../contracts/ledger.ts';
import type { FileVersion, LedgerMark } from '../../../shared/model/context-ledger.ts';

const BUDGET_MS = 200;
const WORKERS = 8;

const same = (a: FileVersion, b: FileVersion): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
const changed = (recorded: FileVersion | undefined, current: FileVersion, readAt: number): boolean =>
  recorded ? !same(recorded, current) : Math.max(current.mtimeMs, current.ctimeMs) > readAt;
const key = (path: string): string => process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path);

// Paths a timed-out check did not finish, per agent and thread: they go first next turn.
const unfinished = new Map<string, string[]>();

/** Checks are bounded by concurrency and wall time; inaccessible or unchecked paths are not called stale. */
export async function markStaleFileReads(ledger: ContextLedger, agentId: string, thread: string, log?: Pick<Logger, 'warn'>, timezone?: string): Promise<{ marked: number; unchecked: number }> {
  const started = Date.now();
  const rows = ledger.items(agentId, thread, { fields: 'versions' });
  const unrecorded = new Map(ledger.fileCalls?.(agentId, thread).map(call => [call.itemId, call.observation]));
  // Walk backwards through own writes. A write advances the baseline only if
  // its pre-write folder is exactly the folder the older observation saw.
  const baseline = new Map<string, { version?: FileVersion; dirty: boolean }>();
  const writes = new Map<string, { before: FileVersion; after: FileVersion; dirty: boolean }>();
  for (const { itemId, fileObservation: seen } of [...rows].reverse()) {
    if (!seen) continue;
    const folder = key(seen.kind === 'list' ? seen.path : dirname(seen.path));
    const own = seen.kind === 'list' ? seen.version : seen.parentVersion;
    const later = writes.get(folder);
    const dirty = !!later && (!own || !same(own, later.before) || later.dirty);
    baseline.set(itemId, { version: later && !dirty ? later.after : own, dirty });
    if (seen.kind === 'write') {
      if (seen.parentBefore && seen.parentVersion) {
        writes.set(folder, { before: seen.parentBefore, after: later && !dirty ? later.after : seen.parentVersion, dirty });
      } else if (later && seen.parentVersion) {
        writes.set(folder, { before: seen.parentVersion, after: later.after, dirty: true });
      } else {
        writes.delete(folder); // unknown write cannot advance the baseline
      }
    }
  }
  const reads = rows.flatMap(({ itemId, state, nested, createdAt, fileObservation }) => {
    const seen = fileObservation ?? unrecorded.get(itemId);
    return state === 'keep' && !nested && seen && seen.kind !== 'write' ? [{ itemId, readAt: createdAt, seen }] : [];
  }).reverse();

  const paths = new Map<string, string>();
  const want = (path: string) => paths.set(key(path), path);
  for (const { seen } of reads) {
    if (seen.changedDuringRead) continue;
    want(seen.path);
    if (seen.kind === 'read') want(dirname(seen.path));
  }

  // null: gone. No entry: unknown (inaccessible, or the budget ran out).
  const now = new Map<string, FileVersion | null>();
  const scope = `${agentId}\n${thread}`;
  const queue = [...new Set([...(unfinished.get(scope) ?? []).filter(k => paths.has(k)), ...paths.keys()])];
  const done = new Set<string>();
  let next = 0, expired = Date.now() - started >= BUDGET_MS;
  async function worker(): Promise<void> {
    while (!expired && next < queue.length) {
      const k = queue[next++];
      let found: FileVersion | null | undefined;
      try {
        found = await stat(paths.get(k)!);
      } catch (error) {
        if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) found = null;
      }
      if (expired) return; // a late answer changes nothing: the path is asked again next turn
      done.add(k);
      if (found !== undefined) now.set(k, found);
    }
  }
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(Array.from({ length: WORKERS }, worker)),
    new Promise<void>(resolve => { timer = setTimeout(() => { expired = true; resolve(); }, Math.max(0, BUDGET_MS - (Date.now() - started))); }),
  ]);
  clearTimeout(timer);
  if (done.size < queue.length) {
    // Go on where this check stopped. Nothing answered at all: hung paths hold every worker, so start behind them.
    unfinished.set(scope, done.size ? queue.filter(k => !done.has(k)) : queue.slice(next));
    log?.warn(`stale check timed out after ${Date.now() - started} ms, ${done.size} of ${queue.length} checked`);
  } else unfinished.delete(scope);

  const marks: LedgerMark[] = [];
  let unchecked = 0;
  const time = (v: FileVersion | null | undefined): string => {
    if (!v) return '';
    try { return ' (' + new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(v.mtimeMs)) + ')'; } catch { return ''; }
  };
  const mark = (itemId: string, reason: string, condensed: string) =>
    marks.push({ itemId, state: 'condensed', by: 'stale', reason, condensed });
  for (const { itemId, readAt, seen } of reads) {
    const current = now.get(key(seen.path));
    const folderKey = key(dirname(seen.path));
    if (expired && !seen.changedDuringRead && (!done.has(key(seen.path)) || (seen.kind === 'read' && !done.has(folderKey)))) unchecked++;
    // A listing is a view of the folder itself; only proven own writes can advance its baseline.
    const recorded = seen.kind === 'list' ? seen.version && baseline.get(itemId)?.version : seen.version;
    if (seen.changedDuringRead || current === null || (seen.kind === 'list' && baseline.get(itemId)?.dirty) || (current && changed(recorded, current, readAt))) {
      mark(itemId, 'file changed since it was read',
        `The file or folder ${seen.path} has changed or disappeared${time(current)} since this observation. This old copy is out of date; open it again before relying on it.`);
    } else if (seen.kind === 'read') { // on its own: the folder may have answered in a turn the file did not
      const folderNow = now.get(key(dirname(seen.path)));
      if (baseline.get(itemId)?.dirty || (folderNow && changed(seen.parentVersion && baseline.get(itemId)?.version, folderNow, readAt))) {
        mark(itemId, 'folder changed since the file was read',
          `The folder of ${seen.path} has changed${time(folderNow)} since this observation: something was added, removed or renamed, so this copy may be out of date. List the folder and open the right file again before relying on it.`);
      }
    }
  }
  if (marks.length) ledger.mark(agentId, thread, marks);
  return { marked: marks.length, unchecked };
}

/** Live fallback while a blocked rebuild still leaves the older copy in the session. */
export function pendingStaleNotice(ledger: ContextLedger | undefined, agentId: string, thread: string, since?: number): string | undefined {
  const stale = ledger?.pendingStale?.(agentId, thread, since) ?? [];
  return stale.length ? `## Files changed since I read them\n${[...new Set(stale)].join('\n')}` : undefined;
}
