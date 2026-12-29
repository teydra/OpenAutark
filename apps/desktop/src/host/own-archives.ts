// Which .asar files this process opens as archives: only the app's own (29.12.2026). Inside Electron, Node's fs treats
// every path through an `.asar` as one into an archive. One lstat of somebody's built app – a scan of the company folder,
// a file list – opens its app.asar and keeps it open until the process ends: on Windows nobody can delete or replace that
// build meanwhile, and the scan sees a folder where a file lies. Electron's fs asks its `splitPath` for each path whether
// an archive is in it; here that answer is "no" outside the app's own resources folder, so any other .asar is the plain
// file it is, for every module's fs alike. `process.noAsar` is no way: the app reads its own code and texts from its archive.
// A thread (Worker) and a process of its own have their own fs and would call this themselves.
// Owns: that one answer. Never: imports electron; does anything outside Electron, or without the resources folder's path.

import { realpathSync } from 'node:fs';
import path from 'node:path';

/** What Electron's fs asks: the length of the path's part that is the archive; below 0: none (-1), or ask again with the path normalized (-2). */
interface AsarBinding { splitPath?: (file: string, strict: boolean) => number }
type ElectronProcess = NodeJS.Process & { resourcesPath?: string; _linkedBinding?: (name: string) => AsarBinding };

const fold = (file: string): string => process.platform === 'win32' ? file.toLowerCase() : file;

/** From here on this process opens only the app's own archives; true when that is in force. Called first by each entry. */
export function onlyOwnArchives(): boolean {
  const { resourcesPath, _linkedBinding: linked } = process as ElectronProcess;
  if (process.versions.electron === undefined || !resourcesPath || !linked) return false;
  let binding: AsarBinding;
  try { binding = linked.call(process, 'electron_common_asar'); } catch { return false; }
  const split = binding.splitPath;
  if (typeof split !== 'function') return false;
  // Its real path too: an app started through a link reads some of its files by it.
  const homes = [resourcesPath];
  try { homes.push(realpathSync(resourcesPath)); } catch { /* the plain one counts */ }
  const own = homes.map((dir) => fold(path.resolve(dir) + path.sep));
  binding.splitPath = (file, strict) => {
    const end = split(file, strict);
    if (end < 0) return end;
    const archive = fold(path.resolve(file.slice(0, end)));
    return own.some((dir) => archive.startsWith(dir)) ? end : -1;
  };
  return true;
}
