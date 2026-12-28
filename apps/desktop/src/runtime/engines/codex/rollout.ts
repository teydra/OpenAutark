// Where a Codex thread's native history lies (0.3.19, the managed-shell mark, engines/managed-path.ts): Codex writes each
// thread's rollout as <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<timestamp>-<thread id>.jsonl and appends to that one file on
// every later turn, resume and injection (seen on disk with codex-cli 0.167.0-alpha.3.2). A path the mark already holds is
// taken again only while it still lies under that home's sessions folder, bears the thread id in its name and exists;
// without a known path the day folders are searched newest first.
// Owns: finding a thread's rollout file. Never: reads a rollout's content (the mark hashes its tail, stale.ts reads its first line), or the home's login files.

import type { StaleSession } from '../types.ts';
import { promises as fsp } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';

const name = (threadId: string) => (file: string) => file.startsWith('rollout-') && file.endsWith(`-${threadId}.jsonl`);
const newestFirst = (entries: string[]) => entries.filter((entry) => /^\d+$/.test(entry)).sort((a, b) => Number(b) - Number(a));
const valid = (threadId: string) => /^[\w-]+$/.test(threadId);
function expected(root: string, known: string, threadId: string): boolean {
  const inside = path.relative(root, path.resolve(known));
  return !!inside && !inside.startsWith('..') && !path.isAbsolute(inside) && name(threadId)(path.basename(known));
}

async function search(root: string, threadId: string, list: (dir: string) => Promise<string[]>): Promise<string | undefined> {
  const matches = name(threadId);
  for (const year of newestFirst(await list(root))) {
    for (const month of newestFirst(await list(path.join(root, year)))) {
      for (const day of newestFirst(await list(path.join(root, year, month)))) {
        const dir = path.join(root, year, month, day);
        const file = (await list(dir)).find(matches);
        if (file) return path.join(dir, file);
      }
    }
  }
  return undefined;
}

/** The rollout of `threadId` in this CODEX_HOME (undefined: the env's, else ~/.codex), or undefined when there is none. */
export async function codexRollout(home: string | undefined, threadId: string, known?: string): Promise<string | undefined> {
  if (!valid(threadId)) return undefined;
  const root = path.resolve(home ?? process.env.CODEX_HOME ?? path.join(homedir(), '.codex'), 'sessions');
  if (known) {
    return expected(root, known, threadId) && (await fsp.stat(known).then((stat) => stat.isFile(), () => false)) ? path.resolve(known) : undefined;
  }
  return search(root, threadId, (dir) => fsp.readdir(dir).catch(() => [] as string[]));
}

/** For the sweep only: null proves absence, undefined means keep. Never delete at a different path than the mark's. */
export async function sweepRollout(home: string, threadId: string, known?: string, cache?: StaleSession['rollouts']): Promise<string | null | undefined> {
  if (!valid(threadId)) return undefined;
  const root = path.resolve(home, 'sessions');
  try {
    if (known !== undefined) {
      if (!expected(root, known, threadId)) return undefined;
      try {
        return (await fsp.stat(known)).isFile() ? path.resolve(known) : undefined;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
      }
    }
    // Hundreds of pending marks can be from a previous login folder. Don't re-read every day for each one.
    // A cached miss can only defer the mark. On a hit, search again from scratch before checking the file.
    if (known === undefined && cache) {
      const possible = await search(root, threadId, async (dir) => {
        const seen = cache.directories.get(dir);
        if (seen) return seen;
        const entries = await fsp.readdir(dir);
        if (entries.length < cache.remaining) {
          cache.remaining -= entries.length + 1;
          cache.directories.set(dir, entries);
        }
        return entries;
      });
      if (!possible) return undefined;
    }
    // Even an absent known path might mean the rollout moved. A partial search proves nothing.
    const found = await search(root, threadId, (dir) => fsp.readdir(dir));
    if (!found) return null;
    return known === undefined ? found : undefined;
  } catch (error) {
    const { code, path: failed } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' && failed === root && await fsp.stat(home).then((stat) => stat.isDirectory(), () => false)) {
      // An offline junction looks missing to readdir, but not to lstat.
      if (await fsp.lstat(root).then(() => false, (err) => err.code === 'ENOENT')) return null;
    }
    return undefined;
  }
}
