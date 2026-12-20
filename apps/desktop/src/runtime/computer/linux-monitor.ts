// Gap b5 G2, 20.12.2026 ("wenn die Monitore komplett abgesteckt sind, kein Display oder keinen Bildschirm mehr macht und somit
// kannst du auch nicht mehr Computer-Use arbeiten"): before the host captures a Linux X11 screen, the helper gives a session
// whose monitors are all unplugged one monitor in software, and takes it away again once a real one is back
// (resources/computer/linux_monitor.py, its holder rechecks every 5 s itself).
// Owns: when the runtime asks (a Linux PC with the helper, at most every CHECK_MS) and the one log line when the answer
// changes. Never: blocks or fails a screenshot – a failed check only logs.

import type { Logger } from '../contracts.ts';
import type { HelperClient } from './helper.ts';

/** How often a screenshot asks the helper again. */
export const CHECK_MS = 10_000;

export interface MonitorCheckDeps {
  /** A Linux PC whose helper can be asked (late-bound: the service's platform and driver). */
  active: () => boolean;
  helper: () => HelperClient;
  now: () => number;
  log: () => Logger;
}

export class MonitorCheck {
  private readonly deps: MonitorCheckDeps;
  private at = Number.NEGATIVE_INFINITY;
  private virtual = false;

  constructor(deps: MonitorCheckDeps) { this.deps = deps; }

  async ensure(): Promise<void> {
    if (!this.deps.active()) return;
    const now = this.deps.now();
    if (now - this.at < CHECK_MS) return;
    this.at = now;
    try {
      const answer = await this.deps.helper().call<{ virtual?: boolean; action?: string; reason?: string }>('monitor');
      const virtual = answer?.virtual === true;
      if (virtual !== this.virtual) this.deps.log().info(virtual ? 'no monitor connected: computer use sees one in software' : 'computer use sees the connected monitors', { action: answer?.action, reason: answer?.reason });
      this.virtual = virtual;
    } catch (error) {
      this.deps.log().warn('virtual monitor check failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }
}
