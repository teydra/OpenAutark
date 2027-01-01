// Composition root of the Electron main process (started by index.ts once the app is ready): the runtime utility process
// and main's RpcClient, protocols, session guards, IPC, window, tray, updates, power events, "Keep agents running"
// (launcher-*.ts), close-to-tray, the emergency stop of all agent work (work-stop.ts), the hidden media and print windows,
// the side browser's driver, the AI cursor, the floating bubble (bubble-wiring.ts, float-bar*.ts), the desktop broker offer
// (broker-*.ts), the wake helper (sleeper.ts) and graceful quit (shutdown.ts). Another company (companies.ts) keeps its own
// folders, launcher task and title ("Autark – <label>") and updates itself like the first; main only opens the microphone.
// Owns: constructing and connecting the main-side modules. Never: business logic (runtime), UI decisions (renderer), long work on the main thread.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BaseWindow, BrowserWindow, Menu, MessageChannelMain, Notification, Tray, app, autoUpdater as nativeUpdater, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, nativeImage, powerMonitor,
  powerSaveBlocker, protocol, safeStorage, screen, session, shell, utilityProcess, type MessagePortMain,
} from 'electron';
import { IPC } from '../shared/api/desktop.ts';
import { appInfo, appPaths } from './app-paths.ts';
import { Capture, windowLayers } from './capture.ts';
import { copyAsFile, runHidden } from './clipboard-file.ts';
import { callCompany, companyArgs, openCompany, selfCommand, severalCompanies, spawnApp, startCompanyAfterQuit, startFlag, stopOtherCompanies } from './companies.ts';
import { electronCompanyMenus, windowTitle } from './company-menus.ts'; // 07.12.2026: companies side by side – the taskbar, dock and tray list
import { removeCompany, sweepRemoved } from './company-remove.ts';
import { wakeCleanup } from './wake-cleanup.ts'; // 21.12.2026: removed companies stay gone – their wake helpers end, leftover folders go
import { pickAndUpload, pickFolder } from './files-pick.ts';
import type { FileRef } from '../shared/model/system.ts';
import { MediaAnalyzer } from './media-analyzer.ts';
import { electronAnalyzerWindows } from './media-analyzer-window.ts';
import { MediaPreview } from './media-preview.ts';
import { PREVIEW_ORIGIN } from './media-preview-routes.ts';
import { callWindows } from './call-windows.ts';
import { pluginLooks } from './plugin-look-window.ts';
import { PdfPrinter, PRINT_ORIGIN } from './print-pdf.ts';
import { companySeen, homeWait } from './home-wait.ts';
import { HostServices } from './host-services.ts';
import { installQuietShell } from './quiet-shell.ts';
import { registerIpc } from './ipc.ts';
import { applyLauncher, launcherDeps } from './launcher-tasks.ts';
import { reportPowerSource } from './power-source.ts';
import { desktopBroker } from './broker-consent.ts'; // B-080; 02.12.2026: Autark's own consent dialog (main 8ae34b27)
import { storedBrokerVersions } from './broker-setup.ts';
import { dueFollower } from './launcher-windows.ts';
import { RunStateMarks, installHoldOff, installLockTime, launchMode } from './launcher.ts';
import { guardMainErrors } from './crash-guard.ts'; // 17.11.2026: an uncaught error is a main.log line, never Electron's dialog
import { openMainLog } from './main-log.ts';
import { ProtocolHandlers, registerProtocolHandlers } from './protocols/handlers.ts';
import { RendererLink } from './renderer-link.ts';
import { MemoryTrail } from './runtime-exit.ts';
import { RuntimeHost, type RuntimeChild } from './runtime-host.ts';
import { personTokenOf, RuntimeLink, runtimeEnv } from './runtime-link.ts';
import { watchRest } from './company-rest.ts'; import { MediaArm } from './security.ts'; // 23.12.2026: a still company rests
import { watchSessionEnd } from './session-end.ts';
import { guardAllContents, installSessionGuards } from './session-guards.ts';
import { SettingsView, changedPreferences } from './settings-view.ts';
import { desktopStop } from './shutdown.ts'; import { onOwnScreen, onPassingScreen, systemdEnds } from './linux-service.ts'; import { applyWaker, helperRuns, startSleeper, sleeperScript, wakeHelperExe } from './sleeper.ts'; // 19.11.2026: goodbye + wake helper
import { AppTray } from './tray.ts';
import { DesktopUpdates, inactiveUpdater, loadUpdater, settleAfterStart, siblingUpdates } from './updates-wiring.ts';
import { updateFromElsewhere } from './updates/update-elsewhere.ts';
import { MainWindow } from './window.ts';
import { WorkspaceBrowser } from './workspace-browser.ts';
import { wireMacRights } from './mac-rights/wiring.ts'; // 22.12.2026: macOS's rights in one window of Autark
import { setFillRpc } from './workspace-fill.ts';
import { SideDriver } from './side-driver/driver.ts'; // B-055 F1
import { SideCaster } from './side-driver/caster.ts'; // B-076
import { OWNER_ALIAS } from '../shared/model/people.ts';
import { companyLabel } from '../shared/model/companies.ts';
import { offersBetas } from '../shared/model/autark-releases.ts';
import { closeQuits } from '../shared/model/repair.ts';
import type { AppInfo } from '../shared/api/host-bridge.ts';
import { personalDownloads } from './workspace-downloads.ts';
import { WorkStopControl, type WorkStopRpc } from './work-stop.ts';
import { ScreenCursor, electronCursorOverlays } from './screen-cursor.ts'; // B-081
import { loadWindowState, saveWindowState } from './window-state.ts';
import { moonLayer } from './moon-layer.ts';
import { wireBubble, type BubbleWiring } from './bubble-wiring.ts'; // owner 18.11.2026: the floating to-do button
import { runsOnWayland } from './bubble-owner.ts'; // 08.12.2026: no bubble on Wayland
import { updateLinkAddress } from './updates/update-link.ts';
import { bubblePlaceFile } from './float-bar-kept.ts';

export interface DesktopOptions {
  background: boolean; // started at sign-in or by the launcher: tray + runtime, no window
  testData: string | null; // WORKFORCE_TEST_DATA: isolated profile, no network updater
  company: string | null; // B-072: another company's id (--company=<id>); null = the first company
  companies: AppInfo['companies'] | null; // B-072: where the companies live; null in a test profile
}

export interface Desktop {
  show(): void; requestStop(): void; startAgain(window: boolean | 'rest'): boolean; // a second start: true while this one ends (shutdown.ts)
  /** Settles when this company's runtime is up for the first time (index.ts wakes the other companies after an update then). */
  runtimeUp: Promise<void>;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : 'error');

export async function startDesktop(options: DesktopOptions): Promise<Desktop> {
  const testMode = options.testData !== null;
  const platform = process.platform, wayland = runsOnWayland(platform, app.commandLine.getSwitchValue('ozone-platform'));
  const productName = app.getName();
  if (platform === 'win32') app.setAppUserModelId('com.teydralab.workforce');
  if (platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  guardAllContents(app);

  const paths = appPaths({ appPath: app.getAppPath(), userData: app.getPath('userData') });
  const log = openMainLog(paths.logs, !app.isPackaged);
  guardMainErrors(process, line => log.line(line));
  const runMarks = new RunStateMarks(paths.data, line => log.line(line)); // B-044: every deliberate quit is marked (launcher.ts)
  installQuietShell(shell, testMode && process.env.WORKFORCE_TEST_QUIET_SHELL === '1', log);
  log.line(`starting ${app.getVersion()}${app.isPackaged ? '' : ' (development)'}${testMode ? ' (test data)' : ''}`);

  const media = new MediaArm();
  const link = new RuntimeLink<MessagePortMain>();
  setFillRpc(link.rpc); // B-078 D20: "Fill login" reaches secrets.fillLogin over main's own link
  const settings = new SettingsView(link.rpc);
  const company = options.company, companies = options.companies ?? undefined;
  const start = testMode ? undefined : startFlag(process.argv); // B-078: the "+" menu's --start=join (none in a test profile)
  let several = companies ? severalCompanies(companies) : false; // 07.12.2026: then the first company names itself too
  const home = homeWait(paths.data, { bubble: () => bubble.start(), workStop: () => { void workStop.start().catch(error => log.line(`agent work stop state not loaded: ${errorText(error)}`)); }, began: () => renderer.send(IPC.bubbleState, bubble.state()) }); // before the first company: none of the two, no sign-in start, no wake helper
  const title = () => windowTitle(productName, Boolean(company) || several, home.waits() ? null : settings.current);
  let updates: DesktopUpdates | null = null;
  const renderer = new RendererLink({
    log: line => log.line(line),
    onReadyChange: () => updates?.reevaluate(),
    onLoaded: () => {
      renderer.send(IPC.runtimeStatus, link.status);
      if (updates) renderer.send(IPC.updateState, updates.state());
      retitle(); home.shown(); renderer.send(IPC.bubbleState, bubble.state()); // the page's <title> replaced the window's; 18.11.: the float bar after the main page (it is the first window); CEO 17.12.2026: a company waiting for the lock shows the icon too (the page asked before the lock was there)
    },
  });

  // ---------------------------------------------------------------- capture
  let appWindow: MainWindow | null = null;
  const macRights = wireMacRights({ testMode, first: !company, dir: companies?.first ?? paths.data, icon: paths.icon, args: companyArgs(company), changed: status => renderer.send(IPC.macRightsState, status), quitting: () => stop.closing(), quit: () => stop.requestStop(), log: line => log.line(line) }), offerRights = () => { if (appWindow?.focused && settings.current?.onboarding.step === 'done') macRights?.offer(); };
  // Hidden windows, each in a private session – never the person's window: MM4 video keyframes, sound and images
  // (media-analyzer.ts), light video preview copies (media-preview.ts) and the script-less PDF printer (print-pdf.ts).
  const hiddenElectron = { BrowserWindow, fromPartition: (partition: string, partitionOptions: { cache: boolean }) => session.fromPartition(partition, partitionOptions) };
  const mediaAnalyzer = new MediaAnalyzer({ open: electronAnalyzerWindows(hiddenElectron), blobsDir: paths.blobs });
  const mediaPreview = new MediaPreview({ open: electronAnalyzerWindows(hiddenElectron, { partition: 'wf-media-preview', origin: PREVIEW_ORIGIN }), blobsDir: paths.blobs, dir: paths.previews, script: () => readFileSync(paths.previewPage, 'utf8') });
  const pdfPrinter = new PdfPrinter({ open: electronAnalyzerWindows(hiddenElectron, { partition: 'wf-print', origin: PRINT_ORIGIN, javascript: false }) });
  const looks = pluginLooks(hiddenElectron, paths, link.rpc); // 25.12.2026: a plugin's dashboard as pictures
  const capture = new Capture({
    screen, platform: process.platform,
    getSources: async sourceOptions => { macRights?.mayLook(); return desktopCapturer.getSources(sourceOptions); },
    appContents: () => appWindow?.browserWindow?.webContents ?? null,
    // B-055: the feedback shot includes the side browser's native view (capture.ts windowLayers)
    appLayers: () => windowLayers(appWindow?.browserWindow ?? null),
    fromBitmap: (data, size) => nativeImage.createFromBitmap(Buffer.from(data.buffer, data.byteOffset, data.byteLength), size),
  });

  const inCalls = callWindows({ ...hiddenElectron, screens: () => capture.screens(), getSources: async sourceOptions => { macRights?.mayLook(); return desktopCapturer.getSources(sourceOptions); } }, paths); // 19.12.2026

  // ---------------------------------------------------------------- tray, host services, runtime
  const tray = new AppTray({
    electron: { Tray, Menu, nativeImage },
    iconPath: paths.icon,
    get name() { return title(); }, // read at each tooltip update: a company's label follows its profile
    platform,
    onOpen: () => appWindow?.show(),
    onQuit: () => stop.requestStop(),
    onStopWork: () => { void workStop.stop(); },
    onResumeWork: () => { void workStop.resume(); }, onMoonwalk: () => bubble.handle('moonwalk'), onBubble: show => bubble.show(show), // 19.11.2026: Show/Hide bubble
  });
  let badge = 0;
  /** B-072: another company (07.12.2026: every one, once there are several) names itself in the window title and the tray tooltip ("Autark – <label>"). */
  const retitle = () => {
    appWindow?.browserWindow?.setTitle(title());
    tray.setBadge(badge); // the tooltip reads the name again
  };
  const companyMenus = companies ? electronCompanyMenus({ app, Menu }, { platform, current: company, list: async () => (await link.rpc.call('companies.list')).companies, command: selfCommand, spawn: spawnApp,
    show: () => appWindow?.show(), setTray: items => tray.setCompanies(items), onSeveral: next => { if (next !== several) { several = next; retitle(); } }, log: line => log.line(line) }) : null;
  const icon = platform === 'darwin' ? {} : { icon: paths.icon };
  const notices: Record<string, object> = {}; // each kind's last notice is kept until the next: a collected Notification loses its click handler
  const notify = (kind: string, onClick?: () => void) => (title: string, body: string) => {
    if (!Notification.isSupported()) return;
    const notice = new Notification({ title, body, ...icon });
    if (onClick) notice.on('click', onClick);
    notices[kind] = notice;
    notice.show();
  };
  // B-072: "Stop all agent work" stops every company on this PC – one of them holds the global shortcut (companies.ts)
  const workRpc: WorkStopRpc = {
    call: (method, params, timeoutMs) => {
      if (method === 'work.stop' && companies) void stopOtherCompanies(companies, paths.data);
      return link.rpc.call(method, params, timeoutMs);
    },
    on: (event, listener) => link.rpc.on(event, listener),
    subscribe: topic => link.rpc.subscribe(topic),
  };
  const workStop = new WorkStopControl({
    rpc: workRpc,
    shortcut: globalShortcut,
    tray,
    notify: notify('work', () => appWindow?.show()),
    log: line => log.line(line),
  });
  // 16.11.2026: a removed company's folder goes to the recycle bin once it has ended (company-remove.ts) – at this start, after a removal
  // asked here, and at a second start (a removed company's window handed over to this one). 21.12.2026: its wake helper ends first (wake-cleanup.ts)
  const wakes = wakeCleanup({ companies, platform, packaged: app.isPackaged, testMode, localAppData: process.env.LOCALAPPDATA, trash: folder => shell.trashItem(folder), log: line => log.line(line) });
  const sweepCompanies = () => (companies ? sweepRemoved({
    companies, now: Date.now, trash: folder => shell.trashItem(folder), log: line => log.line(line), notify: notify('company'), unwake: wakes.unwake,
    unregister: (id, dir) => applyLauncher('off', launcherDeps(app, { platform, testMode, name: productName, company: id, dataDir: dir, log: line => log.line(line) })),
  }) : Promise.resolve([]));
  if (companies) app.on('second-instance', () => { void sweepCompanies(); void companyMenus?.refresh(); });
  // B-081: the AI cursor over this PC's screen while an agent moves the real pointer (computer use; Windows)
  const screenCursor = new ScreenCursor({
    rpc: link.rpc, platform, displays: () => screen.getAllDisplays(), toDip: point => screen.screenToDipPoint(point), open: electronCursorOverlays({ BrowserWindow, log: line => log.line(line) }),
  });
  let workspaceBrowser: WorkspaceBrowser | null = null; // B-055 F1: agents in the person's side browser (main/side-driver)
  const sideDriver = new SideDriver({
    browser: () => workspaceBrowser,
    pointer: point => link.pointer(point), // host bridge 'pointer' → the runtime's pointer hub
    person: () => ({ kind: 'person', id: OWNER_ALIAS, name: settings.current?.profile?.name?.trim() || 'Owner' }),
  });
  // B-076: a side tab watched from another PC or a phone – its picture goes to the runtime, its input comes back
  const caster = new SideCaster({
    tab: id => sideDriver.side(id), keep: id => workspaceBrowser?.sideKeep(id), release: id => workspaceBrowser?.sideRelease(id), send: update => link.sideView(update), here: () => ({ idleMs: powerMonitor.getSystemIdleTime() * 1000, focused: appWindow?.focused ?? false }),
    size: (id, box) => workspaceBrowser?.sideSize(id, box) ?? false, lend: (id, on) => workspaceBrowser?.sideLend(id, on) ?? false, // B-081: the watched page takes the watcher's box
  });
  const memoryTrail = new MemoryTrail(() => process.getSystemMemoryInfo()); // 22.12.2026: the line about a runtime that died names the memory before it
  const host = new HostServices({
    safeStorage,
    shell,
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    powerSaveBlocker,
    createNotification: notification => (Notification.isSupported() ? new Notification({ ...notification, ...icon }) : null),
    setBadgeCount: count => app.setBadgeCount(count),
    capture,
    media: {
      analyze: (request) => mediaAnalyzer.analyze(request), audio: (request) => mediaAnalyzer.audio(request, mediaPreview),
      image: (request) => mediaAnalyzer.image(request), preview: (request) => mediaPreview.preview(request), // 17.11.2026
    }, pdf: (html) => pdfPrinter.print(html), // 08.12.2026: print-pdf.ts
    ...inCalls.asks, look: ask => looks.look(ask), macRights: macRights && (need => macRights.need(need)),
    sideBrowser: call => sideDriver.call(call), // B-055 F1: checks every field itself
    sideView: { cast: args => caster.cast(args), input: args => caster.input(args), nav: args => caster.nav(args) }, // B-076
    memory: { read: () => memoryTrail.read(), relieve: () => workspaceBrowser?.relieve() ?? 0 }, // 08.12.2026: the turn gate's commit reading and relief (host-services.ts)
    window: {
      focused: () => appWindow?.focused ?? false,
      show: () => appWindow?.show(),
      navigate: request => renderer.sendWhenLoaded(IPC.navigate, request),
    },
    onBadge: count => { badge = count; tray.setBadge(count); },
    // B-072: opening a company (companies.ts): its window opens – 07.12.2026: beside this one, which stays open
    openCompany: companies ? args => openCompany(args, { dir: companies.dir, current: company, spawn: spawnApp, show: () => appWindow?.show() }) : undefined,
    // 16.11.2026: taking a company off this PC (company-remove.ts); this one quits after the answer where it goes itself
    removeCompany: companies ? args => removeCompany(args, {
      companies, current: company, now: Date.now, visible: () => appWindow?.browserWindow?.isVisible() ?? false, spawn: spawnApp, quit: () => stop.requestStop(),
      call: (dir, id, stop) => callCompany(dir, 'companies.remove', { id, ...(stop ? { stop } : {}) }), sweep: () => { void sweepCompanies(); },
    }) : undefined,
    update: () => updateFromElsewhere(updates, line => log.line(line)), // 19.11.2026: app.update / system.update {device}
    // B-080: app.install / system.install – a build installed the way an update installs (updates-wiring.ts installFile)
    install: async installer => {
      try {
        if (!updates) throw new Error('the updater wiring is not ready');
        await updates.installFile(installer);
      } catch (error) {
        log.line(`install from a file failed: ${errorText(error)}`);
        // installFile's own refusals told the runtime already (cancelInstall); without the wiring this does.
        if (!updates) void link.rpc.call('system.prepareRestart', { cancel: true }).catch(() => undefined);
      }
    },
  });
  const runtimeHost = new RuntimeHost<MessagePortMain>({
    // UtilityProcess.stdout is typed as NodeJS.ReadableStream; it is a stream.Readable at runtime.
    fork: (modulePath, args, forkOptions) => utilityProcess.fork(modulePath, args, forkOptions) as unknown as RuntimeChild,
    createChannel: () => new MessageChannelMain(),
    modulePath: paths.runtime,
    env: runtimeEnv(process.env, paths.data, app.getPreferredSystemLanguages()[0]), // F07: the display language, not the regional format
    token: randomBytes(32).toString('hex'), personToken: personTokenOf(process.env), // FX1: a test profile's only
    app: { ...appInfo({ version: app.getVersion(), packaged: app.isPackaged, paths, executable: process.execPath, companies, noSandbox: app.commandLine.hasSwitch('no-sandbox') }), ...(start ? { start } : {}), pid: process.pid }, // B-080: pid – install records
    handle: request => host.handle(request),
    quitting: () => !!runMarks.by,
    onStatus: status => link.handleStatus(status),
    log: log.sink, logLine: line => log.line(line), memoryWords: () => memoryTrail.words(),
  });
  link.bind(runtimeHost);
  const runtimeUp = new Promise<void>(resolve => {
    const off = link.onChange(status => { if (status.state === 'up') { off(); resolve(); } });
  });
  link.onChange(status => {
    renderer.send(IPC.runtimeStatus, status);
    if (status.state === 'up') void settings.start().catch(error => log.line(`settings not loaded: ${errorText(error)}`));
    if (status.state === 'up') { home.up(status.waits); void screenCursor.start().catch(error => log.line(`screen cursor not started: ${errorText(error)}`)); void companyMenus?.refresh(); } // B-081; 07.12.2026: the companies in the taskbar, dock and tray
    if (status.state === 'restarting' || status.state === 'stopped') { host.releaseAll(); workStop.reset(); caster.stopAll(); inCalls.endPictures(); }
  });

  // ---------------------------------------------------------------- updates
  const quitForHelper = (launch?: { quitReadyLine?: string }) => stop.requestStop('update', launch?.quitReadyLine);
  // Every company has its updater, one of them runs it for all (updates/update-share.ts); the helper starts the one that pressed Update again.
  const updater = app.isPackaged && !testMode
    ? await loadUpdater(quitForHelper, line => log.line(line), () => companyArgs(updates?.reopens === undefined ? company : updates.reopens))
      .catch((error: unknown) => { log.line(`updater not available: ${errorText(error)}`); return undefined; }) // the app still starts, without updates
    : undefined;
  const updateLink = updater && updateLinkAddress({ platform, home: os.homedir(), product: productName, packaged: app.isPackaged });
  const desktopUpdates = new DesktopUpdates({
    updater: updater ?? inactiveUpdater(),
    packaged: app.isPackaged,
    enabled: !!updater,
    share: updateLink ? { address: updateLink, companyId: company ?? null, company: () => companyLabel(settings.current?.profile), installing: () => installHoldOff(installLockTime(), Date.now()), quit: () => quitForHelper() } : undefined,
    platform,
    arch: process.arch,
    version: app.getVersion(),
    autoDownload: () => true, // updates always download by themselves
    beta: () => offersBetas(platform) && settings.preferences().betaVersions,
    renderer,
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    runtime: {
      readiness: () => link.rpc.call('system.restartReadiness'),
      prepareRestart: async (cancel, to) => { await link.rpc.call('system.prepareRestart', cancel ? { cancel: true } : to ? { to } : {}, 30_000); },
      stop: reason => link.stop(reason), bye: (reason) => link.rpc.call('devices.bye', { reason }), // 19.11.2026: linked PCs hear "Updating…"
      start: () => link.start(),
    },
    install: { pid: process.pid, exe: process.execPath, appImage: process.env.APPIMAGE, logs: paths.logs, quit: quitForHelper, args: companyArgs(company) }, // B-080: installFile
    publish: state => {
      renderer.send(IPC.updateState, state);
      link.event('update.state', state);
    },
    openExternal: url => shell.openExternal(url), // the manual download (https only: updates-wiring.ts)
    log: line => log.line(line),
  });
  updates = desktopUpdates;
  const updatesHearRuntime = siblingUpdates(link.rpc, desktopUpdates); // F25: a linked own PC's version, a not-landed install
  link.onChange(status => { if (status.state === 'up') updatesHearRuntime(); });
  if (link.isUp) updatesHearRuntime(); // it came up while the updater loaded

  // ---------------------------------------------------------------- settings reactions
  const launcher = launcherDeps(app, { platform, testMode, name: productName, company, dataDir: paths.data, wake: () => settings.current?.preferences.wakeForWork !== false, log: line => log.line(line) }), task = dueFollower(() => !home.waits() && settings.preferences().openAtLogin, launcher); // 16.12.2026 "Wake this PC for scheduled work"
  // B-080: the desktop broker – checked at a start with a window, set up only after "Set up now" (broker-setup.ts); F03: report
  const broker = desktopBroker({ platform, packaged: app.isPackaged, testMode, background: options.background, root: paths.root, exe: process.execPath, localAppData: process.env.LOCALAPPDATA, versions: () => storedBrokerVersions(process.env), window: () => appWindow, dialog, log: line => log.line(line), report: setup => link.event('broker.setup', setup), changed: status => renderer.send(IPC.brokerState, status) });
  const waker = { platform, packaged: app.isPackaged, testMode, localAppData: process.env.LOCALAPPDATA, exe: process.execPath, script: sleeperScript(path.dirname(paths.runtime)), helper: wakeHelperExe(paths.root, platform), dataDir: paths.data, args: companyArgs(company), log: (line: string) => log.line(line) };
  const stopPowerSource = reportPowerSource(powerMonitor, source => link.power(source)); // mains or battery for the runtime's one keep-awake rule (runtime/day/keep-awake.ts)
  settings.onChange((next, before) => {
    const previous = home.before(before, next), changed = changedPreferences(next, previous), prefs = settings.preferences(), inHome = home.waits(), registers = !inHome || !previous; // a home takes back what an older version registered, once
    if (!previous || next.profile?.company !== previous.profile?.company || next.profile?.name !== previous.profile?.name) { retitle(); void companyMenus?.refresh(); }
    if (changed.includes('theme')) appWindow?.applyTheme(prefs.theme);
    if (prefs.betaVersions !== (previous?.preferences.betaVersions ?? false)) desktopUpdates.channelChanged();
    const wakeHelper = next.devices?.wakeHelper !== false, wakeChanged = !previous || wakeHelper !== (previous.devices?.wakeHelper !== false); // 0.3.19: "Wake while closed"
    if (registers && (changed.includes('openAtLogin') || wakeChanged || next.preferences.wakeForWork !== previous?.preferences.wakeForWork)) { void task.write(() => applyLauncher(inHome ? 'off' : launchMode(prefs.openAtLogin, wakeHelper), launcher)); task.arm(); } // B-044 "Keep agents running"; wake
    if (registers && wakeChanged) void applyWaker(!inHome && wakeHelper, waker); if (previous?.onboarding.step !== 'done') offerRights(); if (next.voice?.hey !== previous?.voice?.hey) bubble.wake(); broker.heard(next); // the broker's waker registration (sleeper.ts); right after the first run's Start; "Hey Autark" switched
  });

  // ---------------------------------------------------------------- window
  const mainWindow = new MainWindow({
    paths, title: title(), company: () => companySeen(paths.data),
    closing: () => stop.closing(), ending: () => stop.startAgain(true, true),
    platform, noBubble: wayland, // no pill would show a call: a close while voice is live minimizes
    devTools: !app.isPackaged,
    renderer,
    state: await loadWindowState(paths.windowState),
    saveState: state => { void saveWindowState(paths.windowState, state); },
    // Close ≠ quit: the picker, tray and runtime keep running until Quit. Only over the start notice it is: the next open is then a new start.
    onClosed: () => { media.disarm(); void link.rpc.call('repair.state').then(state => { if (closeQuits(state) && !mainWindow.browserWindow && !stop.closing()) stop.requestStop(); }, () => undefined); },
    onFocus: () => { desktopUpdates.focused(); companyMenus?.focused(); offerRights(); }, // at most one update check per 15 min (update-service.ts); the company list every 30 s
    log: line => log.line(line),
  });
  appWindow = mainWindow;
  workspaceBrowser = new WorkspaceBrowser(() => mainWindow.browserWindow, { // tabs and panels survive restarts
    onTab: (id, contents) => sideDriver.tab(id, contents), guard: sideDriver.guardHooks(), // B-055 F1; 25.11.2026: Secure mode's guard (workspace-guard.ts)
    keep: id => caster.watched(id), // B-076: a page watched from another PC or a phone stays loaded
    pick: (id, on) => void sideDriver.pick(id, on), // B-081: the Pin button – the tab's element picker (side-driver/pick-script.ts)
    tabsFile: path.join(paths.data, 'side-tabs.json'), sitePreload: paths.sitePreload,
    oldTabsFile: path.join(paths.data, 'workspace-tabs.json'),
    historyFile: path.join(paths.data, 'browser-history.json'),
    zoomFile: path.join(paths.data, 'workspace-zoom.json'),
    // B-044: the person's downloads go to the runtime's workspace (runtime/system/paths.ts; another company's own: runtime/root/companies.ts)
    downloadsDir: personalDownloads(options.testData || company ? path.join(paths.data, 'workspace') : path.join(os.homedir(), 'Workforce')),
  });

  // ---------------------------------------------------------------- protocols, guards, IPC
  registerProtocolHandlers(protocol, new ProtocolHandlers({
    uiDir: paths.ui,
    sandboxLibDir: paths.sandboxLib,
    blobsDir: paths.blobs,
    appHtml: async (messageId, blockIndex) => {
      await link.rpc.ready(15_000);
      return (await link.rpc.call('blocks.appHtml', { messageId, blockIndex })).html;
    },
    pageHtml: async (name) => { await link.rpc.ready(15_000); return (await link.rpc.call('pages.read', { name })).html; },
    pluginDocument: async (id) => { await link.rpc.ready(15_000); return link.rpc.call('plugins.open', { id }); },
  }));
  installSessionGuards(session.defaultSession, {
    media,
    appContentsId: () => mainWindow.contentsId,
    appMainFrame: () => mainWindow.mainFrame,
    screenSources: async () => { macRights?.mayLook(true); return desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }); },
    primaryDisplayId: () => screen.getPrimaryDisplay().id,
    platform,
    log: line => log.line(line),
  });
  const showOpenDialog = (dialogOptions: Electron.OpenDialogOptions) => (mainWindow.browserWindow ? dialog.showOpenDialog(mainWindow.browserWindow, dialogOptions) : dialog.showOpenDialog(dialogOptions));
  registerIpc(ipcMain, {
    windowContentsId: () => mainWindow.contentsId,
    runtime: { desktopPort: () => link.desktopPort(), status: () => link.status },
    updates: { state: () => desktopUpdates.state(), apply: () => desktopUpdates.apply(), check: () => desktopUpdates.check(), defer: () => desktopUpdates.defer(), setRendererReady: ready => renderer.setReady(ready) },
    restartAck: (id, ok) => renderer.ack(id, ok), restartStep: (id, step) => renderer.step(id, step),
    armMedia: kinds => media.arm(kinds),
    capture: { window: () => capture.windowDataUrl(), screen: () => capture.screenDataUrl() },
    files: {
      // large recordings are streamed into the blob store: 10 min
      pick: (kind, chat) => pickAndUpload(kind, { showOpenDialog, upload: (file): Promise<FileRef> => link.rpc.call('files.uploadPath', { ...chat, path: file }, 10 * 60_000) }),
      pickFolder: purpose => pickFolder(purpose, { showOpenDialog }),
      open: async (id, reveal) => { await link.rpc.call('files.open', { id, reveal }); },
    },
    online: () => link.power('online'), // B-044: the window's network came back (chat re-delivery in the runtime)
    clipboardWrite: async text => clipboard.writeText(text),
    clipboardFile: (name, text) => copyAsFile(name, text, { platform: process.platform, env: process.env, temp: os.tmpdir(), run: runHidden }),
    openExternal: url => shell.openExternal(url),
    titleBarLayout: layout => mainWindow.setTitleBarLayout(layout),
    voiceLive: on => mainWindow.setVoiceLive(on), bubbleCall: call => bubble.call(call), bubbleHandle: step => bubble.handle(step), bubbleHome: at => bubble.home(at), bubbleState: () => bubble.state(), // 19.11.2026; 0.3.20: the rail icon; Settings' Wayland line
    broker, macRights, log: line => log.line(line),
  });

  // ---------------------------------------------------------------- power events
  powerMonitor.on('suspend', () => link.power('suspend')); powerMonitor.on('resume', () => { link.power('resume'); desktopUpdates.resumed(); bubble.wake(); });
  powerMonitor.on('lock-screen', () => link.power('lock')); powerMonitor.on('unlock-screen', () => { link.power('unlock'); bubble.wake(); });

  // ---------------------------------------------------------------- graceful quit
  const stop = desktopStop({
    marks: runMarks, updates: desktopUpdates, installLockTime, systemdEnds: () => systemdEnds(platform), log,
    cleanup: [() => macRights?.dispose(), () => workStop.dispose(), () => screenCursor.dispose(), () => bubble.close(), () => moonMarks.close(), () => { mediaAnalyzer.dispose(); mediaPreview.dispose(); pdfPrinter.dispose(); inCalls.dispose(); looks.dispose(); }, () => workspaceBrowser?.dispose()],
    flushDrafts: ms => renderer.prepareRestart(ms),
    bye: (reason, ms, rests) => link.rpc.call('devices.bye', { reason, ...(rests ? { rests } : {}) }, ms),
    stopRuntime: ms => runtimeHost.stop('quit', ms),
    startSleeper: () => !home.isHome() && startSleeper(waker),
    releasePower: () => { stopPowerSource(); host.releaseAll(); },
    destroyTray: () => tray.destroy(),
    armDueStart: (by, ms) => task.quit(by, ms),
    appendSwitch: name => app.commandLine.appendSwitch(name),
    again: window => startCompanyAfterQuit(company, window, next => app.relaunch(next)), quit: () => app.quit(), exit: () => app.exit(0),
  });
  app.on('before-quit', stop.beforeQuit);
  nativeUpdater.on('before-quit-for-update', stop.beforeUpdate);
  watchSessionEnd({ platform, app, powerMonitor, BaseWindow }, () => stop.requestStop('system'), line => log.line(line));

  const moonMarks = moonLayer({ electron: { BrowserWindow, session, screen }, platform, rpc: link.rpc,
    follow: take => link.rpc.on('moonwalk.marks', take), panel: () => bubble.moonBounds(), log: line => log.line(line) });
  const bubble: BubbleWiring = wireBubble({ BrowserWindow, session, screen, globalShortcut, nativeImage }, {
    rpc: link.rpc, followMoon: take => link.rpc.on('moonwalk.state', take), moonSettings: () => settings.current?.moonwalk, capture, window: mainWindow, renderer, tray, closing: () => stop.closing(), log: line => log.line(line), loaderCss: () => readFileSync(paths.loaderCss, 'utf8'), hey: { on: () => platform === 'win32' && settings.current?.voice?.hey === true, locked: () => !/^(active|idle)$/.test(powerMonitor.getSystemIdleState(1)), net: () => readFileSync(paths.heyNet) },
    file: testMode ? path.join(paths.data, 'float-bar.json') : bubblePlaceFile(app.getPath('appData'), productName, app.isPackaged), // 18.12.2026: one place per person, as there is one bubble
    oldFile: path.join(companies?.first ?? paths.data, 'float-bar.json'), // the one from before
    lock: { platform, home: os.homedir(), product: productName, packaged: app.isPackaged }, first: !company, wayland, unseen: onOwnScreen(), testMode,
  });
  if (options.background) home.shown();
  // ---------------------------------------------------------------- go
  runtimeHost.start(); tray.create();
  watchRest({ packaged: app.isPackaged, waker, holds: () => helperRuns(waker.helper), wakeHelper: () => settings.current ? settings.current.devices?.wakeHelper !== false : undefined, window: () => mainWindow.keeps, bubble: () => bubble.keeps(), passingScreen: onPassingScreen(), unseen: onOwnScreen(), appImage: !!process.env.APPIMAGE, updating: () => desktopUpdates.phase !== 'active' || ['checking', 'downloading', 'installing'].includes(desktopUpdates.state().status) || installHoldOff(installLockTime(), Date.now()), ask: still => link.rpc.call('system.restReadiness', { still }), rest: awake => stop.rest(awake), log: line => log.line(line) }); // 23.12.2026: a still company gives its memory back
  void sweepCompanies().then(() => wakes.leftovers()); // a company removed before this start, then folders and wake registrations without one
  desktopUpdates.start();
  if (!company) settleAfterStart({ dataDir: paths.data, version: app.getVersion(), launcher, log: line => log.line(line) }); // a Mac self-update's leftovers
  if (!options.background) mainWindow.show();
  return { show: () => mainWindow.show(), requestStop: () => stop.requestStop(), startAgain: window => stop.startAgain(window), runtimeUp };
}
