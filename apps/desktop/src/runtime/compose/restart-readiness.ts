// May this runtime restart for an update now (system.restartReadiness)? 2.1.190 (23.12.2026): two different holds. The work
// of agents delays a ready update only for a while (main/updates/restart-gate.ts WORK_WAIT_MS): their turns end cleanly and
// go on after the start. A person in a call, or typing on whichever device, holds it as long as it lasts.
// Owns: that answer and its words. Never: stops anything, decides when the app restarts.

/** A person counts as typing this long after their last words (a draft is saved 0.6 s after a pause). */
export const TYPING_MS = 60_000;

export interface RestartReadiness { ready: boolean; reasons: string[]; personBusy: boolean }

export function restartReadiness(facts: {
  /** The turns at work (dispatcher.activity): a split's turn names its split. */
  working: ReadonlyArray<{ agentId: string; split?: unknown }>;
  /** A person is in a call on this PC (calls/live/hub.ts personCall). */
  call: boolean;
  /** When a person last typed. */
  typedAt: number;
  now: number;
}): RestartReadiness {
  // B-057: distinct agents (one entry per turn); their splits' lanes are counted apart, never as more agents.
  const agents = new Set(facts.working.filter((entry) => !entry.split).map((entry) => entry.agentId)).size;
  const splits = facts.working.filter((entry) => entry.split).length;
  const typing = facts.now - facts.typedAt < TYPING_MS;
  const reasons = [
    ...(agents ? [`${agents} agent${agents === 1 ? ' is' : 's are'} working`] : []),
    ...(splits ? [`${splits} split${splits === 1 ? ' is' : 's are'} running`] : []),
    ...(facts.call ? ['a person is in a call'] : []),
    ...(typing ? ['a person is typing'] : []),
  ];
  return { ready: reasons.length === 0, reasons, personBusy: facts.call || typing };
}
