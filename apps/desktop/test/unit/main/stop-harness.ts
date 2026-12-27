// The running desktop without Electron: a real run-state journal and controllable time.
import { RunStateMarks } from '../../../src/main/launcher.ts';
import { desktopStop } from '../../../src/main/shutdown.ts';

export function stopHarness(dir: string, overrides: Partial<Parameters<typeof desktopStop>[0]> = {}) {
  const calls: string[] = [];
  const lines: string[] = [];
  const timers: { fn(): void; ms: number }[] = [];
  const done = Promise.withResolvers<void>();
  let time = 0;
  let writes = 0;
  const marks = new RunStateMarks(dir, undefined, () => ++writes);
  const event = { preventDefault: () => { calls.push('defer'); } };
  const stop = desktopStop({
    marks, now: () => time, installLockTime: () => undefined,
    updates: { phase: 'active', commitQuit() { calls.push('commit'); } },
    appendSwitch: name => calls.push(name), cleanup: [],
    flushDrafts: async () => { calls.push('drafts'); return true; },
    bye: async reason => { calls.push(reason); return { sleeper: true }; },
    stopRuntime: async () => { calls.push('stop'); },
    startSleeper: () => calls.push('helper'),
    releasePower: () => calls.push('power'), destroyTray: () => calls.push('tray'),
    armDueStart: async by => { calls.push('due:' + by); },
    again: window => calls.push(window === 'rest' ? 'again:rest' : window ? 'again:window' : 'again:background'),
    quit: () => { stop.beforeQuit(event); calls.push('finished'); done.resolve(); },
    exit: () => calls.push('exit'),
    setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: () => {},
    log: { line: line => lines.push(line), lineNow: line => lines.push(line), close() {} },
    ...overrides,
  });
  return { stop, calls, lines, event, timers, done: done.promise, marks, writes: () => writes, at: (ms: number) => { time = ms; } };
}
