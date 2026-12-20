// Start notice (23.10.2026; repair screen removed 20.12.2026, D2): what the window shows when the runtime could not start
// (repair/server.ts) – one line about why, no buttons. Data the update could not carry is no longer a reason: db/upgrade.ts
// keeps it aside (db/quarantine.ts) and the start goes on. What is left waits on the PC: the Linux keyring, the device
// key, free disk space, or a crash loop. The journal forgets the problem as soon as it is shown, so the next start tries
// again by itself (2#4: no screen that comes back on every start); a crash loop also starts again by itself after
// AUTO_RETRY_MS, at most twice an hour.
// Owns: that notice's state and the crash loop's own restart. Never: touches the data, restores or deletes anything.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { needsKeyring, type RepairState, type StartProblem } from '../../shared/model/repair.ts';
import type { Logger } from '../contracts.ts';
import type { Host } from '../host.ts';
import type { BootJournal } from './journal.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** Set only by the start-notice runtime (repair/server.ts): the start problem it shows. */
    repair?: RepairService;
  }
}

export interface RepairDeps {
  dataDir: string;
  version: string;
  host: Partial<Pick<Host, 'restart'>>;
  journal: BootJournal;
  /** The problem of this start. */
  problem?: StartProblem;
  now?: () => number;
  log?: Logger;
  /** A crash loop starts normally again by itself after this long (default 2 min; 0 = never). */
  autoRetryMs?: number;
}

/** 18.11.2026: a crash loop after a cold boot stood still for 1.5 h until someone pressed Retry. It now restarts by itself. */
export const AUTO_RETRY_MS = 120_000;
const AUTO_RETRY_MAX = 2;
const AUTO_RETRY_WINDOW_MS = 3_600_000;
const AUTO_RETRY_FILE = 'boot-auto-retry.json';

export class RepairService {
  private readonly deps: RepairDeps;

  constructor(deps: RepairDeps) {
    this.deps = deps;
    // The keyring check runs before the journal (boot.ts) and is asked anew on each start; every other problem is
    // forgotten now, so the person's next start (or the crash loop's own) tries again instead of showing this again.
    if (deps.problem && !needsKeyring(deps.problem.code)) deps.journal.clearRepair();
    if (deps.problem?.code === 'crash_loop' && (deps.autoRetryMs ?? AUTO_RETRY_MS) > 0) {
      const timer = setTimeout(() => { void this.autoRetry(); }, deps.autoRetryMs ?? AUTO_RETRY_MS);
      timer.unref?.();
    }
  }

  get active(): boolean { return this.deps.problem !== undefined; }

  state(): RepairState {
    return { active: this.active, ...(this.deps.problem ? { problem: this.deps.problem } : {}) };
  }

  /** The crash loop's own restart, when this hour has not used its two yet (boot-auto-retry.json: the times of the last ones). */
  private async autoRetry(): Promise<void> {
    const file = path.join(this.deps.dataDir, AUTO_RETRY_FILE);
    const now = (this.deps.now ?? Date.now)();
    let times: number[] = [];
    try { const read = JSON.parse(readFileSync(file, 'utf8')) as unknown; if (Array.isArray(read)) times = read.filter((n): n is number => typeof n === 'number'); } catch { /* none yet */ }
    times = times.filter((at) => now - at < AUTO_RETRY_WINDOW_MS);
    if (times.length >= AUTO_RETRY_MAX) { this.deps.log?.warn('start: crash loop stays (two automatic restarts in the last hour)', {}); return; }
    try { writeFileSync(file, `${JSON.stringify([...times, now])}\n`, { mode: 0o600 }); } catch { /* the restart still runs */ }
    this.deps.log?.info('start: automatic restart after a crash loop');
    try { await this.deps.host.restart?.(); } catch (error) { this.deps.log?.warn('start: automatic restart failed', { error: String(error) }); }
  }
}
