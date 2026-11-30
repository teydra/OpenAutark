// The power source for the runtime's one keep-awake rule (Einfach-Runde 2, point 19, 30.11.2026): before, main held its
// own powerSaveBlocker for "Keep this PC awake" on mains power (0.3.20), beside the runtime's night hold and each turn's
// hold – three holders for one Windows request, and "let go on battery" held for one of them only. Now main only says
// what it alone can see: mains or battery, as a host power message ('ac' / 'battery') at once and at every change;
// RuntimeHost replays the last one to every runtime start. The decision and the one hold are runtime/day/keep-awake.ts.
// Owns: reading the power source and reporting its changes. Never: imports electron (the power monitor comes in), holds
// a blocker, reads the keep-awake setting.

/** What this reads of Electron's powerMonitor. */
export interface PowerMonitorLike {
  isOnBatteryPower(): boolean;
  on(event: 'on-ac' | 'on-battery', listener: () => void): unknown;
  removeListener(event: 'on-ac' | 'on-battery', listener: () => void): unknown;
}

export type PowerSource = 'ac' | 'battery';

/** The source now; an unknown one counts as mains (the PC is likely a desktop). */
export function powerSourceOf(monitor: Pick<PowerMonitorLike, 'isOnBatteryPower'>): PowerSource {
  try { return monitor.isOnBatteryPower() ? 'battery' : 'ac'; } catch { return 'ac'; }
}

/** Reports the source now and at every switch between mains and battery (only real changes); returns the stop. */
export function reportPowerSource(monitor: PowerMonitorLike, report: (source: PowerSource) => void): () => void {
  let last = powerSourceOf(monitor);
  report(last);
  const changed = (): void => {
    const now = powerSourceOf(monitor);
    if (now === last) return;
    last = now;
    report(now);
  };
  monitor.on('on-ac', changed);
  monitor.on('on-battery', changed);
  return () => { monitor.removeListener('on-ac', changed); monitor.removeListener('on-battery', changed); };
}
