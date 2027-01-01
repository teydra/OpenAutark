// Owns: the running desktop's quit order and shared deadline. Never: Electron or pre-launch exits.
// One stop for a running desktop. A request is either vetoed without side effects or
// marked synchronously. The mark owns the drain; only its final app.quit goes through.
// 23.12.2026: `rest` is the company's own end when it stood completely still (company-rest.ts); a quit or an install that is
// already under way goes first. 24.12.2026: a quit that comes while a rest is ending takes that one drain over: from then on
// the run state, the goodbye and what follows are the quit's. And a rest never ends without its comeback: the wake helper
// starts and the due start is written whatever failed or took long before, the runtime's stop and the due start each with
// a time limit of their own. A start that comes while a rest or a person's quit is ending would find this process still there
// and end itself, so the company starts anew once this one has ended, with a window when a person asked; a later quit takes that off.
// 27.12.2026, Linux: systemd ends this app with a SIGTERM, which arrives here as a quit like the person's. So it is asked whether it does.
import type { QuitBy } from '../shared/model/launch.ts';
import { closeQuits, type RepairState } from '../shared/model/repair.ts';
import { quitBy, type RunStateMarks } from './launcher.ts';
import { sleeperAtQuit } from './sleeper.ts';
import type { DesktopUpdates } from './updates-wiring.ts';
import { timersOf, type TimerHooks } from './timers.ts';

export const SESSION_END_LINE = 'the system ends this app (restart, shutdown, sign-out; Linux: systemd ends its unit)';

interface DesktopStop extends TimerHooks {
  marks: Pick<RunStateMarks, 'by' | 'quit' | 'mayResumeRest'>;
  updates: Pick<DesktopUpdates, 'phase' | 'commitQuit'>;
  installLockTime(): number | undefined;
  /** Linux: the unit systemd ends right now, with this app in it (linux-service.ts). */
  systemdEnds?(): string | undefined;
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
  /** Starts the company again once this process has ended. */
  again(window: boolean | 'rest'): void;
  quit(): void;
  exit(): void;
  log: { line(line: string): void; lineNow(line: string): void; close(): void };
}

export function desktopStop(deps: DesktopStop) {
  const { marks, updates, log, now = Date.now } = deps;
  let nativeUpdate = false;
  let finished = false;
  /** While a rest is ending and its runtime still runs: says the goodbye anew for the quit that took it over. */
  let retell: (() => void) | undefined;
  /** The start that came while the company was ending, and the one already on its way. */
  let comeback: 'rest' | 'background' | 'window' | undefined;
  let underway: typeof comeback;

  function comeBack(): void {
    if (!comeback || comeback === underway) return;
    if (quitBy(false, deps.installLockTime(), now()) === 'update') return; // an install needs the program's files free
    if (comeback === 'rest' && !marks.mayResumeRest()) return;
    underway = comeback;
    log.lineNow(`a start came while quitting: starting again${comeback === 'window' ? '' : ' in the background'}`);
    try { deps.again(comeback === 'rest' ? 'rest' : comeback === 'window'); } catch (error) { log.lineNow(`starting again failed: ${String(error)}`); }
  }

  async function step<T>(name: string, run: () => T | Promise<T>): Promise<T | undefined> {
    try { return await run(); }
    catch (error) { log.line(`shutdown step "${name}" failed: ${String(error)}`); }
  }

  /** `work`, or a failure once it took `ms`. */
  function within<T>(ms: number, work: Promise<T>): Promise<T> {
    const timers = timersOf(deps);
    return new Promise<T>((resolve, reject) => {
      const timer = timers.set(() => reject(new Error(`not done after ${ms} ms`)), ms);
      work.then(resolve, reject).finally(() => timers.clear(timer));
    });
  }

  function requestStop(source: 'person' | 'system' | 'update' | 'rest' = 'person', readyLine?: string, awake = false): void {
    // Even after the drain, a rest-only successor may still be waiting for our lock. Leave the later quit for it.
    const takesOver = marks.by === 'rest' && source !== 'rest';
    if (source !== 'rest') comeback = undefined; // the later word
    if (marks.by && !takesOver) return;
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
    if (!takesOver) updates.commitQuit(source === 'update'); // the rest did it
    if (drained && readyLine) log.lineNow(readyLine); // the Windows helper needs this exact attempt
    if (by === 'system') log.lineNow(SESSION_END_LINE);
    log.line(`quitting: ${by}`);
    if (takesOver) { retell?.(); return; } // the drain under way reads the mark at each step

    // Use the operations' own timeouts. Never race the whole sequence: a losing
    // drain could otherwise still start the wake helper after app.quit. Only a rest's
    // wait for the runtime has a limit here: a killed child that never exits has none.
    async function drain(): Promise<void> {
      const rested = by === 'rest';
      const mark = () => marks.by ?? by; // `by`, or the quit that took the rest over
      let told: Promise<{ sleeper?: boolean } | undefined> | undefined;
      const goodbye = () => { told = step('bye', () => deps.bye(mark() === 'system' ? 'session-end' : 'quit', left(8000), mark() === 'rest')); };
      /** The answer to the goodbye – to the last one, when a quit took the rest over meanwhile. */
      const answered = async () => {
        if (!told) goodbye();
        for (;;) {
          const heard = told;
          const answer = await heard;
          if (heard === told) { retell = undefined; return answer; } // the runtime stops now and could say no other
        }
      };
      // Windows may end the process before the first await. Send at once, not after the drafts.
      if (by === 'system' && !drained) goodbye();
      if (rested) retell = () => { if (told || mark() === 'system') goodbye(); };
      // SIGTERM may kill the GPU first. Avoid Chromium's fatal GPU fallback during teardown.
      await step('GPU', () => deps.appendSwitch('disable-gpu-process-crash-limit'));
      for (const run of deps.cleanup) await step('cleanup', run);
      let safe = drained;
      if (!drained) {
        const saved = await step('drafts', () => deps.flushDrafts(left(3000)));
        const bye = await answered();
        const budget = left(8000);
        const stopped = await step('runtime', async () => { await (rested ? within(budget + 5000, deps.stopRuntime(budget)) : deps.stopRuntime(budget)); return true; });
        if ((stopped || mark() === 'rest') && sleeperAtQuit(mark(), bye)) await step('wake helper', deps.startSleeper);
        safe = !!saved && !!stopped;
      }
      // Only a confirmed drain or a rest can authorize a hard exit if native teardown hangs.
      // A rest has no window that anyone sees and nothing unsaved, and a process that stayed would keep every helper from starting the company.
      if (safe || rested) timersOf(deps).set(() => {
        log.lineNow(`${safe ? 'drained ' : ''}quit did not end the app; forcing exit`);
        comeBack();
        deps.exit();
      }, rested ? 10_000 : left(10_000));
      await step('power', deps.releasePower);
      await step('tray', deps.destroyTray);
      // Again when a quit took the rest over meanwhile: a person's takes the time off the Windows task.
      for (let armed: QuitBy | undefined; armed !== mark() && (rested || now() < deadline);) {
        const as = armed = mark();
        await step('launcher', () => deps.armDueStart(as, rested ? 5000 : left(5000)));
      }
    }

    void drain().finally(() => {
      finished = true;
      comeBack();
      log.close();
      deps.quit();
    });
  }

  return {
    requestStop,
    /** Ends the company to rest (`awake`: the native wake helper goes on holding the PC awake); false: something else goes first. */
    rest(awake: boolean): boolean {
      requestStop('rest', undefined, awake);
      return marks.by === 'rest';
    },
    /**
     * A start or a click on this company (`window`: it wants to see it); true while it ends: there is nothing to show any more.
     * While a rest is ending both bring it back; while a person's quit is, only a start does (`click`: none).
     */
    startAgain(window: boolean | 'rest', click = false): boolean {
      // An automatic wake can neither undo Quit nor weaken a start that was asked for.
      if (window === 'rest') {
        if (!marks.mayResumeRest()) return !!marks.by;
        comeback ??= 'rest';
      } else if (marks.by === 'rest' || (marks.by === 'person' && !click)) {
        if (comeback !== 'window') comeback = window ? 'window' : 'background';
      }
      if (finished) comeBack();
      return !!marks.by;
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
      if (update) return requestStop('update');
      const unit = !marks.by || marks.by === 'rest' ? deps.systemdEnds?.() : undefined;
      if (unit) log.lineNow(`systemd ends ${unit}`);
      requestStop(unit ? 'system' : 'person');
    },
  };
}

/** The window was closed: over the start notice that is a quit, so the next open is a new start (repair.ts closeQuits). Not when a window is open again by then. */
export async function quitOverNotice(state: () => Promise<RepairState>, windowOpen: () => boolean, stop: { closing(): boolean; requestStop(): void }): Promise<void> {
  const now = await state().catch(() => undefined); // no runtime to ask: the app stays in the tray
  if (now && closeQuits(now) && !windowOpen() && !stop.closing()) stop.requestStop();
}
