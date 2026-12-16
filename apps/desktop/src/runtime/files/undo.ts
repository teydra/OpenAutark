// A way back after an overwrite (16.12.2026): before files.write replaces or appends to an existing file, keepOld copies
// it to <data>/undo/<taskId>/ – the first version per path, so an undo puts the file back as it was before the task first
// changed it. undoTask copies every kept version back (the files.undo tool and the task menu's "Undo file changes" alike).
// No copy, said in the write's answer: a call of no task, a file over 20 MB, a secret-looking name, a path in a kept
// folder (company data, plan logins, the app, browser profiles – delete-zones.ts; the workspaces stay covered). A task's
// folder older than 7 days goes when the next copy is made – no timer. A file the task newly made is not removed by undo.
// Native engine edits (Claude Code's or Codex's own tools) do not pass here and are not covered.
// Owns: <data>/undo. Never: copies a file it refuses, deletes outside <data>/undo.

import { createHash } from 'node:crypto';
import { appendFile, copyFile, constants, mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';

export const UNDO_MAX_BYTES = 20 * 1024 * 1024;
export const UNDO_KEEP_MS = 7 * 24 * 60 * 60_000;
const SECRET_NAME = /^(\.env(\..+)?|id_(rsa|ecdsa|ed25519)|.+\.(pem|key|pfx|p12))$/i;
const LIST = 'paths.tsv';

const taskDir = (data: string, taskId: string) => path.join(data, 'undo', taskId.replace(/[^\w.-]/g, '_'));

/** Removes task folders under <data>/undo last changed more than 7 days before `now`. */
export async function sweepUndo(data: string, now = Date.now()): Promise<void> {
  const root = path.join(data, 'undo');
  for (const name of await readdir(root).catch(() => [] as string[])) {
    const info = await stat(path.join(root, name)).catch(() => undefined);
    if (info && now - info.mtimeMs > UNDO_KEEP_MS) await rm(path.join(root, name), { recursive: true, force: true });
  }
}

/** Keeps the old version of `file` before a write; returns why none was kept (the write's answer says it), else undefined. */
export async function keepOld(data: string, taskId: string | undefined, file: string, refusal: string | undefined): Promise<string | undefined> {
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) return undefined; // a new file: nothing to keep
  const why = !taskId ? 'this call belongs to no task' : refusal ? refusal
    : SECRET_NAME.test(path.basename(file)) ? 'its name looks like a secret' : info.size > UNDO_MAX_BYTES ? 'it is over 20 MB' : undefined;
  if (why || !taskId) return `No undo copy of ${file}: ${why}.`;
  await sweepUndo(data).catch(() => undefined);
  const dir = taskDir(data, taskId);
  await mkdir(dir, { recursive: true });
  const key = process.platform === 'win32' ? await realpath(file).catch(() => path.resolve(file)) : path.resolve(file); // Windows: any spelling is one file
  const copy = createHash('sha256').update(key).digest('hex').slice(0, 24);
  try { await copyFile(file, path.join(dir, copy), constants.COPYFILE_EXCL); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return undefined; // the version before the task is kept already
    return `No undo copy of ${file}: ${(error as NodeJS.ErrnoException).code ?? 'copy failed'}.`;
  }
  await appendFile(path.join(dir, LIST), `${copy}\t${path.resolve(file)}\n`, 'utf8');
  return undefined;
}

/** Puts every kept version of the task back; one line per file. */
export async function undoTask(data: string, taskId: string): Promise<{ ok: boolean; text: string }> {
  const dir = taskDir(data, taskId);
  const rows = (await readFile(path.join(dir, LIST), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((row) => row.split('\t'));
  if (!rows.length) return { ok: true, text: 'No kept file versions for this task (nothing was overwritten through Autark\'s file tools, or they are older than 7 days).' };
  const lines = await Promise.all(rows.map(([copy, original]) => copyFile(path.join(dir, copy!), original!)
    .then(() => `RESTORED ${original}`, (error: NodeJS.ErrnoException) => `FAILED ${original} – ${error.code ?? 'error'}`)));
  return { ok: lines.every((line) => line.startsWith('RESTORED')), text: lines.join('\n') };
}
