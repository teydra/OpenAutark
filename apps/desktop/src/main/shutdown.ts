// Owns: the running desktop's quit order and shared deadline. Never: Electron or pre-launch exits.
// One stop for a running desktop. A request is either vetoed without side effects or
// marked synchronously. The mark owns the drain; only its final app.quit goes through.
// 23.12.2026: `rest` is the company's own end when it stood completely still (company-rest.ts); a quit or an install that is
// already under way goes first.
import type { QuitBy } from '../shared/model/launch.ts';
import { quitBy, type RunStateMarks } from './launcher.ts';
import { sleeperAtQuit } from './sleeper.ts';
import type { DesktopUpdates } from './updates-wiring.ts';
import { timersOf, type TimerHooks } from './timers.ts';

export const SESSION_END_LINE = 'the system ends the session (restart, shutdown or sign-out)';

interface DesktopStop extends TimerHooks {
  marks: Pick<RunStateMarks, 'by' | 'quit'>;
  updates: Pick<DesktopUpdates, 'phase' | 'commitQuit'>;
  installLockTime(): number | undefined;
  now?(): number;
  cleanup: readonly (() => void)[];
  flushDrafts(ms: number): Promise<boolean>;
  /** `rests`: the company only rests, so a linked own PC may start it when it has something for it. */
  bye(reason: 'quit' | 'session-end', ms: number, rests: boolean): Promise<{ sleeper?: boolean }>;
  stopRuntime(ms: number): Promise<void>;
  startSleeper(): unknown;
  releasePower(): void;
  destroyTray(): void;
  armDueStart(by: QuitBy, ms: number): Promise<void>;
  appendSwitch(name: string): void;
  quit(): void;
  exit(): void;
  log: { line(line: string): void; lineNow(line: string): void; close(): void };
}

export function desktopStop(deps: DesktopStop) {
  const { marks, updates, log, now = Date.now } = deps;
  let nativeUpdate = false;
  let finished = false;

  async function step<T>(name: string, run: () => T | Promise<T>): Promise<T | undefined> {
    try { return await run(); }
    catch (error) { log.line(`shutdown step "${name}" failed: ${String(error)}`); }
  }

  function requestStop(source: 'person' | 'system' | 'update' | 'rest' = 'person', readyLine?: string, awake = false): void {
    if (marks.by) return;
    // A failed installer may already have queued a quit. A resumed app must stay live.
    const drained = updates.phase === 'drained';
    if (source === 'update' && !drained) {
      log.line('update quit cancelled: installer did not start');
      return;
    }
    const quit = quitBy(drained, deps.installLockTime(), now());
    if (source === 'rest' && quit !== 'person') return; // an update needs this moment
    const by = source === 'system' || source === 'rest' ? source : quit;
    const deadline = now() + (drained ? 10_000 : 20_000);
    const left = (limit: number) => Math.max(1, Math.min(limit, deadline - now()));
    marks.quit(by, awake);
    updates.commitQuit(source === 'update');
    if (drained && readyLine) log.lineNow(readyLine); // the Windows helper needs this exact attempt
    if (by === 'system') log.lineNow(SESSION_END_LINE);
    log.line(`quitting: ${by}`);

    // Use the operations' own timeouts. Never race the whole sequence: a losing
    // drain could otherwise still start the wake helper after app.quit.
    async function drain(): Promise<void> {
      const goodbye = () => step('bye', () => deps.bye(by === 'system' ? 'session-end' : 'quit', left(8000), by === 'rest'));
      // Windows may end the process before the first await. Send once, immediately.
      const early = by === 'system' && !drained ? goodbye() : undefined;
      // SIGTERM may kill the GPU first. Avoid Chromium's fatal GPU fallback during teardown.
      await step('GPU', () => deps.appendSwitch('disable-gpu-process-crash-limit'));
      for (const run of deps.cleanup) await step('cleanup', run);
      let safe = drained;
      if (!drained) {
        const saved = await step('drafts', () => deps.flushDrafts(left(3000)));
        const bye = await (early ?? goodbye());
        const stopped = await step('runtime', async () => { await deps.stopRuntime(left(8000)); return true; });
        if (stopped && sleeperAtQuit(by, bye)) await step('wake helper', deps.startSleeper);
        safe = !!saved && !!stopped;
      }
      // Only a confirmed drain can authorize a hard exit if native teardown hangs.
      if (safe) timersOf(deps).set(() => {
        log.lineNow('drained quit did not end the app; forcing exit');
        deps.exit();
      }, left(10_000));
      await step('power', deps.releasePower);
      await step('tray', deps.destroyTray);
      if (now() < deadline) await step('launcher', () => deps.armDueStart(by, left(5000)));
    }

    void drain().finally(() => {
      finished = true;
      log.close();
      deps.quit();
    });
  }

  return {
    requestStop,
    /** Ends the company to rest (`awake`: the wake helper goes on holding the PC awake); false: something else goes first. */
    rest(awake: boolean): boolean {
      requestStop('rest', undefined, awake);
      return marks.by === 'rest';
    },
    // Native installs may close the window before before-quit. Never latch a
    // release on the window itself: an installer failure cancels it immediately.
    beforeUpdate() { nativeUpdate = true; },
    closing: () => !!marks.by || (nativeUpdate && updates.phase === 'drained'),
    beforeQuit(event: { preventDefault(): void }) {
      if (finished) return;
      event.preventDefault();
      const update = nativeUpdate;
      nativeUpdate = false;
      requestStop(update ? 'update' : 'person');
    },
  };
}
