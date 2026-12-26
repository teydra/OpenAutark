// Entry of the Electron main process (bundled to app/main.cjs). Everything that must happen
// before `ready`: test-data profile, another company's data folder (`--company=<id>`, B-072: companies.ts), the keyring
// name of a folder from the old product name (keyring-name.ts), no application menu, privileged schemes, single instance (per
// company: the lock lives in its folder), the run state (B-044 "Keep agents running", launcher.ts). A `--launcher` start decides cheaply – the
// single-instance lock and the two small state files, before the composition root (desktop.ts and all
// it loads) is even imported – and quits at once when the app runs or is not needed; the crash-loop cap
// says so once. A Windows task start that goes on hands over to a detached ordinary background start
// (`--restarted` carries the notice) and ends, so the app never runs as the task's instance. Then hands
// over to desktop.ts; a restart after an unexpected close shows one quiet notice. The start after an update install of
// the company that pressed Update (F25: any company) wakes the other companies the install ended once its runtime is up
// (companies.ts wakeWhenUp, wakeCompanies).
// 16.11.2026: a company taken off this PC never starts again, and with the first one gone a plain start opens the next.
// 22.12.2026: with none left a plain start opens a new one; one put back from the recycle bin counts again (company-remove.ts).
// 23.12.2026 (12.1.3): with "Keep agents running" off, "Wake while closed" lets a launcher start open a company that is needed, else
// it leaves the wake helper waiting; a minute after its own start a company does so for the closed ones beside it (launcher-companies.ts).
// A start nobody pressed that fails ends without its box: it would hold an unattended PC closed until somebody clicks it away.
// 02.12.2026 (task_gvdwtm49): a launcher start while an update installs (the install lock) quits at once.
// Linux (3.1.102): at a start and at a second one, a .deb installed over the terminal install gets the app menu (linux-package.ts).
// 01.12.2026: the elevated start for the desktop broker (broker-elevated.ts) is no app start: it runs that one job
// before anything else and ends – no window, no lock, no company, no run state.
// Owns: process-level lifecycle hooks. Never: business logic or long synchronous work (that elevated job aside).

import { startupOwnership } from '../host/company-ownership.ts';
import os from 'node:os';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { BrowserWindow, Menu, Notification, app, protocol, screen } from 'electron';
import { launchFlags, secondStart, shouldFailStart } from './app-paths.ts';
import { elevatedBrokerRequest, runElevatedBrokerSetup } from './broker-elevated.ts';
import { companiesDir, companyArgs, companyDir, companyFlag, isRemoved, newCompanyFolder, spawnApp, startingCompany, wakeCompanies, wakeWhenUp } from './companies.ts';
import { returnedCompanies } from './company-remove.ts';
import type { Desktop } from './desktop.ts';
import { askInWindow, failStart, tellInWindow } from './box-in-window.ts';
import { boxWindow, inWindows } from './box-window.ts';
import { awaitMacKeyringCopy, deniedBox, guideOrigin, keychainDenied, prepareMacKeyringCopy, waitingPage } from './mac-keyring-copy.ts';
import { applyKeyringName, finishKeyringCopy, mayCopyKeyring } from './keyring-name.ts';
import { addedPasswordStore } from './linux-keyring.ts';
import { linuxPackageDeps, settleMenuEntry } from './linux-package.ts';
import { adoptScreen, screenOfStart, takeScreen } from './linux-service.ts';
import { followPackage, launcherDeps } from './launcher-tasks.ts';
import { BACKGROUND_FLAG, NOTICES, RESTARTED_FLAG, REST_ONLY_FLAG, beginLaunch, clearFails, installHoldOff, installLockTime, launchSource, readRunState, RunStateMarks, type LaunchNotice } from './launcher.ts';
import { LAUNCHER_PEER_FLAG, companyLaunchMode, helpClosedCompanies, launchWindowsCompanies, ordinaryLaunchMode } from './launcher-companies.ts';
import { sessionStart } from '../host/session-start.ts';
import { PRIVILEGED_SCHEMES } from './protocols/handlers.ts';
import { CRASH_WINDOW_MS } from '../shared/model/company-need.ts';
import { WAKE_FILE, closedGetHelpers, sleeperAtLaunch, sleeperScript, startSleeper, wakeHelperExe } from './sleeper.ts';

adoptScreen(); // Linux: every start below hands the screen on
const brokerRun = elevatedBrokerRequest(process.argv);
if (brokerRun) app.exit(runElevatedBrokerSetup(brokerRun, { platform: process.platform, packaged: app.isPackaged, root: app.getAppPath(), exe: process.execPath, env: process.env }));

const flags = launchFlags(process.argv);
const testData = process.env.WORKFORCE_TEST_DATA ? path.resolve(process.env.WORKFORCE_TEST_DATA) : null;
if (testData) app.setPath('userData', testData); // isolated profile; also disables the network updater
const firstData = app.getPath('userData');
// B-072: another company's folder, before the keyring name and the lock. 16.11.2026: a removed first company hands a plain
// start to the next company; undefined – a removed company's own start (its sign-in task, say) – ends at once below.
// The broker's elevated start picks no company either: it takes no lock and ends (above).
const here = { first: firstData, dir: companiesDir(firstData) };
if (!brokerRun && !testData) returnedCompanies(here);
let picked = brokerRun ? undefined : testData ? null : startingCompany(companyFlag(process.argv), here, flags.restOnly);
// The company folder must be openable before anything starts (D2 20.12.2026: data this version cannot open is no longer set
// aside here as a whole folder – the runtime keeps the tables it cannot carry in quarantine, runtime/db/quarantine.ts).
let profileFailed = false;
if (picked !== undefined) {
  try {
    // 22.12.2026: every company of this PC was removed: the person's start opens a new one, a launcher's nothing
    if (picked === null && !testData && isRemoved(firstData)) picked = flags.launcher || flags.restOnly ? undefined : newCompanyFolder(here.dir);
    if (picked) app.setPath('userData', companyDir(firstData, picked));
    startupOwnership(app.getPath('userData')).close();
  } catch (error) {
    // Leave dismissal and exit to failStart. Never start the launcher, run state or tray.
    profileFailed = true;
    reportStartFailure(error, flags.background || flags.launcher);
  }
}
const company = picked ?? null;
const companies = testData ? null : here;

if (process.platform !== 'darwin') Menu.setApplicationMenu(null); // macOS gets a minimal Edit menu after ready
protocol.registerSchemesAsPrivileged(PRIVILEGED_SCHEMES);

const now = Date.now();
const bootAt = now - os.uptime() * 1000;
const windowsTask = flags.launcher && process.platform === 'win32' && app.isPackaged;
const session = windowsTask ? sessionStart(bootAt) : bootAt; // the task: a quit before the last sign-in is no quit of this session
/** The wake helper of a company on this PC; nothing happens without its wake.json. */
const startHelper = (dataDir: string, args: readonly string[]) =>
  startSleeper({ testMode: !!testData, exe: process.execPath, script: sleeperScript(path.join(app.getAppPath(), 'app')), helper: wakeHelperExe(app.getAppPath()), dataDir, args });
let notice: Notification | null = null; // kept until the next one: a collected Notification loses its click handler

/** One quiet system notice of the launcher (no sound; a click opens the window when there is one). */
function launchNotice(kind: LaunchNotice, onClick?: () => void): void {
  if (!Notification.isSupported()) return;
  if (process.platform === 'win32') app.setAppUserModelId('com.teydralab.workforce');
  notice = new Notification({ ...NOTICES[kind], silent: true });
  if (onClick) notice.on('click', onClick);
  notice.show();
}

/** The Windows task's start goes on as a detached ordinary background start (it decides again and writes the state). */
function handOff(kind: LaunchNotice | undefined, restOnly = false): void {
  app.releaseSingleInstanceLock(); // the detached start takes it (a start by the person in between wins)
  try {
    spawnApp([...companyArgs(company), BACKGROUND_FLAG, ...(restOnly ? [REST_ONLY_FLAG] : []), ...(kind === 'restarted' ? [RESTARTED_FLAG] : [])]);
  } catch {
    // nothing to report to before the app runs; the next sign-in or crash event tries again
  }
  app.quit();
}

// B-072: the update install ended every company; F25: its relaunch is the company that pressed Update – any company,
// told by its own run-state (read before beginLaunch writes the state). On Windows the install helper
// always passes --updated; a later launcher handoff must not also wake companies that did not opt into login.
const updated = companies !== null && (process.platform !== 'win32' || process.argv.includes('--updated')) &&
  readRunState(app.getPath('userData'))?.by === 'update';
// 02.12.2026 (task_gvdwtm49): a launcher start while an update installs ends here, before it starts anything from the
// install folder (launcher.ts installHoldOff).
const holdOff = (flags.launcher || flags.restOnly) && installHoldOff(installLockTime(), now);
const mode = profileFailed || holdOff ? 'off' : !flags.launcher ? ordinaryLaunchMode(app.getPath('userData'), flags.signIn) : windowsTask
  ? launchWindowsCompanies({ companies, current: picked, dataDir: app.getPath('userData'), bootAt: session, peer: process.argv.includes(LAUNCHER_PEER_FLAG), now, helper: startHelper })
  : testData ? 'off' : companyLaunchMode(here.dir, app.getPath('userData'));
const launch = mode !== 'off' && picked !== undefined && app.requestSingleInstanceLock({ screen: screenOfStart() })
  ? beginLaunch({ dataDir: app.getPath('userData'), source: launchSource(process.platform, flags.launcher), mode, now, bootAt: session, pid: process.pid, restOnly: !!flags.restOnly, byHand: !flags.background && !flags.launcher })
  : null;

if (!launch) {
  if (!profileFailed && !brokerRun) app.quit(); // the app is running: a second launch shows it (unless --background), see 'second-instance'
} else if (launch.handoff) {
  handOff(launch.notice, launch.restOnly);
} else if (!launch.start) {
  // A launcher start with nothing to do quits at once; the crash-loop cap says so once first. The lock
  // goes now: a start by the person while this one ends (or the notice shows) goes on as usual.
  app.releaseSingleInstanceLock();
  // 19.11.2026: it stays closed – the wake helper starts it for open or due work, or when an own PC or phone asks (main/sleeper.ts)
  if (sleeperAtLaunch(launch, launchSource(process.platform, flags.launcher), existsSync(path.join(app.getPath('userData'), WAKE_FILE)))) startHelper(app.getPath('userData'), companyArgs(company));
  if (launch.notice) {
    void app.whenReady().then(() => {
      launchNotice(launch.notice!);
      setTimeout(() => app.quit(), 5000);
    });
  } else {
    app.quit();
  }
} else {
  // The tray keeps the app alive after its last window closes; removing the Keychain guide must not quit either.
  app.on('window-all-closed', () => {});
  const migrate = !flags.background && !flags.launcher && !testData && mayCopyKeyring(app)
    ? prepareMacKeyringCopy(app.getAppPath(), process.execPath)
    : undefined;
  const dataDir = app.getPath('userData');
  // Electron binds the service name before ready. If the helper copies the key, relaunch without the marker
  // so the new process binds Autark. A collision, reported before any source read, uses the existing legacy binding.
  applyKeyringName(app);
  if (!migrate) {
    startNormalDesktop(launch);
  } else {
    let waiting = true;
    let guide: BrowserWindow | undefined;
    let guideReady = false;
    const relaunch = () => app.relaunch({ args: process.argv.slice(1) });
    const markQuit = () => new RunStateMarks(dataDir).quit('person');
    const window = boxWindow;
    void awaitMacKeyringCopy({
      copy: migrate,
      acceptCopy: () => finishKeyringCopy(dataDir),
      explain: () => {
        void app.whenReady().then(() => {
          if (!waiting) return;
          if (guide) {
            if (guideReady && !guide.isVisible()) guide.showInactive();
            return;
          }
          const box = guide = window(180);
          const size = box.getBounds(); // with the title bar
          const at = guideOrigin(screen.getPrimaryDisplay().workArea, size.width, size.height);
          box.setPosition(at.x, at.y); // below macOS's password window, not under it (3.4.51)
          box.on('close', event => { event.preventDefault(); app.quit(); });
          box.once('ready-to-show', () => {
            guideReady = true;
            box.showInactive(); // never take focus from macOS's password field
          });
          void box.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(waitingPage())).catch(() => {});
        });
      },
      watch: (quit, open) => {
        const onQuit = (event: Electron.Event) => { event.preventDefault(); quit(); };
        app.on('before-quit', onQuit); // ending the process now can orphan the password window
        app.on('second-instance', open);
        app.on('activate', open);
        return () => {
          waiting = false;
          app.off('before-quit', onQuit);
          app.off('second-instance', open);
          app.off('activate', open);
        };
      },
    }).then(result => {
      guide?.destroy();
      if (result === 'migrated' || result === 'quit') {
        if (result === 'quit') markQuit();
        else relaunch();
        app.exit(0);
      } else if (result === 'conflict') {
        startNormalDesktop(launch);
      } else {
        void keychainDenied({
          whenReady: () => app.whenReady(),
          // A native modal box or sheet blocks Dock quits before Electron sees them (#490).
          ask: () => askInWindow(window(result === 'busy' ? 250 : 210), deniedBox(result)),
          markQuit,
          relaunch,
          exit: code => app.exit(code),
          onQuit: listener => { app.on('before-quit', listener); },
        });
      }
    });
  }
}

function startNormalDesktop(launch: NonNullable<ReturnType<typeof beginLaunch>>): void {
  // 3.1.81: before 'ready', so the system keyring is asked also on a desktop Chromium does not know (linux-keyring.ts).
  if (process.platform === 'linux') {
    const passwordStore = addedPasswordStore(process.platform, process.env, app.commandLine.hasSwitch('password-store'));
    if (passwordStore) app.commandLine.appendSwitch('password-store', passwordStore);
  }
  const composition = shouldFailStart(testData, process.env.WORKFORCE_TEST_FAIL_START)
    ? Promise.reject(new Error('Forced startup failure for testing.'))
    : import('./desktop.ts'); // loaded only for a start that goes on (resolves before 'ready')
  composition.catch(() => {}); // a failed load is reported below, once ready
  const restarted = launch.notice ?? (flags.restarted ? 'restarted' : undefined);
  let desktop: Desktop | null = null;
  let showWhenStarted = false; // a second launch arrived while this one was still starting
  const show = () => { if (desktop) desktop.show(); else showWhenStarted = true; };

  const linuxApp = process.platform === 'linux' && app.isPackaged && !testData;
  const settleMenu = () => { if (linuxApp) settleMenuEntry(linuxPackageDeps(app.getVersion())); };

  app.on('second-instance', (_event, argv, _folder, start) => {
    // The menu click after a .deb install still starts the old AppImage and arrives here, in the one already running.
    settleMenu();
    const appImage = process.env.APPIMAGE;
    if (linuxApp && appImage) void followPackage(launcherDeps(app, { platform: process.platform, testMode: false, name: app.getName(), company, dataDir: app.getPath('userData') }), appImage);
    secondStart(argv, desktop, show, () => takeScreen((start as { screen?: unknown } | null)?.screen));
  });
  app.on('activate', show);

  app.whenReady()
    .then(async () => {
      if (launch.notice === 'failing') launchNotice('failing', show); // before the start: one more crash in it would take the notice along
      const { startDesktop } = await composition;
      settleMenu(); // before desktop.ts registers the sign-in start
      desktop = await startDesktop({ background: flags.background, testData, company, companies });
      // the others once this one is up – or when it quits before (never while an update installs: the lock)
      const installing = () => installHoldOff(installLockTime(), Date.now());
      const onQuit = (listener: () => void) => { app.once('will-quit', () => { if (!installing()) listener(); }); };
      if (updated && companies) wakeWhenUp(desktop.runtimeUp, () => wakeCompanies(companies, company), { onQuit });
      // a minute later, or when it quits before, the closed ones get their wake helpers – at a sign-out or an update nothing starts any more
      const help = () => { if (companies && !installing() && closedGetHelpers(readRunState(app.getPath('userData'))?.by)) helpClosedCompanies(companies, company, bootAt, startHelper); };
      if (companies && app.isPackaged) wakeWhenUp(new Promise(() => {}), help, { limitMs: 60_000, onQuit });
      if (showWhenStarted) desktop.show();
      setTimeout(() => clearFails(app.getPath('userData'), process.pid), CRASH_WINDOW_MS).unref(); // it runs: earlier crashes are over
      if (restarted && restarted !== 'failing') launchNotice(restarted, show);
    })
    .catch((error) => reportStartFailure(error, flags.background && !showWhenStarted));
}

/** `unattended`: nobody pressed this start. It ends like a crash, and the next start waits by the same rule (company-need.ts);
 *  before its launch began nothing is counted, there the desktop broker's own pauses hold the next one (Waker.cs). */
function reportStartFailure(error: unknown, unattended: boolean): void {
  const message = error instanceof Error ? error.message : 'Unknown error.';
  console.error('Could not start:', message);
  if (unattended) { app.exit(1); return; }
  void failStart({ ...inWindows(), exit: code => app.exit(code), onQuit: listener => { app.on('before-quit', listener); } }, 'Could not start', message);
}
