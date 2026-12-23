// Safe-point rules for an automatic update restart (concept F-27, decision B-023).
// 2.1.190 (23.12.2026: a PC whose agents worked all night still ran beta.2 while beta.5 was public): the agents' work holds a
// ready update back for WORK_WAIT_MS, no longer. Their turns then end cleanly in the drain and go on after the start, as with a
// click on Update. A person is never cut off by it: their call, their typing and their work at this PC hold it back as long as they last.
// Owns: the pure decision "may the app restart by itself now, and if not, when to look again".
// Never: reads system state itself – the update service gathers the inputs.

export const IDLE_REQUIRED_S = 60; // system idle before an automatic restart
export const COUNTDOWN_MS = 10_000; // visible announcement before it happens
export const BUSY_RECHECK_MS = 30_000; // agents at work, or a person in a call: look again later
/**
 * The agents' work alone delays a ready update at most this long. Measured on that PC over 36 hours (1,691 turns): 83 % end
 * within 15 minutes, 89 % within 30, and a minute with no turn in any company came twice. So waiting longer hardly spares a
 * turn, and a moment without work may never come.
 */
export const WORK_WAIT_MS = 15 * 60_000;

export interface GateInput {
  packaged: boolean;
  automaticInstall: boolean; // false on macOS without mac-self-update.ts (manual download only)
  autoDownload: boolean; // user preference "install updates automatically"
  deferred: boolean; // "Later" was clicked in this process
  rendererReady: boolean; // UI says: no dialog/settings open, empty composer, no recording
  idleSeconds: number; // powerMonitor.getSystemIdleTime()
  runtimeReady: boolean; // runtime: no agent works and no person is busy (system.restartReadiness)
  personBusy: boolean; // runtime: a person is in a call or types, on whichever device
  readyMs: number; // how long an update has been ready to install
}

export type GateDecision =
  | { action: 'never' } // automatic restart is off for this download (manual click only)
  | { action: 'wait'; recheckMs: number | null; reasons: string[] } // null = wait for an event
  | { action: 'restart' };

export function evaluateGate(input: GateInput): GateDecision {
  if (!input.packaged || !input.automaticInstall || !input.autoDownload || input.deferred) return { action: 'never' };
  const reasons: string[] = [];
  if (!input.rendererReady) reasons.push('ui-busy');
  const working = !input.runtimeReady && !input.personBusy && input.readyMs < WORK_WAIT_MS;
  if (input.personBusy) reasons.push('person-busy');
  if (working) reasons.push('runtime-busy');
  if (input.idleSeconds < IDLE_REQUIRED_S) reasons.push('user-active');
  if (!reasons.length) return { action: 'restart' };
  // The UI reports its changes as events; idle and runtime state need a timer.
  let recheckMs: number | null = null;
  if (input.idleSeconds < IDLE_REQUIRED_S) recheckMs = Math.max(1, IDLE_REQUIRED_S - Math.floor(input.idleSeconds)) * 1000;
  if (working || input.personBusy) recheckMs = Math.max(recheckMs ?? 0, BUSY_RECHECK_MS);
  if (!input.rendererReady) recheckMs = null; // an event will trigger the next look
  return { action: 'wait', recheckMs, reasons };
}
