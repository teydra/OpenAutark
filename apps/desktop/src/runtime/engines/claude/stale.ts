// Deletes one Claude Code session nothing resumes any more (agents/session-sweep.ts decides which): its transcript
// <home>/projects/<folder>/<id>.jsonl and the folder <id>/ beside it, where Claude Code keeps the session's sub-agent
// transcripts and long tool results. The CLI has no command for one session, only for a whole home (purge.ts).
// It goes only from the project folders of the folders the caller names – a home holds other companies' sessions too –, only
// under a session id, only when the file was last written before `stale.before`, and only while nothing needs it at that moment.
// deleteLeft clears a folder that only Autark's own one-shot calls run in (cloud/claude/cli.ts): there every old session goes.
// Owns: those checks and the deletion. Never: reads a transcript, lists another project folder's files.

import { realpathSync } from 'node:fs';
import * as path from 'node:path';
import type { StaleSession } from '../types.ts';
import { findTranscript, type FileOps } from './files.ts';

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Claude Code shortens a longer project folder name to this many characters and adds a hash. */
const NAME_MAX = 200;

/** The name Claude Code gives the project folder of `cwd` (every character but a letter or digit becomes "-"). */
export const projectFolder = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

// The same frozen list for all the marks of one sweep. Match exact project names only for
// historical worktrees: do not expand old paths through a new link or guess at a truncated name.
const historical = new WeakMap<readonly string[], Set<string>>();
function recorded(dirs: readonly string[] | undefined): Set<string> | undefined {
  if (!dirs?.length) return undefined;
  let names = historical.get(dirs);
  if (!names) {
    names = new Set(dirs.map((dir) => projectFolder(dir).toLowerCase()).filter((name) => name.length <= NAME_MAX));
    if (Object.isFrozen(dirs)) historical.set(dirs, names);
  }
  return names;
}

function belongs(folder: string, cwds: readonly string[]): boolean {
  const name = folder.toLowerCase(); // Windows: the drive letter comes in both cases
  return cwds.some((cwd) => {
    const own = projectFolder(cwd).toLowerCase();
    return own.length > NAME_MAX ? name.startsWith(`${own.slice(0, NAME_MAX)}-`) : name === own;
  });
}

/** `dir` without links in it; as it is when it is not there. */
export const real = (dir: string): string => { try { return realpathSync(dir); } catch { return dir; } };

/** 'kept': it lies elsewhere, was written since, or is needed (`needed`: a fork that has not started reads it). */
export async function deleteStale(files: FileOps, home: string, ref: string, stale: StaleSession, needed: () => boolean): Promise<'deleted' | 'missing' | 'kept'> {
  if (!SESSION_ID.test(ref)) return 'kept';
  const cwds = [...new Set(stale.folders.flatMap((dir) => [dir, real(dir)]))];
  const projects = path.join(home, 'projects');
  const worktrees = recorded(stale.worktrees);
  const found: string[] = [];
  for (const folder of await files.folders(projects, 'sweep')) {
    const file = path.join(projects, folder, `${ref}.jsonl`);
    if ((worktrees?.has(folder.toLowerCase()) || belongs(folder, cwds)) && (await files.size(file, 'sweep')) !== undefined) found.push(file);
  }
  if (!found.length) return (await findTranscript(files, home, ref, 'sweep')) ? 'kept' : 'missing';
  for (const file of found) {
    const at = await files.changedAt(file, 'sweep');
    if (at === undefined || at >= stale.before || needed() || !stale.free()) return 'kept';
    await files.rmDir(file.slice(0, -'.jsonl'.length)); // first: a transcript that stays is found again by the next sweep
    await files.rm(file);
  }
  return 'deleted';
}

/** Deletes every session of `cwd`, a folder no person and no agent works in, that was last written before `before`. A name that
 *  Claude Code had to shorten may stand for another folder too, so nothing goes there. What is held open now goes the next time.
 *  The result says how many went, and how many were held. */
export async function deleteLeft(files: FileOps, home: string, cwd: string, before: number): Promise<{ gone: number; held: number }> {
  const done = { gone: 0, held: 0 };
  if (!path.isAbsolute(cwd)) return done; // an empty one would mean the folder Autark itself runs in
  const own = [cwd, real(cwd)].map((dir) => projectFolder(dir).toLowerCase()).filter((name) => name.length <= NAME_MAX);
  const projects = path.join(home, 'projects');
  for (const folder of await files.folders(projects)) {
    if (!own.includes(folder.toLowerCase())) continue;
    for (const name of (await files.files(path.join(projects, folder))).filter((one) => one.endsWith('.jsonl') && SESSION_ID.test(one.slice(0, -'.jsonl'.length)))) {
      const file = path.join(projects, folder, name);
      const at = await files.changedAt(file);
      if (at === undefined || at >= before) continue;
      try { await files.rmDir(file.slice(0, -'.jsonl'.length)); await files.rm(file); done.gone += 1; } catch { done.held += 1; }
    }
  }
  return done;
}
