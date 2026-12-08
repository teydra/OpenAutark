// Owns: detecting stale local file observations in the context ledger.
// File observations that are still in context must not masquerade as current after another writer changes the file.
// This is deliberately limited to calls with an explicit absolute local path; shell scripts and remote paths cannot be inferred safely.
import { statSync } from 'node:fs';
import { isAbsolute, normalize } from 'node:path';
import type { ContextLedger } from '../../contracts/ledger.ts';
import type { LedgerMark } from '../../../shared/model/context-ledger.ts';

// Filesystems may round mtime to a whole second. Do not condemn a read for that rounding.
const SLACK_MS = 1000;
const READS = new Set(['files.read', 'media.view', 'Read', 'read_file', 'view_image']);
const WRITES = new Set(['files.write', 'Write', 'Edit', 'MultiEdit', 'write_file']);

function pathOf(args: unknown): string | undefined {
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { return undefined; } }
  if (!args || typeof args !== 'object') return undefined;
  const a = args as Record<string, unknown>;
  const path = a.file_path ?? a.path ?? a.file;
  return typeof path === 'string' && isAbsolute(path) ? normalize(path) : undefined;
}

export function markStaleFileReads(ledger: ContextLedger, agentId: string, thread: string): number {
  const rows = new Map(ledger.items(agentId, thread).map(row => [row.itemId, row]));
  const reads = new Map<string, Array<{ id: string; at: number }>>();
  const touched = new Map<string, number>();
  // Inspect all retained observations; unrelated entries must not evict file reads.
  for (const entry of ledger.view(agentId, thread)) {
    const row = rows.get(entry.itemId), call = entry.call;
    if (!row || row.state !== 'keep' || row.nested || !call || call.ok === false) continue;
    if (!READS.has(call.name) && !WRITES.has(call.name)) continue;
    const path = pathOf(call.args);
    if (!path) continue;
    touched.set(path, Math.max(touched.get(path) ?? 0, row.createdAt));
    if (READS.has(call.name)) {
      const entries = reads.get(path) ?? [];
      entries.push({ id: row.itemId, at: row.createdAt });
      reads.set(path, entries);
    }
  }
  const marks: LedgerMark[] = [];
  // Bound filesystem checks by distinct paths, prioritising the newest reads.
  const newestReads = [...reads].sort((a, b) =>
    b[1].reduce((max, read) => Math.max(max, read.at), 0) - a[1].reduce((max, read) => Math.max(max, read.at), 0)
  ).slice(0, 200);
  for (const [path, entries] of newestReads) {
    let changed = false;
    let changedAt = '';
    try { const stat = statSync(path); changed = stat.mtimeMs > (touched.get(path) ?? 0) + SLACK_MS; changedAt = new Date(stat.mtimeMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }
    catch (error) { changed = (error as NodeJS.ErrnoException).code === 'ENOENT'; }
    if (!changed) continue;
    for (const { id } of entries) marks.push({ itemId: id, state: 'condensed', by: 'stale', reason: 'file changed since it was read', condensed: `The file ${path} has changed${changedAt ? ` at ${changedAt}` : ' or disappeared'} since this read. This old copy is out of date; open the file again before relying on it.` });
  }
  if (marks.length) ledger.mark(agentId, thread, marks);
  return marks.length;
}

/** Live fallback while a blocked rebuild still leaves the older copy in the session. */
export function pendingStaleNotice(ledger: ContextLedger | undefined, agentId: string, thread: string): string | undefined {
  const stale = ledger?.pendingStale?.(agentId, thread) ?? [];
  return stale.length ? `## Files changed since I read them\n${[...new Set(stale)].join('\n')}` : undefined;
}
