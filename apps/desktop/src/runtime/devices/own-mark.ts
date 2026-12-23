// This PC's own device mark (2.1.163, 22.12.2026; shared/company/about.ts markOf): what the system gives the machine, with
// its name and Autark's data folder – so an app set up again on the same PC is recognised, while two system users, two data
// folders, or a machine copied from another one and renamed stay two devices. Read from Windows' MachineGuid with the board's
// own id (a disk copied to another PC carries the first along, not the second), Linux' machine-id or macOS' platform UUID; a
// PC that gives none has no mark and is never taken for another.
// Owns: reading it. Never: keeps it or sends it as read (devices/marks.ts hashes it with the company's key).

import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import type { AppInfo } from '../../shared/api/host-bridge.ts';
import { markOf } from '../../shared/company/index.ts';
import { execFile } from '../../host/child-process.ts';

export interface OwnMarkDeps {
  platform?: NodeJS.Platform;
  hostname?: () => string;
  /** A system program's output ('' when it fails). */
  run?(file: string, args: string[]): Promise<string>;
  read?(file: string): Promise<string>;
}

const output = (file: string, args: string[]) => new Promise<string>((resolve) => {
  execFile(file, args, { encoding: 'utf8', timeout: 5000 }, (error, stdout) => resolve(error ? '' : String(stdout)));
});

/** The machine's own id, as its system keeps it; undefined: it gives none. */
async function machineId(deps: OwnMarkDeps): Promise<string | undefined> {
  const { platform = process.platform, run = output, read = (file: string) => readFile(file, 'utf8') } = deps;
  if (platform === 'win32') {
    const reg = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'); // never a PATH lookup
    const value = async (key: string, name: string) => new RegExp(`${name}\\s+REG_SZ\\s+\\{?([0-9a-f-]{32,})`, 'i').exec(await run(reg, ['query', key, '/v', name, '/reg:64']))?.[1];
    const [installed, board] = await Promise.all([value('HKLM\\SOFTWARE\\Microsoft\\Cryptography', 'MachineGuid'), value('HKLM\\SYSTEM\\HardwareConfig', 'LastConfig')]);
    return installed && board && `${installed}|${board}`;
  }
  if (platform === 'darwin') return /"IOPlatformUUID"\s*=\s*"([0-9A-F-]{32,})"/i.exec(await run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))?.[1];
  return /^[0-9a-f]{32}$/m.exec(await read('/etc/machine-id').catch(() => ''))?.[0];
}

/** This PC's mark for an app with this data folder (the first one, whichever company runs), or undefined. */
export async function ownMark(app: Pick<AppInfo, 'dataDir' | 'companies'>, deps: OwnMarkDeps = {}): Promise<string | undefined> {
  const id = await machineId(deps);
  if (!id) return undefined;
  const { platform = process.platform, hostname = os.hostname } = deps;
  const folder = app.companies?.first ?? app.dataDir;
  return markOf('pc', [id.toLowerCase(), hostname().toLowerCase(), platform === 'win32' ? folder.toLowerCase() : folder].join('|'));
}
