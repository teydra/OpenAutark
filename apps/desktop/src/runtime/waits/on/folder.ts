// A task's watch on a folder, {folder: absolute path}: a file was added or changed at its top level. The system says that something
// moved (fs.watch); after a moment of quiet the folder is listed and compared with what was last seen (name → size and time), so a
// file that came while the PC was off counts too. While nothing moved it is not listed again; an ear that broke is opened anew at
// the next minute, with a look. Files still being written (.crdownload, .part, .tmp, ~$…) and hidden ones count only once they
// have their final name. Listing is reading: the gate is asked for the owner when the watch is set (field.ts) and at each look.
// Owns: listing a folder and the change. Never: reads a file's content, or looks below the top level.

import { watch as fsWatch } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import type { SecurityService } from '../../security/service.ts';
import type { Eye, EyeOptions, Sight } from './eye.ts';
import { UNTRUSTED, quoted } from './words.ts';

const QUIET_MS = 3_000;
const MAX_FILES = 5_000;
const PARTIAL = /(\.(crdownload|part|partial|tmp|download|opdownload)$)|(^~\$)|(^\.)/i;

export type WatchFolder = (folder: string, onChange: () => void, onError: () => void) => { close(): void };
type Files = Record<string, string>; // name → "size:mtime"

const listen: WatchFolder = (folder, onChange, onError) => {
  const watcher = fsWatch(folder, { persistent: false }, () => onChange());
  watcher.on('error', () => { watcher.close(); onError(); });
  return watcher;
};

export function folderEye(s: RuntimeServices, folder: string, signal: AbortSignal, soon: () => void, options: EyeOptions): Eye {
  let [ear, timer, moved, listed]: [{ close(): void } | undefined, ReturnType<typeof setTimeout> | undefined, boolean, string | undefined] = [undefined, undefined, true, undefined];
  signal.addEventListener('abort', () => { clearTimeout(timer); try { ear?.close(); } catch { /* closed */ } }, { once: true });
  const onChange = () => {
    if (signal.aborted) return;
    clearTimeout(timer);
    timer = setTimeout(() => { moved = true; soon(); }, options.quietMs ?? QUIET_MS);
  };
  return async (wait) => {
    if (folderVerdict(s.security, wait.agentId, folder) !== 'open') return undefined;
    try {
      if (!ear) { ear = (options.watchFolder ?? listen)(folder, onChange, () => { ear = undefined; }); moved = true; }
      if (!moved && wait.value === listed) return undefined; // not the same: what was seen last could not be told, so it is looked at again
      moved = false;
      const now = await listFolder(folder);
      listed = JSON.stringify(now);
      return seeFolder(folder, wait.value, now, listed);
    } catch (error) { moved = true; return { failed: error instanceof Error ? error.message : String(error) }; }
  };
}

/** The folder's finished files now (top level). */
export async function listFolder(folder: string): Promise<Files> {
  const out: Files = {};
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

/** The gate's answer now on `agentId` reading `folder`, without asking anyone. */
export function folderVerdict(security: SecurityService | undefined, agentId: string, folder: string): 'open' | 'ask' | 'closed' {
  if (!security) return 'open';
  try { return security.check({ agentId, capability: 'read', path: folder.trim(), fingerprint: '' }); } catch { return 'closed'; }
}

function seeFolder(folder: string, kept: string | undefined, now: Files, value: string): Sight {
  if (kept === undefined) return { value }; // the first look only keeps it
  const old = JSON.parse(kept) as Files;
  const added = Object.keys(now).filter((name) => !(name in old));
  const changed = Object.keys(now).filter((name) => name in old && old[name] !== now[name]);
  if (!added.length && !changed.length) return { value };
  const names = (list: string[]) => `${list.slice(0, 10).map((name) => quoted(name, 120)).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
  const parts = [added.length ? `added ${names(added)}` : '', changed.length ? `changed ${names(changed)}` : ''].filter(Boolean);
  return { value, came: [`What changed in ${folder}: ${parts.join('; ')} ${UNTRUSTED}.`] };
}
