// The runtime composition root: builds all services (compose/services.ts) and the client-
// facing network (compose/network.ts), runs crash/restart reconciliation, starts the event-
// driven parts (scheduler timer, account monitor, peer listener, sync and mesh, catalog, the owner's default
// 1:1 with an archived agent kept in step – chat/direct.ts keepArchivedDirects – and, B-080, last of all the dispatcher, right before 'ready')
// and shuts everything down in order. A staged restore is applied before the database opens. Used by the Electron utility process (entry-electron.ts) and the
// headless CLI (cli.ts) alike. The restore call and the stop steps live in compose/lifecycle.ts.
// For a user without a company yet, the steps named `prepare` and `begin` wait (onboarding/home-steps.ts).
// Owns: the start order, what a host power event restarts (afterPower) and when the stop runs. Never: business logic; never polls.

import { settleHeld } from './agents/held-turns.ts';
import { recoverTurns } from './agents/turn-wakes.ts';
import { privateFile, startupOwnership } from '../host/company-ownership.ts';
import { adoptSchedules } from './tasks/old-schedules.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ClientScope } from '../shared/api/protocol.ts';
import type { PowerEvent } from '../shared/api/host-bridge.ts';
import type { RuntimeServices } from './contracts.ts';
import type { Host } from './host.ts';
import type { RpcConnection } from './rpc/connection.ts';
import { answersFirst } from './system/answers-first.ts';
import { createPaths, ensurePaths } from './system/paths.ts';
import { laps } from './system/laps.ts';
import { FileLogger } from './system/log.ts';
import { systemClock } from './system/clock.ts';
import { createCore, type Core } from './compose/services.ts';
import { createNetwork, type Network, type NetworkOptions } from './compose/network.ts';
import { restoreAtStart, runStopSteps, stopSteps } from './compose/lifecycle.ts';
import { keepPrivateChats } from './chat/agent-space.ts';
import { firstDirect, keepArchivedDirects } from './chat/direct.ts';
import { settleAllQuotes } from './chat/kept-quotes.ts';
import { startOldLines } from './chat/old-lines.ts';
import { recordStart } from './system/install-record.ts';
import { clearBrowserTmp } from './secrets/browser-copy.ts';
import { clearBodies } from './engines/claude/bodies.ts';
import { sendUpdateNote } from './system/update-note.ts';
import { giveTeamFaceTasks } from './org/own-face.ts';
import { givePictureTask } from './org/picture-task.ts';
import { recoveryRuns } from './splits/reconcile.ts'; // B-057
import { reviewTexts } from './context/prompt-updates.ts';
import { giveFeedTasks } from './texts/tasks.ts';
import { endSecondOnes } from './tasks/once.ts';
import { endCopyTasks, giveCopyTask, startDataTasks } from './db/quarantine-task.ts';
import { finishPreUpdateCopy } from './db/upgrade.ts';
import { markNewCompany } from './company/keys.ts';
import { foundAsked } from './remote/asked-company.ts';
import { companyBegins, homeSteps } from './onboarding/home-steps.ts';
import { inHome, publishHome, startHome } from './onboarding/user-home.ts';
import { startFirstAnswer } from './onboarding/first-answer.ts';
import { resumeStart, startOwed } from './onboarding/service.ts';
import { useSignInForGitHubApps } from './github/connected-app.ts';
import { followProfile, profileLogins } from './root/profiles.ts';
import { startOwnPicture } from './root/own-picture.ts';
import { askedStart } from './devices/connect.ts';
import { afterLoading } from './remote/loading.ts';
import { firstPulled, startSync } from './devices/sync/service.ts';
import { wakeWhenBack } from './devices/back-wake.ts';
import { startMyId, type MyIdStart } from './person/start.ts'; // 23.12.2026: the person's own My ID
import { startMoves } from './agents/move.ts'; // Umzug 21.11.2026
import { startRouteAnswers } from './agents/route-ask.ts';
import { afterFirstStart } from './agents/work-stop.ts';
import { startContextAnswers } from './context/context-ask.ts';
import { startHearingAnswers } from './voice/linked-hearing.ts';
import { endCallsLeftOpen, finishRecordings } from './calls/wiring.ts';
import { ensurePwsh } from './accounts/install.ts'; // B-080 wave 3
import { startProofs } from './accounts/proof.ts';
import { startPosixShellProbe } from './engines/posix-shell.ts'; // task_ss5jx8n6
import { isPhoneCli } from '../shared/model/providers.ts';
import { keepClisCurrent, type UpdatedCli } from './engines/cli-update.ts'; // a provider's new model comes with a new Claude Code or Codex
import { programsFolder } from './root/companies.ts'; // 22.12.2026: Autark's own CLI copies (accounts/programs.ts)
import { planFrom } from './devices/sync/employee.ts'; // 22.11.2026: a plan that came from the company this PC works for
import { warmCatalog } from './library/catalog.ts'; // 04.12.2026: the public library's local catalogue
import { userHomes } from '../shared/model/my-id.ts';

import { startCompanyPicture } from './router/digest.ts';
import { pictureModel } from './router/digest-model.ts';
import { Watches } from './watch/service.ts';

export interface RuntimeOptions {
  host: Host;
  dataDir: string;
  resourcesDir: string; // shipped resources (agents, modes, skills, prompts, model priors)
  staticDir: string; // built UI (app/ui) served to the PWA/phone
  workspaceDir?: string;
  launchToken: string;
  /** FX1 19.11.2026: owner scope marked `person` (http/types.ts) – memory only, never in runtime.json. */
  personToken?: string;
  version: string;
  fakeEngine?: boolean;
  /** Tests: My ID on, against their own server (person/start.ts). */
  myId?: MyIdStart;
  port?: number;
  consoleLog?: boolean;
  /** Peer listener mode for this process (CLI `--peer lan|tailscale|self|off`; 'self' is no setting); default settings.devices.peer. */
  peer?: 'lan' | 'tailscale' | 'self' | 'off';
  /** 2.1.87: the meeting server for this process (CLI `--relay`, AUTARK_RELAY; '' = off); default settings.devices.relay. */
  relay?: string;
  /** Tests: public relays of their own (devices/connect.ts). */
  find?: NetworkOptions['find'];
}

export interface Runtime {
  services: RuntimeServices;
  core: Core;
  network: Network;
  port: number;
  /** Serves owner-scope (or device-scope) RPC on a connection (MessagePort, test pipe …). */
  attach(connection: RpcConnection, scope?: ClientScope): () => void;
  shutdown(reason: 'quit' | 'update' | 'signal'): Promise<void>;
}

export async function createRuntime(options: RuntimeOptions): Promise<Runtime> {
  const startedAt = Date.now();
  let paths;
  {
    using startup = startupOwnership(options.dataDir);
    paths = createPaths({ data: options.dataDir, resources: options.resourcesDir, workspace: options.workspaceDir, accounts: profileLogins(options.host.app) });
    ensurePaths(paths);
  }
  const log = new FileLogger({ dir: paths.logs, clock: systemClock, console: options.consoleLog ?? false });
  // 6.1.50: on a full PC it goes before the builds and shells of its agents. Not in a test, which may share the PC with the app in use.
  const first = !options.fakeEngine && answersFirst();
  log.info('runtime starting', { version: options.version, host: options.host.kind, first });
  // task_ss5jx8n6: which bash works on this Windows PC (Git Bash, else WSL, else none – engines/posix-shell.ts), once per
  // start and beside the start steps below, so the first turns' shell line and Settings already have the answer.
  const probeShells = process.platform !== 'win32' || options.fakeEngine ? undefined : () => {
    void startPosixShellProbe().then((shell) => {
      if (shell && shell.gitBash !== 'ok') log.info('bash on this PC', { kind: shell.kind, gitBash: shell.gitBash, distro: shell.distro });
    });
  };
  if (!userHomes.on) probeShells?.(); // else below: only the core knows whether this is a home
  // A new company made from a backup gets its data now – before createCore opens the database; the
  // backup's skills go into its workspace (MM8).
  await restoreAtStart(paths, log, options.host);
  using startupLease = startupOwnership(paths.data);
  clearBrowserTmp(paths.temp); // what a crash left of a browser login import
  clearBodies(paths.temp, paths.data); // … and of Claude Code's and Codex's recorded requests, which can hold unmasked secrets

  let port = 0;
  const coreAt = Date.now(); // 20.12.2026: 'runtime ready' says where a slow start went (the database, the core, the reconciliation)
  const core = await createCore({ host: options.host, paths, log, version: options.version, fakeEngine: options.fakeEngine, launchToken: options.launchToken, baseUrl: () => `http://127.0.0.1:${port}` });
  const coreMs = Date.now() - coreAt;
  const links = laps(); // 23.12.2026: 18 s of one start lay between the core and the reconciliation, in no number
  const s = core.services;
  const foundRest = foundAsked(s); // 3.1.37: a company asked for on a phone needs no Start; named before the look whether this is a home
  const recoveringStart = startOwed(s);
  if (recoveringStart) markNewCompany(s.db); // the network may make the first key before resumeStart runs
  const { prepare, begin } = homeSteps(s, startHome(s, recoveringStart));
  if (userHomes.on && probeShells) prepare('shells', probeShells);
  const offProfile = followProfile(options.host.app, (name, company) => {
    const current = s.settings.get().profile;
    const initial = company && !current.company ? { company } : {};
    if (current.name !== name || initial.company) s.settings.update({ profile: { name, ...initial } });
  }, () => log.warn('Could not read the local profile'));
  const offOwnPicture = startOwnPicture({ app: options.host.app, files: s.files, settings: s.settings, bus: s.bus, log }); // 21.12.2026: one picture in all the person's companies
  const network = await createNetwork({ core, staticDir: options.staticDir, launchToken: options.launchToken, personToken: options.personToken, startedAt, port: options.port, peer: options.peer, relay: options.relay, find: options.find });
  links.lap('network');

  // Linked PCs share chats, tasks, agents, settings, files and secrets (devices/sync) – idle while no PC is linked. Its
  // listeners come first, so what the reconciliation changes (a run's row stopped or removed) travels like any change;
  // the link-ups follow the mesh below.
  const watcher = s.rootWatcher;
  const syncSteps = laps();
  const sync = startSync({ s, lap: syncSteps.lap, mesh: core.mesh, tap: watcher ? (listener) => watcher.tap(listener) : undefined });
  links.lap('sync');
  const loading = afterLoading(s, sync.core);
  if (loading.waiting) loading.run(() => network.devices?.loaded?.());
  const offBackWake = wakeWhenBack(s); // B-080: an agent that could not reach a linked PC is woken once when it is back
  const offMoves = startMoves(s, { mesh: core.mesh, sync: sync.core }); // Umzug 21.11.2026: an agent's PC changed – what it runs and its record follow (agents/move.ts)
  startContextAnswers(s, core.mesh); // 23.12.2026: … and what an agent's model was last sent here (context/context-ask.ts)
  startRouteAnswers(s, core.mesh); // 2.1.172: the other PCs ask here what an agent of this PC runs on next (agents/route-ask.ts)
  const offHearing = startHearingAnswers(s, core.mesh); // 7.1.15: … and have a recording heard here that they cannot hear themselves (voice/linked-hearing.ts)

  // ---- reconciliation after a crash, update or power loss (before anything runs)
  links.lap('agents');
  const reconcileAt = Date.now();
  const steps = laps();
  settleAllQuotes(s); // after startSync: a change to an older room travels to PCs that already have that line
  steps.lap('quotes');
  const stopped = s.chats.reconcileStreaming();
  steps.lap('streaming');
  const calls = endCallsLeftOpen(s); // B-075: a call left open at a stop or crash ends at its last line, and that travels
  steps.lap('calls');
  const { runs, wakes, stuck } = recoverTurns(s, steps.lap);
  steps.lap('wakes');
  let asks = 0; // 10.12.2026: a permission ask from before the start has no call waiting for it – it leaves "Needs you" (security/service.ts)
  try { asks = s.security?.reconcile?.() ?? 0; } catch (error) { log.warn('security requests not reconciled', { error: String(error) }); }
  steps.lap('asks');
  const reconcileMs = Date.now() - reconcileAt;
  log.info('reconciled', { streaming: stopped, calls, interruptedRuns: runs.interrupted, unknownEffects: runs.unknownEffects, wakes, asks, ms: steps.ms });
  void finishRecordings(s).then((found) => { if (found) log.info('recordings left by the last stop', { found }); }, (error: unknown) => log.warn('recordings not finished', { error: String(error) })); // C38
  try { log.info('resumed pending deliveries', { messages: s.delivery.recover?.() ?? 0 }); } catch (error) { log.warn('message redelivery failed', { error: String(error) }); }
  // First run: the Manager. Rebuild B step 1 (12.12.2026): the Manager's 1:1 – untitled, named after the agent, so the person can
  // start talking right away – is the one default 1:1 made here (chat/direct.ts firstDirect; empty, unread nothing, wakes
  // nobody). Every other one is found or made on first open or first line (chats.direct), never at a hire or a start.
  // F14 / Eine-ID 22.11.2026: a company started to connect with an ID ('join') gets its agents with the link – no Manager
  // of its own, also after a restart before it is connected (askedStart); set up as a company of its own instead, it gets
  // the Manager at Start (onboarding/service.ts).
  // A home gets him at Start as well, and none when it joins a company. A Start whose rows were taken back is made up for here;
  // when that fails, the company waits: a Manager made without his greeting would never give it.
  begin('Manager', () => {
    const resumed = resumeStart(s);
    if (resumed) return resumed === 'made' ? undefined : false;
    const seed = () => {
      const seeded = askedStart(s) !== 'join' ? s.org.ensureSeed() : undefined;
      if (seeded) firstDirect(s, seeded.id);
    };
    if (userHomes.on) s.db.tx(seed); else seed(); // he never stays without his chat
    return undefined;
  });
  if (!inHome(s.db)) companyBegins(s.db); // a Start to make up for held the steps back as a home does
  const offDirects = begin('archived chats', () => keepArchivedDirects(s));
  const offPrivate = begin('private chats', () => keepPrivateChats(s));
  const offClaims = sync.core?.onPulled((peer) => s.relogin?.claimed?.(peer), 'logins'); // 3.1.167: a sign-out after a wake waits for the linked PCs' logins
  begin('text feed', () => s.texts?.start()); // the text feed: what it brought is settled now, then a look 30 s after the start, every 6 h and before each session
  begin('text reviews', () => { reviewTexts(s); }); // KI-Texte: an untouched copy follows its standard (release or feed); an edited one gets one review with the changed lines
  s.prompts?.invalidate();
  begin('tasks given twice', () => { endSecondOnes(s); }); // 22.12.2026: a once-only task that came twice with a move is one again, before any is given or taken up
  begin('feed tasks', () => { giveFeedTasks(s); }); // a task from Autark the feed brought earlier and not yet given (the Manager was not here)
  // D2 (20.12.2026): data a start kept aside goes to the Manager as a task, and an update from older data gets one
  // cleanup suggestion (db/quarantine-task.ts) – no question from the app.
  const offOldData = begin('data tasks', () => startDataTasks(s, options.version));
  // After a GitHub sign-in the GitHub connected app uses it (github/connected-app.ts).
  const offFirstAnswer = begin('first answer', () => startFirstAnswer(s, () => { giveFeedTasks(s); giveTeamFaceTasks(s); givePictureTask(s); })); // 09.12.2026: whatever asks the person waits for the first useful answer (cards: offers/offers.ts; the face tasks' start)
  const offGitHub = begin('GitHub sign-in', () => s.github?.observe((view) => { if (view.state === 'signed-in') useSignInForGitHubApps(s); }));
  // 07.12.2026: every few hours a cheap model writes who is on what into <data>/company-picture.md, for the task router and
  // the team (router/digest.ts); not in the offline demo.
  const offPicture = options.fakeEngine ? undefined : begin('company picture', () => startCompanyPicture(s, core.scheduler, pictureModel(s)));
  // Demo/test mode: one account served by the deterministic fake engine, so the app works offline.
  if (options.fakeEngine && !s.accounts.list().some((account) => account.provider === 'compatible')) {
    await s.accounts.add({ provider: 'compatible', label: 'Demo engine', baseUrl: 'http://127.0.0.1:9/v1', demoEngine: true });
  }
  // B-057: a split's cut run is its part's (put back by splits/reconcile.ts) – no recovery note wakes its main self.
  const continued = s.ownership.recover({ interruptedRuns: recoveryRuns(s.runs, runs.runIds), stuck });
  settleHeld(s); // 3.1.37: a turn that kept taking the app down has its line, with the tap that takes it up again
  begin('old schedules', () => { try { adoptSchedules(s, core.scheduler); } catch (error) { log.warn('old schedules not taken over', { error: String(error) }); } });
  sendUpdateNote(s, options.version); // before recordStart advances the version marker
  begin('face tasks', () => { try { giveTeamFaceTasks(s); } catch (error) { log.warn('face tasks not made', { error: String(error) }); } }); // 3.4.24: every agent without a face gets its own quiet task, once (org/own-face.ts)
  begin('picture task', () => { givePictureTask(s); }); // CEO 17.12.2026: the person's photo and the company's logo are the Manager's real task, once (org/picture-task.ts)
  // RC1: one notice after an update or a crash ("Updated to X · N tasks continued"), read by system.info.
  try { recordStart(s, { version: options.version, interrupted: runs.interrupted, continued }); } catch (error) { log.warn('start notice not stored', { error: String(error) }); }

  // ---- serve
  const listening = await network.http.listen();
  port = listening.port;
  publishHome(s.db, (home, changing) => writeRuntimeInfo(paths.data, port, options.launchToken, home, changing));

  // ---- start the event-driven parts
  const watches = new Watches(s); // 3.4.53: page and folder watches (runtime/watch)
  const offOldLines = startOldLines(s); // once a day, messages older than their chat's time (chat/old-lines.ts)
  let offHeld = (): void => {};
  begin('timed tasks and watches', () => loading.run(() => { offHeld = afterFirstStart(s, () => { core.scheduler.start(); watches.start(); }); })); // a company opened from a backup waits for its Start
  const offProofs = prepare('plan proofs', () => startProofs(s)); // a plan that signs in and still refuses every prompt (accounts/proof.ts)
  // Initial read, provider pushes and bounded automatic refreshes; the first checks wait for logins the person's other PCs renewed meanwhile.
  let reads = false; // before that not at a wake either: a home asks no AI account anything
  prepare('plan readings', () => { reads = true; loading.run(() => core.accountMonitor.start(firstPulled(s, sync.core))); });
  // The peer listener opens when a PC is linked or this PC accepts connect requests (a bind error shows in Settings › Devices).
  await network.peer.start();
  core.mesh.start(); // dials every linked PC; a newly connected PC is stored and dialled by the mesh itself
  const myId = startMyId(s, { identity: core.identity, finding: network.finding, pairing: network.pairing, mesh: core.mesh, demo: options.fakeEngine, ...options.myId });
  // The peer listener (re)opened: linked PCs may reach this PC again – dial them now.
  const offPeerOpened = network.peer.onOpened(() => core.mesh.reconnect());
  prepare('models', () => { core.catalog.start(); });
  // 04.12.2026: the public library's catalogue opens now and, when a day old, syncs in the background (library/catalog.ts) –
  // so an agent's first find already sees public skills; not in the offline demo
  // 22.12.2026: not on a phone – 5 MB every day, also over mobile data, and 60 MB of its storage; there the first public search
  // fetches it (catalogReady).
  if (!options.fakeEngine && !options.host.noScreen) begin('public library', () => { warmCatalog(s); });
  void network.announceCaps().catch((error: unknown) => log.warn('device caps not announced', { error: String(error) }));
  // Detection runs CLI status commands – in the background, then the model catalog follows.
  // Adopted logins are checked by the monitor; after detection the monitor reads any plan that is due.
  prepare('AI tools', () => void core.refreshDetection().then(() => { core.accountMonitor.activity(); return core.catalog.refresh({ startup: true }); }).catch((error) => log.warn('initial catalog refresh failed', { error: String(error) })));

  void foundRest?.().catch((error: unknown) => log.warn('a company asked for on a phone was not set up', { error: String(error) }));

  // Plan CLIs learn new models with new versions: Claude Code, Codex and Gemini CLI check shortly after start and every 30 min,
  // the others every 2 h. When the copy Autark starts changed, its engine drops what the old one said (the Claude Code probe,
  // the Codex app-servers, the ACP agents and their offers) before the catalog lists again.
  // On a phone it fetches nothing: the person's tap does, and its end relists at once.
  const cliChanged = (cli: UpdatedCli) => void core.engines.cliChanged(cli === 'claude' || cli === 'codex' ? cli : 'acp')
    .catch((error: unknown) => log.warn('engine kept its old CLI answers', { cli, error: String(error) }))
    .then(() => core.catalog.refresh({ force: true })).catch(() => undefined);
  if (options.host.noScreen) s.bus.on('account.installing', ({ provider, state }) => { if (state === 'done' && isPhoneCli(provider)) { core.finder.clear(); cliChanged(provider); } });
  const offCliUpdate = prepare('newer AI tools', () => keepClisCurrent({
    supervisor: core.supervisor, finder: core.finder, log, demo: options.fakeEngine, cwd: paths.temp, phone: options.host.noScreen,
    programs: programsFolder({ dataDir: paths.data, companies: options.host.app.companies }),
    // A plan row that came from the company this PC's person works for (employee PC) is no use of the person's own CLI here: that
    // install is theirs and their terminals share it. Only the person's own plans, or this company's own, keep it current.
    accounts: () => s.accounts.list().filter((account) => planFrom(s.db, account.id) === undefined),
    onUpdated: cliChanged,
  }));

  const powerOff = options.host.onPower((event) => afterPower(event, {
    scheduler: s.scheduler, mesh: core.mesh, monitor: { resume: () => { if (reads) core.accountMonitor.resume(); } }, refreshPeer: () => void network.peer.refresh(), myId,
  }));

  let closing: Promise<void> | undefined;
  const runtime: Runtime = {
    services: s,
    core,
    network,
    port,
    attach: (connection, scope = { kind: 'owner' }) => network.rpc.attach(connection, scope),
    shutdown: (reason) => (closing ??= (async () => {
      log.info('runtime stopping', { reason });
      offProfile();
      offOwnPicture();
      powerOff();
      offCliUpdate();
      s.texts?.stop();
      offDirects();
      offPrivate();
      loading.stop();
      offClaims?.();
      offPeerOpened();
      myId.stop();
      sync.stop();
      offBackWake();
      offMoves();
      offHearing();
      offOldData();
      offFirstAnswer();
      offGitHub?.();
      s.github?.cancel();
      offPicture?.();
      offHeld();
      offOldLines();
      offProofs();
      watches.stop();
      await runStopSteps(stopSteps(core, network), log);
      log.info('runtime stopped', { reason });
    })()),
  };
  // B-080: turns start only now, right before 'ready' – the host's boot watchdog (main/runtime-host.ts) never cuts one it
  // started during the slower start steps above (the peer listener took up to 11 s); start() pumps every due agent.
  loading.run(() => { core.dispatcher.start(); core.scheduler.arm(); }); // 12.1.3: the turns the last stop cut are taken up, so work-state.json is written from what is open now
  log.info('runtime ready', { port, ms: Date.now() - startedAt, coreMs, linksMs: Object.values(links.ms).reduce((sum, ms) => sum + ms, 0), links: links.ms, syncSteps: syncSteps.ms, reconcileMs });
  void finishPreUpdateCopy(s.db, (copy) => { giveCopyTask(s, copy); }, () => { endCopyTasks(s); }); // 25.12.2026 (3.1.8): the pre-update copy of a large database, now that the window has its app
  // B-080 wave 3: PowerShell 7 for the engines' shells where none is found (accounts/install.ts ensurePwsh) – in the
  // background, nothing waits for it; the engines started from now on find it on their PATH (engines/wf-shim.ts).
  if (process.platform === 'win32') {
    prepare('PowerShell 7', () => void ensurePwsh({ supervisor: core.supervisor, demo: options.fakeEngine })
      .then((installed) => { if (installed) log.info('PowerShell 7 installed for the engines\' shells'); })
      .catch((error: unknown) => log.warn('PowerShell 7 not installed', { error: String(error) })));
  }
  return runtime;
}

/**
 * What a host power event restarts: resume/unlock (the person is back) – the scheduler's timer, the links to
 * linked PCs, the peer listener and the plan readings; B-044 'online' (the app window's network came back) –
 * the links and the plan readings. Suspend and lock change nothing here.
 */
export function afterPower(event: PowerEvent, parts: {
  scheduler: Pick<RuntimeServices['scheduler'], 'arm'>; mesh: Pick<Core['mesh'], 'reconnect'>; monitor: Pick<Core['accountMonitor'], 'resume'>; refreshPeer(): void; myId?: { wake(): void };
}): void {
  if (event === 'resume' || event === 'unlock') { parts.scheduler.arm(); parts.mesh.reconnect(); parts.refreshPeer(); parts.monitor.resume(); parts.myId?.wake(); }
  if (event === 'online') { parts.mesh.reconnect(); parts.monitor.resume(); parts.myId?.wake(); }
}

/** Local discovery for the CLI/tests (owner token, loopback port). 0600, inside the data dir. */
function writeRuntimeInfo(dataDir: string, port: number, token: string, home: boolean, changing: boolean): void {
  const file = path.join(dataDir, 'runtime.json');
  if (changing && !privateFile(file)) return; // a deleted publication stays deleted
  const info = { port, token, pid: process.pid, at: new Date().toISOString(), ...(home ? { home: true } : {}) };
  writeFileSync(file, JSON.stringify(info), { mode: 0o600, flush: changing });
}
