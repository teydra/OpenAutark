// What an adb command needs before it can run: the adb program on this PC, and the one phone a step means.
// Owns: where adb is (PATH and common folders through the CLI finder, then the Android SDK and winget locations of adb-args.ts), whether
// it was there at the last look, and the phone picked from adb's list, with what to do where there is none or more than one.
// Never: runs adb.

import { existsSync } from 'node:fs';
import os from 'node:os';
import type { CliId, Executable } from '../accounts/executables.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { sdkCandidates } from './adb-args.ts';
import type { PhoneDevice } from './uiautomator.ts';

export interface AdbFindDeps {
  /** The CLI finder (PATH and common dirs); SDK locations are checked here as well. */
  finder?: { find(id: CliId, options?: { force?: boolean }): Promise<Executable | null> };
  /** In the runtime on a phone: what to say where adb is missing (adb-here.ts). There a list starts no server. */
  missing?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  exists?: (file: string) => boolean;
  home?: string;
}

export class AdbProgram {
  /** adb was found on this PC at the last look. */
  found = false;
  private readonly deps: AdbFindDeps;
  private looked: Promise<string | undefined> | undefined;

  constructor(deps: AdbFindDeps) { this.deps = deps; }

  /** Where adb is; `fresh`: also a moment after the last look found none (the finder keeps that for a minute). */
  path(fresh = false): Promise<string | undefined> {
    if (fresh) this.looked = undefined;
    this.looked ??= (async () => {
      try {
        const found = await this.deps.finder?.find('adb' as string as CliId, fresh ? { force: true } : undefined); // the finder's lookup is generic over the name
        if (found) { this.found = true; return found.command; }
      } catch { /* fall through to SDK paths */ }
      const exists = this.deps.exists ?? ((file: string) => { try { return existsSync(file); } catch { return false; } });
      const candidates = sdkCandidates(this.deps.env ?? process.env, this.deps.platform ?? process.platform, this.deps.home ?? os.homedir());
      const hit = candidates.find((file) => exists(file));
      this.found = Boolean(hit);
      if (!hit) this.looked = undefined; // look again next time (the person may install it meanwhile)
      return hit;
    })();
    return this.looked;
  }

  /** The same, or what to do where there is none. */
  async needed(): Promise<string> {
    const adb = await this.path();
    if (adb) return adb;
    throw new WorkforceError('unavailable', this.deps.missing ?? 'adb (Android platform tools) is not installed on this PC. Install "Android SDK Platform-Tools" (winget install Google.PlatformTools – knowledge.open devices/adb) and put adb on the PATH.');
  }
}

/** The phone a step means: the named one, or the only one that is ready. */
export function pickAdbDevice(devices: PhoneDevice[], serial?: string): PhoneDevice {
  if (serial) {
    const device = devices.find((candidate) => candidate.serial === serial);
    if (!device) throw new WorkforceError('not_found', `Phone ${serial} is not connected. Connected: ${devices.map((d) => d.serial).join(', ') || 'none'}.`);
    return ready(device);
  }
  const usable = devices.filter((device) => device.state === 'device');
  if (usable.length === 1) return usable[0];
  if (usable.length > 1) throw new WorkforceError('conflict', `Several phones are connected (${usable.map((d) => `${d.serial}${d.model ? ` ${d.model}` : ''}`).join(', ')}); pass one as device.`);
  if (devices.length) return ready(devices[0]);
  throw new WorkforceError('unavailable', 'No Android phone is connected over ADB. Pair one with wireless debugging (phone.pair, knowledge.open devices/adb), or connect it by USB with USB debugging on.');
}

function ready(device: PhoneDevice): PhoneDevice {
  if (device.state === 'device') return device;
  if (device.state === 'unauthorized') throw new WorkforceError('unavailable', `Phone ${device.serial} has not allowed this PC yet: unlock it and accept the debugging prompt.`);
  throw new WorkforceError('unavailable', `Phone ${device.serial} is ${device.state}. Reconnect it (wireless debugging ports change after a restart).`);
}
