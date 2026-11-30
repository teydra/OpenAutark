// What the dispatcher publishes while agents work: the `agent.activity` event – its running runs, the one source of who
// is working (runtime/chat/live.ts adds what each does and where) – at every change of a running run (start, note, route,
// end). Keeping the device awake while turns run follows that same event (runtime/day/keep-awake.ts, the one hold since
// 30.11.2026; before, every running turn asked the host itself).
// Owns: that event. Never: decides what runs, holds the host awake, or stores anything about running work (an agent's
// stored status is only the person's pause, so no lost write can leave an agent "working").

import type { RuntimeServices } from '../contracts.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';

export class LiveStatus {
  private readonly services: () => RuntimeServices;
  private readonly activity: () => AgentActivity[];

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
}
