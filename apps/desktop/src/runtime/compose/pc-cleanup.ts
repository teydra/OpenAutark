// Wires the regular cleaning of the PC (system/pc-cleanup.ts) to this company's services (19.12.2026).
// Owns: where its readings, its small model, its state file and its list come from. Never: decides when or what to close.

import os from 'node:os';
import path from 'node:path';
import { securityOf } from '../../shared/model/system.ts';
import { otherPrograms, roomOf } from '../computer/programs.ts';
import type { ComputerService } from '../computer/service.ts';
import type { RuntimeServices } from '../contracts.ts';
import { realTimers } from '../flow/timers.ts';
import { clearLeftovers } from '../system/own-leftovers.ts';
import { judgement, noteClosing, PcCleanup } from '../system/pc-cleanup.ts';
import { MEMORY_FOLDER } from '../system/pc-memory.ts';
import { hideConsoleTasks, noteTo, realPowershell, SWEEP_MS } from '../system/hidden-tasks.ts';

let lastTaskSweep = -Infinity; // one sweep per runtime and SWEEP_MS (5A3)

/** An agent that used this PC's windows less than this ago may still need them. */
const AGENT_REST_MS = 10 * 60_000;

const hideRealTasks = (note: string): Promise<string[]> => hideConsoleTasks({ powershell: realPowershell, user: os.userInfo().username, note: noteTo(note) });

/** `hideTasks` changes this PC's real scheduled tasks; a test gives its own. */
export function createPcCleanup(s: RuntimeServices, computer: ComputerService, hideTasks: (note: string) => Promise<string[]> = hideRealTasks): PcCleanup {
  const redact = (text: string) => s.secrets.redact(text);
  const companies = s.host.app.companies;
  const cleanup = new PcCleanup({
    timers: realTimers,
    now: () => s.clock.now(),
    allowed: () => computer.platform === 'win32' && s.settings.get().preferences.closeUnused !== false && securityOf(s.settings.get()).mode === 'trust' && s.decisions.available(),
    idleMs: async () => await s.host.idleSeconds() * 1000,
    agentAtWork: () => {
      const now = computer.activity.current();
      return now.active || s.clock.now() - now.at < AGENT_REST_MS || computer.lease.current() !== undefined;
    },
    room: () => roomOf(s, computer),
    programs: (signal) => otherPrograms(s, computer, signal),
    judge: async (program, signal) => {
      const answer = await s.decisions.decide({ ...judgement(program, redact), signal }).catch(() => undefined);
      if (!answer || (answer.choice === undefined && !answer.none)) return undefined; // a timeout, or no model
      return answer.outcome === 'choice' && answer.choice === 'close';
    },
    close: (program, signal) => computer.programs().close(program, signal),
    leftovers: async () => {
      const cleared = await clearLeftovers({ temp: s.paths.temp, os: os.tmpdir(), data: s.paths.data }, s.clock.now());
      if (cleared.files) s.log.info('own leftover files removed', { ...cleared });
      if (computer.platform === 'win32' && s.clock.now() - lastTaskSweep >= SWEEP_MS) { // 5A3: agents' scheduled jobs without a console window
        lastTaskSweep = s.clock.now();
        const hidden = await hideTasks(path.join(s.paths.logs, 'hidden-tasks.md'));
        if (hidden.length) s.log.info('scheduled tasks now run without a console window', { tasks: hidden });
      }
    },
    stateFile: companies ? path.join(companies.dir, MEMORY_FOLDER, 'cleanup.state') : path.join(s.paths.temp, 'pc-cleanup.state'),
    note: (entry) => noteClosing(path.join(s.paths.logs, 'pc-cleanup.md'), entry, redact),
    warn: (message, error) => s.log.warn(message, { error: error instanceof Error ? error.message : String(error) }),
  });
  cleanup.start();
  return cleanup;
}
