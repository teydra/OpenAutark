// 23.12.2026 (owner: a company that stands completely still uses no memory unless it is needed by itself): looks once a
// minute whether this company may end itself to rest. Its own window, bubble and updates it sees here, everything else the
// runtime answers (system.restReadiness, runtime/compose/rest-readiness.ts); the rule is shared/model/company-rest.ts.
// It rests only when the wake helper can bring it back: "Wake while closed" on, the helper's program and file there. "Keep
// this PC awake" goes on through the rest only with the native Windows helper, and only where Windows lets that program run:
// the Node helper that goes instead holds no PC awake, so there that setting keeps the company up. On a Linux PC without a
// screen every start gets a virtual one of its own (host/linux-screen.ts). One that a person started, or that of an SSH session, may
// end with the app, and the helper would start it on none: there the company stays up too. So does an AppImage: the helper is a file
// inside it, and what makes its files readable ends with the app.
// The end itself is shutdown.ts `rest`: a planned one, which the launcher and the helper read in run-state.json.
// Owns: the look's rhythm, main's own reasons and the log line that says what keeps a closed company awake. Never: imports
// electron, asks the runtime while a window someone can see is open, or ends anything by another way than `rest`.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { restStep, type RestFacts, type Still } from '../shared/model/company-rest.ts';
import { WAKE_FILE, type SleeperStart } from './sleeper.ts';
import { timersOf, type TimerHooks } from './timers.ts';

export const REST_LOOK_MS = 60_000;
/** The log says anew what keeps the company awake at most this often. */
const LOG_GAP_MS = 10 * 60_000;

export interface CompanyRestDeps extends TimerHooks {
  /** An installed app: a developer's own run stays as it is. */
  packaged: boolean;
  /** What would start the wake helper (sleeper.ts startSleeper). */
  waker: Pick<SleeperStart, 'script' | 'helper' | 'dataDir'>;
  /** Whether the native helper runs here (sleeper.ts helperRuns); asked once, and only while "Keep this PC awake" is on. */
  holds(): Promise<boolean>;
  /** "Wake while closed" (settings devices.wakeHelper, absent = on); undefined: the settings are not loaded yet. */
  wakeHelper(): boolean | undefined;
  /** The window is open – minimized counts as well. */
  window(): boolean;
  /** This app shows itself on a virtual screen of ours (linux-service.ts onOwnScreen): nobody sees its window there or can close it. */
  unseen: boolean;
  /** The floating bubble and its shortcut would be gone from this PC with this company (bubble-wiring.ts keeps). */
  bubble(): boolean;
  /** The screen this app runs on may be gone when it comes back (linux-service.ts onPassingScreen). */
  passingScreen: boolean;
  /** The app runs out of an AppImage (process.env.APPIMAGE). */
  appImage: boolean;
  /** An update is being looked for, loaded or installed on this PC. */
  updating(): boolean;
  /** system.restReadiness; it may fail. `still`: the last look found nothing that keeps the company awake. */
  ask(still: boolean): Promise<RestFacts & { awake: boolean }>;
  /** shutdown.ts: ends the company; false = something else goes first. */
  rest(awake: boolean): boolean;
  log(line: string): void;
  now?(): number;
  exists?(file: string): boolean;
}

/** Main's own reasons, asked again right before the end. */
export function mainReasons(deps: CompanyRestDeps): string[] {
  const { waker, exists = existsSync } = deps;
  const why: string[] = [];
  if (!deps.unseen && deps.window()) why.push('window');
  if (deps.bubble()) why.push('bubble');
  if (deps.updating()) why.push('update');
  if (deps.passingScreen) why.push('passing-screen');
  if (deps.appImage) why.push('app-image');
  if (deps.wakeHelper() !== true || !(waker.helper || waker.script) || !exists(path.join(waker.dataDir, WAKE_FILE))) why.push('no-helper');
  return why;
}

/** One look after the other until the company rests or `stop` is called. */
export function watchRest(deps: CompanyRestDeps): { look(): Promise<void>; stop(): void } {
  const { now = Date.now } = deps;
  const timers = timersOf(deps);
  let still: Still | undefined;
  let timer: unknown;
  let ended = !deps.packaged;
  let holds: Promise<boolean> | undefined; // one answer for this run: a refused program may bring up a notice of Windows each time
  let said = '', saidAt = -Infinity;

  const say = (why: readonly string[]) => {
    const text = why.join(', ');
    if (text === said || now() - saidAt < LOG_GAP_MS) return;
    said = text;
    saidAt = now();
    deps.log(text === 'waiting' ? 'rest: nothing keeps this company awake, the still time runs' : `rest: kept awake by ${text}`);
  };

  async function look(): Promise<void> {
    if (mainReasons(deps).includes('window')) { still = undefined; return; } // the usual case: nothing to ask, nothing to log
    const answer = await deps.ask(still !== undefined).catch(() => undefined);
    const held = !answer?.awake || await (holds ??= deps.holds().catch(() => false));
    if (ended) return;
    const own = mainReasons(deps); // read after the answer: nothing lies between them and the end
    if (!held) own.push('keep-awake');
    const step = restStep(still, answer && { ...answer, busy: [...own, ...answer.busy] }, now());
    still = step.still;
    if (!step.rest) { say(step.why); return; }
    deps.log('rest: this company stood still, so it ends and gives its memory back; the wake helper starts it again');
    if (deps.rest(answer!.awake)) ended = true;
    else still = undefined;
  }

  const next = () => { if (!ended) timer = timers.set(() => { void look().catch((error: unknown) => { still = undefined; deps.log(`rest: a look failed: ${String(error)}`); }).finally(next); }, REST_LOOK_MS); };
  next();
  return { look, stop: () => { ended = true; timers.clear(timer); } };
}
