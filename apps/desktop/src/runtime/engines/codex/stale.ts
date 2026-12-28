// Whether a Codex thread nothing resumes any more (agents/session-sweep.ts decides which) may really go: the same bar at the
// file as Claude Code's (engines/claude/stale.ts). A mark can be older than the file: a turn writes before its mark is
// renewed, and an app that ends in between leaves the old mark. So the rollout itself (rollout.ts) must be there, last
// written before `stale.before`, and its first line must name this thread and one of the caller's folders as its cwd.
// Only a complete search can establish absence. A read error or a detected login keeps the mark.
// Owns: that check. Never: deletes (CodexEngine.deleteSession does, over the app-server), reads a rollout beyond its first line.

import { promises as fsp, realpathSync } from 'node:fs';
import type { Account } from '../../../shared/model/providers.ts';
import { sameFolder } from '../shared.ts';
import type { StaleSession } from '../types.ts';
import { sweepRollout } from './rollout.ts';

/** The first line holds the thread's instructions and tools too (50 KB seen on 23.12.2026). */
const FIRST_LINE_MAX = 8 * 1024 * 1024;
const CHUNK = 128 * 1024;

const real = (dir: string): string => { try { return realpathSync(dir); } catch { return dir; } };

/** The folder a rollout's first line (session_meta) names for the thread `ref`; undefined when it does not say. */
async function cwdOf(handle: fsp.FileHandle, ref: string): Promise<string | undefined> {
  const parts: Buffer[] = [];
  for (let at = 0; at < FIRST_LINE_MAX;) {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(CHUNK), 0, CHUNK, at);
    if (!bytesRead) return undefined; // no whole line
    const end = buffer.subarray(0, bytesRead).indexOf(0x0a);
    parts.push(buffer.subarray(0, end < 0 ? bytesRead : end));
    if (end < 0) { at += bytesRead; continue; }
    const { type, payload } = JSON.parse(Buffer.concat(parts).toString('utf8')) as { type?: unknown; payload?: { id?: unknown; cwd?: unknown } };
    return type === 'session_meta' && payload?.id === ref && typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : undefined;
  }
  return undefined;
}

/** Whether the thread `ref` is as old as `stale` says, and belongs to its folders. The engine checks stale.free() before acting. `known`: the path its mark holds. */
export async function staleThread(account: Account, ref: string, stale: StaleSession, known: string | undefined): Promise<'delete' | 'kept' | 'missing'> {
  if (!account.home || account.detected) return 'kept';
  const file = await sweepRollout(account.home, ref, known, stale.rollouts);
  // A plan can move. A complete search proves absence here, not in an unknown original home.
  // Leave such a pending mark until the rollout turns up again or the mark expires (managed-path.ts).
  if (file === null) return known === undefined ? 'kept' : 'missing';
  if (!file) return 'kept';
  let handle: fsp.FileHandle | undefined;
  try {
    handle = await fsp.open(file, 'r');
    const cwd = await cwdOf(handle, ref);
    if (!cwd || (!stale.worktrees?.some((dir) => sameFolder(dir, cwd))
      && !stale.folders.some((dir) => sameFolder(dir, cwd) || sameFolder(real(dir), real(cwd))))) return 'kept';
    if ((await handle.stat()).mtimeMs >= stale.before) return 'kept';
  } catch {
    return 'kept';
  } finally { await handle?.close().catch(() => undefined); }
  return 'delete';
}
