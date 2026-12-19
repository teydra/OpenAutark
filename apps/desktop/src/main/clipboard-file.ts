// A text as a real file on the clipboard (the Context view's "Copy as file" and "Copy as JSON"), to paste into a folder, a mail or a chat.
// Electron's clipboard writes no file list, so Windows PowerShell 5.1 sets it (its Set-Clipboard takes a path). Other systems
// answer false and the page downloads the file instead. The file stays in the temp folder, as the clipboard only points at it;
// each copy has a folder of its own there, and a later copy removes those older than a day.
// Owns: that file and the one hidden run. Never: takes a path from the page – only a plain .txt or .json name.

import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from '../host/child-process.ts';
import { powershellEnv, powershellPath } from './broker-setup.ts';

const KEEP_MS = 24 * 60 * 60_000;

export interface ClipboardFileDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  temp: string;
  run(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void>;
}

/** Hidden, at most 20 s; a failure rejects. */
export const runHidden = (command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> => new Promise((resolve, reject) => {
  execFile(command, args, { windowsHide: true, timeout: 20_000, env }, (error) => { if (error) reject(error); else resolve(); });
});

export async function copyAsFile(name: string, text: string, deps: ClipboardFileDeps): Promise<boolean> {
  if (deps.platform !== 'win32') return false;
  const folder = path.join(deps.temp, 'autark-copied');
  await mkdir(folder, { recursive: true });
  for (const old of await readdir(folder)) {
    const copy = path.join(folder, old);
    try { if (Date.now() - (await stat(copy)).mtimeMs > KEEP_MS) await rm(copy, { recursive: true, force: true }); } catch { /* in use: the next copy removes it */ }
  }
  const file = path.join(await mkdtemp(path.join(folder, 'copy-')), name);
  await writeFile(file, text, 'utf8');
  try {
    // The path travels in the environment, so no character of it is read as script.
    await deps.run(powershellPath(deps.env), ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath $env:AUTARK_COPY_FILE"], { ...powershellEnv(deps.env), AUTARK_COPY_FILE: file });
    return true;
  } catch { return false; } // the page then downloads it
}
