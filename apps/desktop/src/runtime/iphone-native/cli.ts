// One entrance to pymobiledevice3, as an independent command-line program.
// Owns: discovery, setup and developer commands. Never: another phone as a fallback or a public control server.
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { LAUNCH, run } from './process.ts';
import type { NativeHelper } from './install.ts';

export interface IphoneCandidate { udid: string; name: string; version: string }
export interface NativeCommands {
  list(signal?: AbortSignal): Promise<IphoneCandidate[]>;
  call(udid: string, args: string[], signal?: AbortSignal, ms?: number): Promise<unknown>;
  shot(udid: string, signal?: AbortSignal): Promise<Buffer>;
}
export const CORE = ['developer', 'core-device'];
export const validUdid = (s: string): boolean => /^[a-fA-F0-9-]{8,64}$/.test(s);

export class IphoneCli implements NativeCommands {
  private helper: NativeHelper;
  constructor(helper: NativeHelper) { this.helper = helper; }
  private async execute(args: string[], signal?: AbortSignal, ms?: number): Promise<string> {
    if (!this.helper.installed()) throw new WorkforceError('unavailable', 'Set up iPhone control in Settings → Devices on this PC first.');
    const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: this.helper.folder, TMP: this.helper.folder,
      USERPROFILE: this.helper.folder, HOME: this.helper.folder, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8', PYMOBILEDEVICE3_DEFAULT_FALLBACK: 'userspace' };
    return run(this.helper.python, ['-I', '-c', LAUNCH], { cwd: this.helper.folder, env, input: JSON.stringify(args), signal, ms });
  }
  async call(udid: string, args: string[], signal?: AbortSignal, ms?: number): Promise<unknown> {
    if (!validUdid(udid)) throw new WorkforceError('bad_request', 'The iPhone identifier is not valid.');
    const end = args.indexOf('--');
    const withDevice = end < 0 ? [...args, '--udid', udid] : [...args.slice(0, end), '--udid', udid, ...args.slice(end)];
    const out = await this.execute(withDevice, signal, ms);
    if (!out.trim()) return undefined;
    try { return JSON.parse(out); } catch { return undefined; } // setup commands can print non-JSON status; readers validate their own shape
  }
  async list(signal?: AbortSignal): Promise<IphoneCandidate[]> {
    const out: unknown = JSON.parse(await this.execute(['usbmux', 'list', '--simple'], signal));
    if (!Array.isArray(out)) throw new WorkforceError('unavailable', 'The iPhone helper returned an unreadable device list.');
    const rows: IphoneCandidate[] = [];
    for (const udid of [...new Set(out)].slice(0, 10)) {
      if (typeof udid !== 'string' || !validUdid(udid)) continue;
      // Do not choose the first of several phones. The person explicitly matches one to its Autark row.
      try {
        const info = await this.call(udid, ['lockdown', 'info'], signal) as Record<string, unknown>;
        if (typeof info.ProductType !== 'string' || !info.ProductType.startsWith('iPhone')) continue;
        rows.push({ udid, name: String(info.DeviceName ?? 'iPhone').slice(0, 100), version: String(info.ProductVersion ?? '') });
      } catch { if (signal?.aborted) signal.throwIfAborted(); rows.push({ udid, name: 'Unlock this phone and tap Trust', version: '' }); }
    }
    return rows;
  }
  async shot(udid: string, signal?: AbortSignal): Promise<Buffer> {
    const folder = await mkdtemp(path.join(this.helper.folder, 'shot-'));
    const file = path.join(folder, 'screen.png');
    try { await this.call(udid, [...CORE, 'screen-capture', 'screenshot', file], signal); return await readFile(file); }
    finally { await rm(folder, { recursive: true, force: true }); }
  }
}
