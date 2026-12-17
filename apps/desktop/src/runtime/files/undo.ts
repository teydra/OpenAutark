// A way back after an overwrite (16.12.2026): before files.write or files.edit changes an existing file, writeKeeping
// copies it to <data>/undo/<taskId>/ – the first version per path, listed once the file changed, so an undo puts it back
// as it was before the task first changed it. undoTask copies every listed version back (files.undo and the task menu).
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

/** A copy still to be listed: `fresh` when this call made it, `before` = the file as it was then. */
type Pending = { list: string; row: string; copy: string; fresh: boolean; before: { size: number; mtimeMs: number } };

/** Copies the old version of `file`: the copy still to be listed, why none was kept, or nothing (a new file, or listed already). */
async function keepOld(data: string, taskId: string | undefined, file: string, refusal: string | undefined): Promise<Pending | string | undefined> {
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile()) return undefined; // a new file: nothing to keep
  const why = !taskId ? 'this call belongs to no task' : refusal ? refusal
    : SECRET_NAME.test(path.basename(file)) ? 'its name looks like a secret' : info.size > UNDO_MAX_BYTES ? 'it is over 20 MB' : undefined;
  if (why || !taskId) return `No undo copy of ${file}: ${why}.`;
  await sweepUndo(data).catch(() => undefined);
  const dir = taskDir(data, taskId);
  await mkdir(dir, { recursive: true });
  const key = process.platform === 'win32' ? await realpath(file).catch(() => path.resolve(file)) : path.resolve(file); // Windows: any spelling is one file
  const name = createHash('sha256').update(key).digest('hex').slice(0, 24);
  const list = path.join(dir, LIST), copy = path.join(dir, name);
  let fresh = true;
  try { await copyFile(file, copy, constants.COPYFILE_EXCL); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return `No undo copy of ${file}: ${(error as NodeJS.ErrnoException).code ?? 'copy failed'}.`;
    // A copy without its row (the list could not be written) restores nothing yet: listed below, still the first version.
    if ((await readFile(list, 'utf8').catch(() => '')).includes(`${name}\t`)) return undefined;
    fresh = false;
  }
  return { list, row: `${name}\t${path.resolve(file)}\n`, copy, fresh, before: info };
}

/**
 * Runs `write` with the old version of `file` kept first. The copy is listed for undo only once the file changed, so a
 * failed write never brings back an older text over a later one. Returns why there is no undo (the write's answer says it).
 */
export async function writeKeeping(data: string, taskId: string | undefined, file: string, refusal: () => string | undefined, write: () => Promise<void>): Promise<string | undefined> {
  let kept: Pending | string | undefined;
  try { kept = await keepOld(data, taskId, file, refusal()); } catch (error) { kept = `No undo copy of ${file}: ${String(error)}.`; }
  const list = async () => typeof kept !== 'object' ? kept
    : appendFile(kept.list, kept.row, 'utf8').then(() => undefined, (error: NodeJS.ErrnoException) => `No undo copy of ${file}: ${error.code ?? 'error'}.`);
  try { await write(); } catch (error) {
    if (typeof kept === 'object') {
      const now = await stat(file).catch(() => undefined);
      if (now?.size !== kept.before.size || now.mtimeMs !== kept.before.mtimeMs) await list(); // broke off half way
      else if (kept.fresh) await rm(kept.copy, { force: true }).catch(() => undefined);
    }
    throw error;
  }
  return list();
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
