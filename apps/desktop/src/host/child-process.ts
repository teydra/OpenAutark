// Owns: Node subprocess starts without an extra Windows console; preserves caller stdio, IPC and detachment. On a device that lets
// an app start no program (inside-process.ts) a shell line runs in a thread and every other start ends like a missing program.
// Never: chooses commands or controls windows an app intentionally opens.

import { execFile as nodeExecFile, execFileSync as nodeExecFileSync, spawn as nodeSpawn, spawnSync as nodeSpawnSync } from 'node:child_process';
import type { ExecFileOptions, ExecFileSyncOptions, SpawnOptions, SpawnSyncOptions } from 'node:child_process';
import { isInside, missingProgram, spawnInside } from './inside-process.ts';
export type { ChildProcess, SpawnOptions, SpawnSyncOptions } from 'node:child_process';

// The adapters keep Node's overload return types (notably string vs Buffer and the stdio streams).
// Force the flag after spreading so a caller cannot accidentally re-enable a console.
const hidden = <T extends object>(options?: T) => ({ ...options, windowsHide: true as const });

export const spawn = ((file: string, args?: readonly string[] | SpawnOptions, options?: SpawnOptions) => {
  if (isInside()) return Array.isArray(args) ? spawnInside(file, args, options) : spawnInside(file, [], args as SpawnOptions | undefined);
  return Array.isArray(args) ? nodeSpawn(file, args, hidden(options)) : nodeSpawn(file, hidden(args));
}) as typeof nodeSpawn;

export const spawnSync = ((file: string, args?: readonly string[] | SpawnSyncOptions, options?: SpawnSyncOptions) => {
  if (isInside()) return { pid: 0, output: [], stdout: '', stderr: '', status: null, signal: null, error: missingProgram('spawnSync', file) };
  return Array.isArray(args) ? nodeSpawnSync(file, args, hidden(options)) : nodeSpawnSync(file, hidden(args));
}) as typeof nodeSpawnSync;

export const execFileSync = ((file: string, args?: readonly string[] | ExecFileSyncOptions, options?: ExecFileSyncOptions) => {
  if (isInside()) throw missingProgram('spawnSync', file);
  return Array.isArray(args) ? nodeExecFileSync(file, args, hidden(options)) : nodeExecFileSync(file, hidden(args));
}) as typeof nodeExecFileSync;

type ExecCallback = (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void;

export const execFile = ((
  file: string,
  args?: readonly string[] | ExecFileOptions | ExecCallback | null,
  options?: ExecFileOptions | ExecCallback | null,
  callback?: ExecCallback | null,
) => {
  const withArgs = Array.isArray(args);
  const settings = withArgs ? options : args;
  const done = typeof settings === 'function' ? settings : typeof options === 'function' ? options : callback;
  if (isInside()) return spawnInside(file, withArgs ? args : []).on('error', (error) => { done?.(error, '', ''); });
  return nodeExecFile(file, withArgs ? args : [], hidden(typeof settings === 'function' || settings === null ? undefined : settings), done ?? undefined);
}) as typeof nodeExecFile;

// A known GUI executable (Autark or Chrome/Edge) already has no console. Do not send SW_HIDE to its first app window.
export function spawnDesktopApp(file: string, args: readonly string[], options: SpawnOptions) {
  if (isInside()) return spawnInside(file, args, { ...options, shell: false });
  return nodeSpawn(file, args, { ...options, windowsHide: false, shell: false });
}
