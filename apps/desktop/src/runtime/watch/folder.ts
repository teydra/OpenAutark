// 3.4.53 Watch, folder source: {folder: absolute path} fires when a file is added or changed at the folder's top level.
// fs.watch tells that something moved; after DEBOUNCE_MS of quiet the folder is listed and compared with what the watch
// last saw (name → size and mtime, kv 'watch' / 'folder:<watch key>', at most MAX_FILES), so a file that came while the PC was
// off still fires at the next start. Files still being written (.crdownload, .part, .tmp, ~$…) and hidden ones count only
// once they have their final name. The first listing only keeps it. File names reach the note quoted (untrusted).
// Vera's review: listing the folder is a read of it – the gate is asked for the watch's owner at creation (tasks-watch.ts)
// and before every listing, with waitFor.file's own need (waits/condition.ts fileNeed); while it is not open, no listing.
// Owns: listing a folder and the change. Never: reads a file's content, or looks below the top level.

import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { KvRepo } from '../store/kv.ts';
import type { SecurityService } from '../security/service.ts';
import { fileNeed } from '../waits/condition.ts';
import { UNTRUSTED, fireWatch, quoted, stillRuns, watchOf, type WatchDeps } from './fire.ts';
import { WATCH_NS } from './page.ts';

export const DEBOUNCE_MS = 3_000;
const MAX_FILES = 5_000;
const PARTIAL = /(\.(crdownload|part|partial|tmp|download|opdownload)$)|(^~\$)|(^\.)/i;

type Seen = Record<string, string>; // name → "size:mtime"

/** The folder's finished files now (top level). */
export async function listFolder(folder: string): Promise<Seen> {
  const out: Seen = {};
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || PARTIAL.test(entry.name)) continue;
    if (Object.keys(out).length >= MAX_FILES) break;
    try {
      const info = await stat(path.join(folder, entry.name));
      out[entry.name] = `${info.size}:${Math.floor(info.mtimeMs)}`;
    } catch { /* gone meanwhile */ }
  }
  return out;
}

/** The gate's answer now on `agentId` reading `folder`, without asking anyone – the need waitFor.file asks before each look. */
export function folderVerdict(security: SecurityService | undefined, agentId: string, folder: string): 'open' | 'ask' | 'closed' {
  if (!security) return 'open';
  try { return security.check({ agentId, ...fileNeed(folder), fingerprint: '' }); } catch { return 'closed'; }
}

/** Lists the watch's folder, compares, keeps what it saw and fires on added or changed files; skipped while the gate keeps the folder closed to its owner. */
export async function seeFolder(s: WatchDeps, id: string, folder: string, list: (folder: string) => Promise<Seen> = listFolder): Promise<void> {
  const watch = watchOf(s, id);
  if (!watch || folderVerdict(s.security, watch.ownerId, folder) !== 'open') {
    s.log?.info('watch: folder not open to its owner, not listed', { taskId: id });
    return;
  }
  const now = await list(folder);
  if (!stillRuns(s, watch)) return;
  const kv = new KvRepo(s.db);
  const key = `folder:${watch.key}`;
  const old = kv.get<Seen>(WATCH_NS, key);
  const keep = () => kv.set(WATCH_NS, key, now, s.clock.now());
  if (!old) return keep(); // the first listing only keeps it
  const added = Object.keys(now).filter((name) => !(name in old));
  const changed = Object.keys(now).filter((name) => name in old && old[name] !== now[name]);
  if (!added.length && !changed.length) return keep();
  const names = (list: string[]) => `${list.slice(0, 10).map((name) => quoted(name, 120)).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
  const parts = [added.length ? `added ${names(added)}` : '', changed.length ? `changed ${names(changed)}` : ''].filter(Boolean);
  s.db.tx(() => { // what it saw and the wake are kept together, or neither
    keep();
    fireWatch(s, id, `What changed in ${folder}: ${parts.join('; ')} ${UNTRUSTED}.`);
  });
}
