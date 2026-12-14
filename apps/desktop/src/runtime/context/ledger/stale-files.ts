// Owns: detecting stale local file observations in the context ledger.
// File observations that are still in context must not masquerade as current after another writer changes the file:
// that copy is set aside in place. A changed folder leaves a file's copy exact, so it is kept, and the turn gets one
// line per changed folder (a newer copy may stand under a new name).
// One rule for file and folder: with a recorded version, any difference is a change; without one (rows from before
// versions were recorded, or a stat that has not landed), a modification after the row's own time is.
import { stat } from 'node:fs/promises';
import { basename, dirname, normalize } from 'node:path';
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
export async function markStaleFileReads(ledger: ContextLedger, agentId: string, thread: string, log?: Pick<Logger, 'warn'>, timezone?: string): Promise<{ marked: number; unchecked: number; folders?: string }> {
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
  const at = (ms: number | undefined): string => {
    if (ms === undefined) return '';
    try { return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(ms)); } catch { return ''; }
  };
  const later = (v: FileVersion | null | undefined): string => v ? ` at ${at(v.mtimeMs)}` : '';
  // The text stands where the old result stood (or in the live notice), so it says first that the read did return the content: a model that
  // reads only a warning there concludes it never saw the file and "corrects" answers that were right then (S3 live test).
  const mark = (itemId: string, reason: string, condensed: string) =>
    marks.push({ itemId, state: 'condensed', by: 'stale', reason, condensed });
  const folders = new Map<string, { path: string; at?: FileVersion; files: Map<string, string> }>();
  const listedNow = new Set<string>();
  for (const { itemId, readAt, seen } of reads) {
    const current = now.get(key(seen.path));
    const folderKey = key(dirname(seen.path));
    if (expired && !seen.changedDuringRead && (!done.has(key(seen.path)) || (seen.kind === 'read' && !done.has(folderKey)))) unchecked++;
    // A listing is a view of the folder itself; only proven own writes can advance its baseline.
    const recorded = seen.kind === 'list' ? seen.version && baseline.get(itemId)?.version : seen.version;
    const what = seen.kind === 'list' ? 'listing' : 'content';
    if (seen.changedDuringRead) {
      mark(itemId, 'file changed while it was read',
        `I read ${seen.path} on ${at(readAt)}, but it changed while I read it, so that ${what} may be mixed. I open it again before relying on it.`);
    } else if (current === null || (seen.kind === 'list' && baseline.get(itemId)?.dirty) || (current && changed(recorded, current, readAt))) {
      mark(itemId, 'file changed since it was read',
        `I read ${seen.path} on ${at(readAt)} and that read returned its ${what}; what I said from it was right for that version. ` +
        (current === null
          ? `It was removed or renamed afterwards, so that ${what} is out of date. I check the folder for it before relying on it.`
          : `It changed afterwards${later(current)}, so that ${what} is out of date. I open it again before relying on it.`));
    } else if (seen.kind === 'list') listedNow.add(key(seen.path));
    else {
      // A changed folder leaves this copy exact: the read keeps its content, and the folder gets one line (a newer file may stand beside it).
      const folderNow = now.get(folderKey);
      if (baseline.get(itemId)?.dirty || (folderNow && changed(seen.parentVersion && baseline.get(itemId)?.version, folderNow, readAt))) {
        const folder = folders.get(folderKey) ?? { path: dirname(seen.path), at: folderNow ?? undefined, files: new Map<string, string>() };
        folder.files.set(itemId, basename(seen.path));
        folders.set(folderKey, folder);
      }
    }
  }
  const marked = marks.length ? ledger.mark(agentId, thread, marks) ?? marks.length : 0;
  // Folder notices also come from the pre-stat snapshot. A newer hide must
  // not put a filename back in the turn even when no stale mark was written.
  const visible = new Set(folders.size ? ledger.items(agentId, thread, { fields: 'versions' })
    .filter(row => !row.nested && row.state === 'keep').map(row => row.itemId) : []);
  const lines: string[] = [];
  for (const [folderKey, folder] of folders) {
    if (listedNow.has(folderKey)) continue;
    const files = [...new Set([...folder.files].flatMap(([id, name]) => visible.has(id) ? [name] : []))];
    if (!files.length) continue;
    lines.push(`- ${folder.path} changed${later(folder.at)}: a file was added, removed or renamed. My copies of ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''} are still exactly what those files say, but a newer file may stand beside them – before I answer anything that rests on them, I list the folder.`);
  }
  return { marked, unchecked, folders: lines.length ? `## Folders changed since I read files in them\n${lines.join('\n')}` : undefined };
}

/** Live fallback while a blocked rebuild still leaves the older copy in the session. */
export function pendingStaleNotice(ledger: ContextLedger | undefined, agentId: string, thread: string, since?: number): string | undefined {
  const stale = ledger?.pendingStale?.(agentId, thread, since) ?? [];
  return stale.length ? `## Files changed since I read them\n${[...new Set(stale)].join('\n')}` : undefined;
}
