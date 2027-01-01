// A command that is nothing but a wait (`Start-Sleep 300`, `sleep 300`) is a timer its agent sets: in the background its end
// wakes it. As a process each one held a shell and on Windows its job broker, about 45 MB, and agents set them by the dozen –
// on 01.01.2027 23 stood at once on a PC with half a GB free. The app keeps that time itself and starts nothing; to everything
// around it the timer is a command that writes nothing and exits 0 (command.ts startCommand).
// Only the plain forms, where the shell would certainly do the same: anything else runs as before.
// Owns: which commands are a bare wait, and their timer. Never: changes what another command does.

import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import type { ShellSpawn } from './files.ts';

/** A longer one outlasts every command's time limit; it runs as before. */
const MOST_MS = 24 * 3600_000;
/** PowerShell: whole numbers only, its suffixes mean something else there (`5d` is the decimal 5, `5kb` is 5120). No `-ms`: Windows PowerShell 5.1 refuses it. */
const POWERSHELL = /^(?:start-sleep|sleep)(?:[ \t]+(-s|-seconds|-m|-milliseconds))?[ \t]+(\d+)$/i;
const SH = /^sleep[ \t]+(\d+(?:\.\d+)?)([smhd])?$/;
const UNIT_MS = { s: 1000, m: 60_000, h: 3600_000, d: 24 * 3600_000 };

/** How long `command` waits when that is all it does, in this PC's shell; else undefined. */
export function bareWaitMs(command: string, platform: NodeJS.Platform = process.platform): number | undefined {
  const text = command.trim();
  let ms: number;
  if (platform === 'win32') {
    const found = POWERSHELL.exec(text);
    if (!found) return undefined;
    ms = Number(found[2]) * (found[1]?.toLowerCase().startsWith('-m') ? 1 : 1000);
  } else {
    const found = SH.exec(text);
    // A unit is GNU's (and Android's) sleep; that of macOS is not counted on for it.
    if (!found || (found[2] && platform === 'darwin')) return undefined;
    ms = Number(found[1]) * UNIT_MS[(found[2] ?? 's') as keyof typeof UNIT_MS];
  }
  return ms <= MOST_MS ? ms : undefined;
}

const isFolder = (folder: string): boolean => { try { return statSync(folder).isDirectory(); } catch { return false; } };

/** The stand-in for the process of a bare wait, undefined for every other command – also with `env` (its values are resolved,
 *  and may be refused, at a spawn) or in a folder that is not there (the shell says so). No pid: there is nothing to watch. */
export function bareWait(input: { command: string; cwd: string; env?: Record<string, string> }, signal: AbortSignal): ReturnType<ShellSpawn> | undefined {
  const ms = Object.keys(input.env ?? {}).length ? undefined : bareWaitMs(input.command);
  if (ms === undefined || !isFolder(input.cwd)) return undefined;
  const child = new EventEmitter();
  const timer = setTimeout(() => child.emit('close', 0), ms);
  const kill = () => { clearTimeout(timer); return true; };
  signal.addEventListener('abort', kill, { once: true });
  return Object.assign(child, { stdout: null, stderr: null, kill });
}
