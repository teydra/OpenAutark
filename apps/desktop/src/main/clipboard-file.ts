// A text as a real file on the clipboard (the Context view's "Copy as file"), to paste into a folder, a mail or a chat.
// Electron's clipboard writes no file list, so Windows PowerShell 5.1 sets it (its Set-Clipboard takes a path). Other systems
// answer false and the page downloads the file instead. The file stays in the temp folder: the clipboard only points at it.
// Owns: that file and the one hidden run. Never: takes a path from the page – only a plain .txt name.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from '../host/child-process.ts';
import { powershellEnv, powershellPath } from './broker-setup.ts';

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
  const file = path.join(folder, name);
  await mkdir(folder, { recursive: true });
  await writeFile(file, text, 'utf8');
  try {
    // The path travels in the environment, so no character of it is read as script.
    await deps.run(powershellPath(deps.env), ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath $env:AUTARK_COPY_FILE"], { ...powershellEnv(deps.env), AUTARK_COPY_FILE: file });
    return true;
  } catch { return false; } // the page then downloads it
}
