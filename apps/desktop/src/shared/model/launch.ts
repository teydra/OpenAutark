// B-044 "Keep agents running": the two small files beside the data that the OS launcher start of
// the app reads before anything else runs (main/launcher.ts) – <data>/next-due.json, written by the
// runtime's scheduler whenever it re-arms (runtime/wakes/next-due.ts), and <data>/run-state.json,
// written by main at start and on every deliberate quit.
// 02.12.2026 (task_gvdwtm49): also the install lock's name, which the install helper and the launcher start share.
// Owns: the file names and shapes. Never: reads or writes them (runtime and main do).

export const NEXT_DUE_FILE = 'next-due.json';
export const RUN_STATE_FILE = 'run-state.json';

/**
 * The install lock: a folder in the person's temp folder that the update helper holds while its installer runs
 * (main/updates/install-helper.ts). 02.12.2026 (task_gvdwtm49): a launcher start ends at once while it is there and
 * younger than INSTALL_LOCK_STALE_MS (main/launcher.ts installHoldOff); an older one was left by a helper that never ended.
 */
export const INSTALL_LOCK = 'autark-install.lock';
export const INSTALL_LOCK_STALE_MS = 10 * 60_000;

/**
 * How long an update install may take: while an update quit is younger, a launcher start does not restart the app
 * (main/launcher.ts).
 */
export const UPDATE_GRACE_MS = 10 * 60_000;

/**
 * 23.12.2026 (12.1.3, owner: "ob gerade alle Arbeit fertig ist und wann der nächste Cronjob kommt … pro Company, auf jedem
 * Gerät"): <data>/work-state.json – whether and when a closed company is needed (company-need.ts).
 * The runtime writes it at its start and at every change (runtime/wakes/work-state.ts), so a kill, a power cut or a restart
 * of the PC leaves the last true word behind. next-due.json stays beside it for a helper of an older version.
 */
export const WORK_STATE_FILE = 'work-state.json';
export interface WorkState {
  v: 1;
  at: number; // when this was written
  open: boolean; // agent work on this device runs, is queued for now, or was cut off and goes on at the next start
  next: number | null; // the next task time or wake (epoch ms); null when nothing is due
  filesAt?: number; // next own-PC file exchange (epoch ms), only after the company put itself to rest; never a task or PC wake
  removed?: true; // this PC was taken out of the company: "Keep agents running" doesn't start it either (main/launcher-companies.ts)
}
/** When the earliest schedule or wake is due (epoch ms); null when nothing is. */
export interface NextDue {
  at: number | null;
}

/** Why the app was quit on purpose: the person (tray, menu, window), an update install, the system ending the session, the launcher's crash-loop cap, or the company itself because it stood completely still (company-rest.ts). */
export type QuitBy = 'person' | 'update' | 'system' | 'launcher' | 'rest';

export interface RunState {
  state: 'running' | 'quit';
  at: number; // when this state was written
  pid?: number; // 'running': the main process
  by?: QuitBy; // 'quit'
  awake?: true; // 'rest': "Keep this PC awake" is on – the native wake helper goes on holding it while the PC has mains power
  ends?: number[]; // unexpected ends noticed at later starts (last 30 min, at most 3)
  fails?: number; // unexpected ends in a row since this start of the PC: no quit, no start by hand and no run of 30 minutes in between (company-need.ts)
  capped?: number; // the launcher stopped restarting at this time (until the person starts the app; Windows: a task start 30 minutes later)
}

/**
 * 0.3.19 (23.11.2026, owner: Wake did nothing after Autark was ended in Task Manager): the wake helper's own mark,
 * <data>/sleeper.json – written by a running helper (runtime/devices/sleeper-main.ts) and removed at its clean end, so
 * a killed helper leaves its pid behind. The broker service (resources/broker/Waker.cs) reads it to know a helper runs.
 */
export const SLEEPER_FILE = 'sleeper.json';

export interface SleeperMark {
  pid: number;
  at: number;
}

/**
 * The waker registration (Windows): <the person's Local AppData>\AutarkDesktopBroker\wakers\<key>.json, one per data
 * folder, written by main while "Wake helper while closed" is on (main/sleeper.ts) and deleted when it is off. The broker
 * service starts the helper from it – as the person, in their session – whenever neither the app nor a helper runs.
 */
export const WAKER_DIR = ['AutarkDesktopBroker', 'wakers'] as const;

export interface WakerRegistration {
  v: 1;
  exe: string; // Autark.exe
  script: string; // app.asar.unpacked\app\sleeper.mjs
  data: string; // the data folder (wake.json, run-state.json, sleeper.json)
  args: string[]; // the app's own start arguments (another company's --company=<id>)
  /** 0.3.22: the slim native wake helper (app.asar.unpacked\resources\broker\AutarkWakeHelper.exe); the broker uses it when it is there, else the Node helper. */
  helper?: string;
}
