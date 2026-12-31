// The rollout files of Codex threads nothing resumes any more (agents/session-sweep.ts decides which) go here, as Claude Code's
// transcripts do (engines/claude/stale.ts). Codex's own thread/delete reads the first line of every rollout of the login, twice:
// 7.7 s for one thread among 1,500 files (0.180.0, 31.12.2026), and it needs a server, so a login without turns kept its files
// for good. One look at all of them serves a whole sweep. It covers every Codex home of this app on this PC: when a plan moves
// to another login, its older rollouts stay behind in the first one.
// A file goes only when its first line names this thread and one of the caller's folders, it was last written before
// `stale.before`, and no other rollout reads its history (`history_base`, a fork). Like Codex, a file without a readable first
// line counts as no fork. Whatever leaves a doubt about the list itself (a folder or file that cannot be read) throws.
// Owns: that look and the deletion of the file. Never: Codex's own records of the thread (CodexEngine.deleteSession).

import { createReadStream, promises as fsp, realpathSync } from 'node:fs';
import * as path from 'node:path';
import { pipeline } from 'node:stream';
import { createZstdDecompress } from 'node:zlib';
import { sameFolder } from '../shared.ts';
import type { StaleSession } from '../types.ts';

/** The first line holds the thread's instructions and tools too (50 KB seen on 23.12.2026). */
const FIRST_LINE_MAX = 8 * 1024 * 1024;
const CHUNK = 128 * 1024;
const READERS = 8;
/** Codex may pack a rollout it has not used for long (.zst). */
const NAME = /^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-([\w-]+)\.jsonl(?:\.zst)?$/;

const real = (dir: string): string => { try { return realpathSync(dir); } catch { return dir; } };
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** What one look found: each thread's files with the folder their first line names, and the threads other rollouts read. */
export interface Rollouts { files: Map<string, { file: string; cwd?: string }[]>; bases: Set<string> }

interface Meta { id?: unknown; cwd?: unknown; history_base?: { thread_id?: unknown } | null }

/** The session_meta of a rollout's first line; undefined when it holds none. */
async function metaOf(file: string): Promise<Meta | undefined> {
  const raw = createReadStream(file, { highWaterMark: CHUNK });
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of (file.endsWith('.zst') ? pipeline(raw, createZstdDecompress(), () => undefined) : raw) as AsyncIterable<Buffer>) {
      const end = chunk.indexOf(0x0a);
      parts.push(end < 0 ? chunk : chunk.subarray(0, end));
      if (end >= 0) {
        const { type, payload } = JSON.parse(Buffer.concat(parts).toString('utf8')) as { type?: unknown; payload?: Meta };
        return type === 'session_meta' ? payload : undefined;
      }
      if ((size += chunk.length) > FIRST_LINE_MAX) return undefined;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).syscall && !missing(error)) throw error; // a fork may hide behind it
  } finally { raw.destroy(); }
  return undefined;
}

/** The entries of `dir`; none when it is not there. A link whose target is offline looks missing too, but not to lstat. */
async function entries(dir: string) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch (error) {
    if (missing(error) && await fsp.lstat(dir).then(() => false, missing)) return [];
    throw error;
  }
}

/** Every rollout in the Codex homes below `stores` (<store>/<account>). */
export async function readRollouts(stores: readonly string[]): Promise<Rollouts> {
  const dirs = (await Promise.all(stores.map(async (store) => (await entries(store)).filter((home) => !home.isFile()) // a login can be a link
    .flatMap((home) => ['sessions', 'archived_sessions'].map((name) => path.join(store, home.name, name)))))).flat();
  const found: { id: string; file: string }[] = [];
  for (let dir = dirs.pop(); dir !== undefined; dir = dirs.pop()) {
    for (const entry of await entries(dir)) {
      if (entry.isDirectory()) dirs.push(path.join(dir, entry.name));
      const id = NAME.exec(entry.name)?.[1];
      if (id && entry.isFile()) found.push({ id, file: path.join(dir, entry.name) });
    }
  }
  const rollouts: Rollouts = { files: new Map(), bases: new Set() };
  await Promise.all(Array.from({ length: READERS }, async () => {
    for (let next = found.pop(); next; next = found.pop()) {
      const { id, file } = next;
      const meta = await metaOf(file);
      const base = meta?.history_base?.thread_id;
      if (typeof base === 'string' && base !== id) rollouts.bases.add(base);
      const cwd = meta?.id === id && typeof meta.cwd === 'string' && meta.cwd ? meta.cwd : undefined;
      rollouts.files.set(id, [...rollouts.files.get(id) ?? [], { file, cwd }]);
    }
  }));
  return rollouts;
}

const belongs = (cwd: string, stale: StaleSession): boolean => stale.worktrees?.some((dir) => sameFolder(dir, cwd)) === true
  || stale.folders.some((dir) => sameFolder(dir, cwd) || sameFolder(real(dir), real(cwd)));

/** Deletes the files of the thread `ref`: the bytes that went (0: there were none), undefined when one stays. */
export async function dropRollouts(rollouts: Rollouts, ref: string, stale: StaleSession): Promise<number | undefined> {
  if (rollouts.bases.has(ref)) return undefined;
  let bytes = 0;
  let stays = false;
  for (const { file, cwd } of rollouts.files.get(ref) ?? []) {
    if (!cwd || !belongs(cwd, stale)) { stays = true; continue; }
    try {
      const { mtimeMs, size } = await fsp.stat(file);
      if (mtimeMs >= stale.before || !stale.free()) { stays = true; continue; }
      await fsp.unlink(file);
      bytes += size;
    } catch (error) { if (!missing(error)) throw error; }
  }
  return stays ? undefined : bytes;
}
