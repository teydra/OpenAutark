// What the dispatcher publishes while agents work: the `agent.activity` event – its running runs, the one source of who
// is working (runtime/chat/live.ts adds what each does and where) – at every change of a running run (start, note, route,
// end), and the host standby lease while at least one turn runs. The display is free to turn off.
// Owns: those side effects. Never: decides what runs, or stores anything about running work (an agent's stored status
// is only the person's pause, so no lost write can leave an agent "working").

import type { RuntimeServices } from '../contracts.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';

export class LiveStatus {
  private readonly services: () => RuntimeServices;
  private readonly activity: () => AgentActivity[];
  private releaseAwake?: () => void;

  constructor(services: () => RuntimeServices, activity: () => AgentActivity[]) {
    this.services = services;
    this.activity = activity;
  }

  /** The running runs changed: every listener hears the whole list again. */
  emit(): void {
    const services = this.services();
    try { services.bus.emit('agent.activity', { active: this.activity() }); } catch (error) {
      services.log.warn('activity event failed', { error: String(error) });
    }
  }

  /** Holds the host awake while turns run regardless of the preference; releases it when the last one ends. */
  awake(working: boolean): void {
    if (working && !this.releaseAwake) {
      const services = this.services();
      try {
        if (typeof services.host?.keepAwake === 'function') this.releaseAwake = services.host.keepAwake('Agents are working');
      } catch (error) {
        services.log.warn('keepAwake failed', { error: String(error) });
      }
    } else if (!working && this.releaseAwake) {
      const release = this.releaseAwake;
      this.releaseAwake = undefined;
      try { release(); } catch { /* host gone */ }
    }
  }
}
