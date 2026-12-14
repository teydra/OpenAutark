// Composition root, part 1: builds every RuntimeServices member and wires late bindings.
// Owns: construction order and the few adapters between modules (secret port for accounts,
// MCP base URL, the media hook on the file store and its fetch of another PC's bytes – B-080: their arrival reaches the
// media library's probe –, the theme and connector file watchers). Never: business logic – each module owns its behaviour.
// A notification that pushes here also reaches the phones of the owner's other PCs (devices/sync/notify.ts).
//
// Late binding: modules receive `services: () => RuntimeServices` (or the shared record `s`
// itself, which is filled progressively), so construction order only matters for start-up
// side effects, never for references.

import { ensureDefaultRoom } from '../chat/default-room.ts';
import path from 'node:path';
import type { DetectionReport } from '../../shared/model/providers.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { Logger, Paths, RuntimeServices } from '../contracts.ts';
import type { Host } from '../host.ts';
import { Bus } from '../bus.ts';
import { migrateLegacySecurity } from '../settings/legacy-security.ts';
import { openDatabase, UpgradeError, upgradePending } from '../db/upgrade.ts';
import { systemClock } from '../system/clock.ts';
import { databasePath, enginePromptDir } from '../system/paths.ts';
import { Supervisor } from '../system/supervisor.ts';
import { SettingsStore } from '../settings/service.ts';
import { watchRemovedChats } from '../root/side-tabs.ts';
import { watchTheme } from '../root/theme.ts';
import { watchPages } from '../root/pages.ts';
import { fixedKeyCipher, SecretVault } from '../secrets/service.ts';
import { createSecurity } from '../security/service.ts';
import { securityTopics } from '../security/topics.ts';
import { isPayment, vaultRefusal } from '../security/policy.ts';
import { Blobs } from '../files/store.ts';
import { needBlob, onArrival } from '../devices/sync/blobs.ts';
import { relayNotification } from '../devices/sync/notify.ts';
import { extractPdfText } from '../files/pdf.ts';
import { Org } from '../org/service.ts';
import { ChatServiceImpl } from '../chat/service.ts';
import { DeliveryServiceImpl } from '../chat/delivery.ts';
import { TaskServiceImpl } from '../tasks/service.ts';
import { TaskWatcher } from '../tasks/watch.ts';
import { WakeQueueImpl } from '../wakes/queue.ts';
import { SchedulerImpl } from '../schedules/scheduler.ts';
import { NextDueFile } from '../schedules/next-due.ts'; // B-044: the launcher's next-due.json
import { Journal } from '../runs/journal.ts';
import { KnowledgeStore } from '../knowledge/service.ts';
import { profileZone } from '../context/time.ts'; // B-044: a hit's saved day in the person's zone
import { createDataLifecycle } from './data-lifecycle.ts';
import { SkillLibrary } from '../skills/service.ts';
import { createAgentCore, mainSkillOptions } from './agent-core.ts';
import { RootWatcher } from '../root/watcher.ts'; // B-044: the open data folder's one watcher
import '../contracts/root.ts';
import '../contracts/secret-files.ts';
import { SecretFiles } from '../secrets/files.ts'; // B-044: <data>/secrets/<id>.md
import '../contracts/open-fs.ts'; // B-044: s.prompts, s.rootMaps
import { PromptTemplates } from '../context/templates.ts';
import { Texts } from '../texts/service.ts';
import { giveFeedTasks } from '../texts/tasks.ts';
import { reviewTexts } from '../context/prompt-updates.ts';
import '../contracts/texts.ts';
import '../contracts/github.ts';
import { GitHubSignInService } from '../github/signin.ts';
import { RootMaps } from '../root/readme.ts';
import { StatusMap } from '../root/status.ts';
import { systemMdValues } from '../org/hire.ts';
import { giveOwnFaceTask } from '../org/own-face.ts';
import { STANDARD, standardValues, type StandardKind } from '../org/standard.ts';
import { securityOf } from '../../shared/model/system.ts';
import { ModeLibrary } from '../modes/service.ts';
import { Notifications } from '../notify/service.ts';
import { AccountServiceImpl } from '../accounts/service.ts';
import { vaultReader } from '../accounts/connect.ts';
import type { AccountMonitor } from '../accounts/monitor.ts';
import { ExecutableFinder } from '../accounts/executables.ts';
import { claudeTranscriptsDir, createEngineRegistry, type EngineRegistry } from '../engines/registry.ts';
import { agyCli } from '../models/agy/cli.ts';
import { ManagedPathStore } from '../engines/managed-path.ts'; // 0.3.19: managed_paths, this PC's marks of native sessions
import { selfId } from '../devices/sync/home.ts';
import { Priors } from '../models/priors.ts';
import { chatModelFor, listedModels } from '../routing/test-model.ts';
import { engineFor } from '../accounts/candidates.ts';
import { useStoredCopy } from '../models/priors-feed.ts'; // 14.11.: the global model rating's last good copy
import { Catalog } from '../models/catalog.ts';
import { RouterImpl } from '../routing/router.ts';
import { Spend } from '../spend/ledger.ts';
import { Context } from '../context/service.ts';
import { WorkPresence } from '../work-presence/service.ts'; // B-055 G (Q11)
import '../work-presence/contract.ts'; // RuntimeServices.workPresence
import { UsageCount } from '../usage/service.ts'; // 25.11.2026: the anonymous usage count
import '../usage/contract.ts'; // RuntimeServices.usage
import { SubconsciousImpl } from '../subconscious/service.ts';
import { ContextLedgerService } from '../context/ledger/service.ts';
import { startSecurityLog } from '../settings/security-log.ts';
import { KvRepo } from '../store/kv.ts';
import { SessionSweep, transcriptFiles } from '../agents/session-sweep.ts';
import { Registry } from '../tools/registry.ts';
import { registerBuiltinTools } from '../tools/builtin/index.ts';
import { TurnExecutor } from '../agents/turn.ts';
import { DispatcherImpl } from '../agents/dispatcher.ts';
import { TurnMemoryGate, systemTurnMemory } from '../agents/dispatch-memory.ts';
import { relieveMemory } from '../agents/memory-relief.ts'; // 08.12.2026
import { HeavyApps, MemoryReadings } from '../system/memory-reading.ts'; // 08.12.2026
import { watchLoopLag } from '../system/loop-lag.ts';
import { WorkStop, bindWorkStop } from '../agents/work-stop.ts';
import { createCalls } from '../calls/wiring.ts';
import { createCalendar } from './calendar.ts'; // B-041: the Tasks page's calendar, its sources, keep-awake
import { createSplits } from './splits.ts'; // B-057: an agent split into parallel workers (services.splits)
import { Mcp } from '../mcp/hub.ts';
import '../contracts/apps.ts'; // RuntimeServices.apps
import { createApps } from '../apps/index.ts'; // connectors: MCP servers and mailboxes from <data>/connectors
import { bootOwnerPc, storedOwnerPc } from '../devices/owner-pc.ts';
import { DeviceIdentity } from '../devices/identity.ts';
import { DeviceMesh } from '../devices/mesh.ts';
import { deviceLoad } from '../devices/load.ts';
import { readWakePrivateKey } from '../devices/wake.ts';
import { MediaService } from '../media/service.ts';
import { withMediaHook } from '../media/hook.ts';
import { createDecisionHub } from './decisions.ts';
import { dialPeer } from './peer-dial.ts';
import { Transcriber } from '../voice/transcribe.ts';
import { createVectors } from '../vectors/create.ts';
import { LocalSpeech } from '../voice/local/service.ts';
import { LocalSpeechAuto } from '../voice/local/auto.ts'; // B-058 G1
import '../contracts/relogin.ts';
import { Relogin } from '../accounts/relogin.ts'; // B-047 D10: a sign-out becomes work
import '../contracts/evidence.ts';
import { createEvidenceChecker } from '../subconscious/verify-evidence.ts'; // B-047 D11: files exist, links answer – before the verifier
import '../contracts/numbers.ts';
import { createNumbers } from '../numbers/index.ts'; // identity-sync P4: s.numbers

export interface CoreOptions {
  host: Host;
  paths: Paths;
  log: Logger;
  version: string;
  fakeEngine?: boolean;
  /** This runtime's owner token (RuntimeOptions.launchToken): masked in every tool output from the first call on. */
  launchToken?: string;
  /** Base URL of the runtime HTTP server once it listens (MCP leases, peer addresses). */
  baseUrl: () => string;
}

export interface Core {
  services: RuntimeServices;
  supervisor: Supervisor;
  finder: ExecutableFinder;
  engines: EngineRegistry;
  catalog: Catalog;
  dispatcher: DispatcherImpl;
  scheduler: SchedulerImpl;
  mcp: Mcp;
  mesh: DeviceMesh;
  identity: DeviceIdentity;
  ownerPc?: string;
  secrets: SecretVault;
  knowledge: KnowledgeStore;
  org: Org;
  chats: ChatServiceImpl;
  /** Media library (R4); every stored file reaches media.onFileStored through the FileStore hook. */
  media: MediaService;
  refreshDetection(force?: boolean): Promise<DetectionReport | undefined>;
  /** Keeps plan state and quota readings current (PR2); main starts it and feeds power events. */
  accountMonitor: AccountMonitor;
}

export async function createCore(options: CoreOptions): Promise<Core> {
  const { host, paths, log } = options;
  const clock = systemClock;
  // Upgrade safety: one pre-update copy (VACUUM INTO) before migrating older data; a failure is an UpgradeError (repair screen).
  // A large database takes longer to copy than main waits for ready: ask for the long boot wait (as for a restore).
  if (upgradePending(databasePath(paths))) await host.extendBoot?.('restore').catch(() => undefined);
  const db = openDatabase({ file: databasePath(paths), dataDir: paths.data, version: options.version, now: () => clock.now(), log });
  const previousOwner = host.kind === 'electron' ? storedOwnerPc(db) : undefined;
  // Check the required OS-protected key before starting watchers or any service.
  const identity = await DeviceIdentity.load({ db, host, clock, log }).catch((error: unknown) => {
    db.close();
    throw error;
  });
  // The old profile keys have to be consumed before SettingsStore loads (and can rewrite) its file.
  try { migrateLegacySecurity(paths.data, paths.resources, log); } catch (error) {
    db.close();
    throw new UpgradeError('migration_failed', 'The old security settings could not be moved. Check that the data folder is writable and try again.', { cause: error });
  }
  const bus = new Bus((error, event) => log.warn('bus listener failed', { event, error: String(error) }));

  // The shared record every module sees. Filled below; getters read it lazily.
  const s = { clock, log, paths, host, db, bus } as RuntimeServices;
  const services = () => s;
  // B-044: the one watcher on <data> (root/watcher.ts); the file owners (agent core, settings, secrets …) register their entry. Stop step 'data folder'.
  s.rootWatcher = new RootWatcher({ root: paths.data, clock, log });
  s.rootWatcher.start();

  // <data>/settings.json is the only settings store (settings/service.ts; the AI edits it – skill app-settings). `db`: the security section last applied (kv).
  const settings = new SettingsStore({ db, bus, clock, log, dataDir: paths.data, root: s.rootWatcher });
  s.settings = settings;
  // identity-sync P4: users and devices by number, this device's stamps, the legend (runtime/numbers) – before any hire or pairing.
  // stampIds (P6, on everywhere since 02.12.2026): the sync takes the lists first at every link (devices/sync/lists.ts), so
  // devices of the company never meet two things under one stamp – a member's link too: an employee's PC from before joins
  // the company's lists and re-stamps what it made before any other unit travels (devices/sync/switch.ts).
  s.numbers = createNumbers({ db, clock, log, bus, ownerName: () => settings.get().profile.name, paths: { data: paths.data, workspace: paths.workspace }, stampIds: true });
  s.security = createSecurity(services); // Sicher-Runde: the security gate (Trust AI / Secure mode, approval requests); late-bound to the rest
  s.security.follow?.(); // a settings change that opens a held step ends its request and to-do (security/service.ts releaseOpened)
  // <data>/theme.css is the app's look (root/theme.ts): an edit is pushed as theme.updated; stopping s.rootWatcher ends it.
  watchTheme({ dataDir: paths.data, root: s.rootWatcher, bus, log });
  watchPages({ dataDir: paths.data, root: s.rootWatcher, bus }); // <data>/pages: custom tabs of the side pane (root/pages.ts)
  watchRemovedChats({ dataDir: paths.data, bus, log }); // a deleted chat's space leaves <data>/side-tabs.json (root/side-tabs.ts)
  const secrets = new SecretVault({
    db, host, clock, log, refuse: (entry, agentId) => vaultRefusal(s.security.current(), entry, agentId, settings.get().profile.name?.trim() || undefined), // Secure mode: no card data for agents
    // task_e0x770nd: Linux secrets stored with Chromium's fixed key (no keyring) are encrypted anew once the keyring gives a key
    ...(host.kind === 'electron' && process.platform === 'linux' ? { staleCipher: fixedKeyCipher } : {}),
  });
  await secrets.init();
  // 28.11.2026: this runtime's owner token, every company's runtime.json token and wake key on this PC are masked like stored values (secrets/runtime-values.ts)
  secrets.maskRuntimeValues({ dataDir: paths.data, companies: host.app.companies, launchToken: options.launchToken, readWakePrivateKey: () => readWakePrivateKey(db) });
  s.secrets = secrets;
  // B-044: the vault's metadata files (secrets/files.ts): missing ones written, disk edits of name/purpose taken over. Stop step 'secret files'.
  s.secretFiles = new SecretFiles({ dataDir: paths.data, vault: secrets, clock, log, bus, root: s.rootWatcher });
  await s.secretFiles.start();
  const media = new MediaService({ services });
  // A file row that came from another of the person's PCs gets its bytes from there when it is first read (devices/sync/blobs.ts).
  const blobs = new Blobs({ db, blobs: paths.blobs, clock, log, pdfText: extractPdfText, missing: (id) => needBlob(s, id) });
  const keepBlob = blobs.put.bind(blobs); // long tool outputs kept for the context ledger stay out of the media library
  s.files = withMediaHook(blobs, (file) => media.onFileStored(file), log);
  onArrival(s.files, (id) => media.arrived(id)); // B-080 F4: bytes a pull brought later are probed then

  const supervisor = new Supervisor({ log });
  const finder = new ExecutableFinder();
  s.agy = agyCli({ supervisor, finder, temp: paths.temp, log, redact: (text) => secrets.redact(text) });
  // KI-Texte 02.12.2026: every AI text's standard – the app's own, or a newer one from the feed on GitHub (texts/service.ts).
  const texts = new Texts({ resources: paths.resources, data: paths.data, app: host.app.version, kv: new KvRepo(db), now: () => clock.now(), log });
  s.texts = texts;
  // Task 3.1.152: one GitHub sign-in for the whole app – its token is the catalog entry sec_github-signin (github/signin.ts).
  s.github = new GitHubSignInService(s);
  // One prompt set for the runtime – the standards and the person's own versions in <data>/prompts (any prompt).
  const prompts = new PromptTemplates(() => path.join(paths.resources, 'prompts'), () => log, { data: () => paths.data, standard: (rel) => texts.standard(rel)?.text });
  if (s.rootWatcher) prompts.watch(s.rootWatcher);
  s.prompts = prompts;
  // A look at the feed brought texts or tasks: the prompts read their standards anew (the security texts ask the feed each
  // time, the skills see the feed's folder), edited copies get their review with the changed lines, and the tasks from Autark reach the Manager.
  texts.onChange((result) => {
    prompts.invalidateStandards();
    if (result.changed.length) reviewTexts(s);
    if (result.tasks.length) giveFeedTasks(s);
  });
  // A task from Autark waiting for its conditions (Trust AI mode, feedback allowed) is looked at again when settings change.
  s.bus.on('settings.updated', () => giveFeedTasks(s));
  // Every hire starts from the team's standard SYSTEM.md (prompts/standard.md – org/hire.ts, org/standard.ts), its parts
  // chosen by the hire's kind and this PC's mode, rendered with the person's name and its role.
  const systemMd = (values: Readonly<Record<string, string>>, kind: StandardKind) => prompts.renderText(STANDARD, { ...systemMdValues(settings.get()), ...values, ...standardValues(kind, securityOf(settings.get()).mode) });
  const org = new Org({ db, bus, clock, templatesDir: path.join(paths.resources, 'agents'), systemMd, companyName: () => settings.get().profile.company, hired: (agent) => giveOwnFaceTask(s, agent) }); // 3.4.24: a hire gets its own face task (late-bound: tasks are built after)
  s.org = org;
  s.wakes = new WakeQueueImpl({ db, clock });
  s.runs = new Journal({
    db, bus, clock, log, // a captured run's tool output over 4,000 characters is kept whole in a blob (the ledger restores it)
    keepOutput: async (text, name, runId) => (s.ledger?.holds?.(runId) ? (await keepBlob(new TextEncoder().encode(text), `${name.replace(/[^a-z0-9_.-]/gi, '_')}-output.txt`, 'text/plain')).id : undefined),
  });
  // C3: the chat's notification level and sound filter pushes and toasts (chats are built next; late-bound).
  // A notification that pushes here goes to the online CEO PCs too (the mesh is built below; late-bound).
  const notifications = new Notifications({ bus, host, settings, clock, log, chat: (id) => s.chats?.get(id), relay: (pushed) => relayNotification(s, pushed) });
  s.notifications = notifications;
  const chats = new ChatServiceImpl(s);
  s.chats = chats;
  ensureDefaultRoom(chats);
  s.delivery = new DeliveryServiceImpl(s);
  // B-050 K4: the quiet pickup of a person's silent lines (chat/quiet-pickup.ts) runs from the dispatcher's idle moment (agents/dispatcher.ts).
  s.tasks = new TaskServiceImpl(s);
  s.ownership = new TaskWatcher(s);
  const scheduler = new SchedulerImpl(s, { nextDue: new NextDueFile(paths.data, { log }) }); // settled at the scheduler's stop
  s.scheduler = scheduler;

  const knowledge = new KnowledgeStore({ db, clock, log, bus, redact: (text) => secrets.redact(text), zone: () => profileZone(s), root: path.join(paths.data, 'memory'), vectors: () => s.vectors, writes: s.rootWatcher });
  s.knowledge = knowledge;
  // Retention of old knowledge versions and the provider histories (compose/data-lifecycle.ts).
  createDataLifecycle(s, knowledge);
  // Skills are plain folders with a SKILL.md (shipped, the workspace library, agents' own and Main Skills).
  const skillLibrary = new SkillLibrary({ paths, clock, log, ...mainSkillOptions(s) });
  s.skills = skillLibrary;
  // Wave 3: <data>/agents/<id>/SYSTEM.md is each agent's instructions (the row keeps the last good text), skills/ its Main Skills.
  createAgentCore(s, org, skillLibrary);
  // B-044: <data>/README.md and agents/README.md – the maps of the data folder, written at start and when the team changes.
  s.rootMaps = new RootMaps({
    paths: { data: paths.data, workspace: paths.workspace }, bus, log, writes: s.rootWatcher,
    agents: () => org.list({ includeArchived: true }), personName: () => settings.get().profile.name,
  });
  s.rootMaps.start();
  // Einfach-Runde 29.11.2026: <data>/STATUS.md – what runs, waits or needs the person; its facts give the prompt's "System:" line too.
  s.status = new StatusMap({ services: () => s, bus, log, writes: s.rootWatcher });
  s.status.start();
  // CTX8: <data>/modes holds the person's and agents' modes (never the agent-writable workspace); save reports unknown skills;
  // every save or delete is pushed as modes.changed, so the windows' and phones' cached mode lists load again.
  s.modes = new ModeLibrary({
    resources: paths.resources, data: paths.data, workspace: paths.workspace, clock, log,
    skillNames: () => s.skills.list().map((skill) => skill.name),
    onChange: (key) => bus.emit('modes.changed', { key }),
  });

  // Accounts own CLI homes + API keys; keys go through the vault (agents never see them). The plans' homes live once per PC
  // in its logins folder (paths.accounts), shared by every company here (accounts/cli-homes.ts).
  const accounts = new AccountServiceImpl({
    db, bus, clock, paths, log, finder, supervisor, demo: options.fakeEngine,
    version: options.version, // PR8: the client version ACP sign-in probes report
    enginePrompts: enginePromptDir(paths), // B-049 F3: Gemini CLI's own prompt replaced by ours (engines/acp/providers.ts)
    engines: () => s.engines,
    settings, // settings.json's `providers` section is where API connections live (accounts/provider-file.ts)
    chatModel: (account, listed) => chatModelFor(services(), account, listedModels(priors, account, engineFor(account.provider)!, listed)),
    secrets: {
      save: async (input) => ({ id: (await secrets.save(input)).id }),
      read: vaultReader((id, agentId) => secrets.use(id, agentId), SYSTEM_ID, (id) => { const entry = secrets.entry(id); return entry !== undefined && isPayment(entry); }), // for an agent (`as`) the vault judges it like any tool's handle; card data is never a model key
      remove: (id) => secrets.remove(id),
      has: (id) => db.get('SELECT 1 AS present FROM secrets WHERE id = ?', [id]) !== undefined, // Konrad #1453: a key account whose entry is gone
    },
  });
  s.accounts = accounts;
  const engines = createEngineRegistry({
    supervisor, finder, paths, version: options.version, fake: options.fakeEngine,
    apiKey: (account) => accounts.apiKey(account.id),
    creditRequest: (account, key, url) => accounts.creditOwner.request(account, key, url),
    security: () => s.security, // Sicher-Runde 19.11.2026: Secure mode routes native tools through the gate
    acp: accounts.acpLaunch, // PR8: an ACP plan runs the launch its detection confirmed (unavailable until then)
    warn: (message, data) => log.warn(message, data),
    lifecycle: (message, data) => log.info(message, data),
    managed: new ManagedPathStore({ db, now: () => clock.now(), device: () => selfId(db) }),
    onLimits: (accountId, limits) => { try { accounts.updateLimits(accountId, limits); } catch (error) { log.warn('limits update failed', { error: String(error) }); } },
  });
  s.engines = engines;
  // Superseded native sessions the app created go after the successor's finished turn and 24 h – checked now and whenever a session binds (no timer);
  // also the app's own rebuilt Claude transcripts no row binds (an hour after their last write).
  new SessionSweep({
    db, clock, log, accounts: () => accounts.list(), engine: (id) => { try { return engines.get(id); } catch { return undefined; } },
    transcripts: transcriptFiles(claudeTranscriptsDir(paths.data)),
  }).start();

  const refreshDetection = async (force = false): Promise<DetectionReport | undefined> => {
    try { return await accounts.detect(force); } catch (error) { log.warn('detection failed', { error: String(error) }); return undefined; }
  };

  // B-078: e2e and demo runs (fake engine) make no openrouter.ai price request (14.11.: nor the openautark.com model rating).
  // One priors object for the catalog, routing and turn pricing; the last good global copy goes into it when newer.
  const priors = Priors.shipped(paths.resources, (error) => log.warn('model priors not loaded', { error: String(error) }));
  useStoredCopy(db, priors);
  const catalog = new Catalog({ services, priors, ...(options.fakeEngine ? { priceFeed: false as const } : {}) });
  s.catalog = catalog;
  s.router = new RouterImpl({ services });
  s.decisions = createDecisionHub(services);
  s.spend = new Spend({ services });
  s.context = new Context({ services, templates: prompts });
  // B-055 G (Q11): who works on which file, from the same run journal events – the "Working nearby" line.
  s.workPresence = new WorkPresence({ services });
  s.workPresence.start();
  s.usage = new UsageCount({ services }); // 25.11.2026: README › What Autark counts – a count is a consequence of a person's line or an agent's turn, nothing polls
  s.usage.start();
  s.ledger = new ContextLedgerService({ services }); // the context ledger: captures turns from the run journal, marks by item id (context/ledger)
  s.ledger.start?.();
  startSecurityLog({ bus, settings, kv: new KvRepo(db), now: () => clock.now() }); // Settings › Security's change log (settings/security-log.ts)
  securityTopics(s); // Sicher-Runde: the topic files' watcher entry exists before the first turn (security/topics.ts)
  s.subconscious = new SubconsciousImpl({ services });
  s.evidence = createEvidenceChecker(); // B-047 D11: deterministic evidence checks of task results (subconscious/verify.ts)
  s.vectors = createVectors(s); // meaning inside the one word search, vector.embed's files (runtime/vectors/create.ts)
  knowledge.startMemory(s.rootWatcher); // the memory tree follows the watcher; stop step 'memory'
  const localSpeech = new LocalSpeech({ services });
  s.stt = new Transcriber({ services, local: localSpeech }); // dictation (RPC voice) and agents hearing recordings; B-047 D14: local speech models
  new LocalSpeechAuto({ services, local: localSpeech }).start(); // B-058 G1: the recommended local speech model downloads by itself once (voice/local/auto.ts)

  const tools = new Registry({
    services,
    onCall: (ctx, running) => s.dispatcher.setCall?.(ctx, running), // tool boundaries by call id (agents/dispatch-boundary.ts)
  });
  registerBuiltinTools(tools);
  s.tools = tools;
  const mcp = new Mcp({ services, baseUrl: options.baseUrl, version: options.version });
  s.mcp = mcp;
  // Connectors: <data>/connectors (mcp.json, mail.json) applied and watched, cached tools registered, no server started; stop step 'apps'.
  const apps = createApps(s, { supervisor, version: options.version });
  s.apps = apps;
  apps.start();

  // Every PC is home of its own data; linked PCs are peers (the mesh keeps them connected).
  // A ping answers this PC's load: free memory and the turns at work (devices/load.ts; the dispatcher exists by then), and its security mode (Umzug 21.11.2026).
  // identity-sync P4: each device row names its user as the legend does (Settings › Devices)
  const userName = (n: number): string | undefined => { try { return s.numbers?.user(n)?.name; } catch { return undefined; } };
  const mesh = new DeviceMesh({ db, identity, clock, log, bus, dial: (address, to) => dialPeer(address, undefined, to), load: () => deviceLoad(dispatcher.activity().length, s.security.current()), userName });
  s.devices = mesh;

  // 08.12.2026: the gate counts Windows' commit and Linux/macOS pressure too, frees Autark's own memory before a turn waits
  // (agents/memory-relief.ts) and tells a long wait – in the turn's live line and, through the log's warn, in STATUS.md.
  const readings = new MemoryReadings({ platform: process.platform, now: () => performance.now(), ...(host.memory ? { info: () => host.memory!.info() } : {}) });
  const heavyApps = new HeavyApps();
  const memoryGate = new TurnMemoryGate(systemTurnMemory(
    () => settings.get().preferences.memoryAwareTurns,
    (splitId) => s.splits?.waitingForSplit?.(splitId) === true,
    {
      readings,
      lag: watchLoopLag().ms,
      relieve: () => relieveMemory(s),
      longWait: () => log.warn('turns wait long for memory – see the Memory line'),
      apps: () => heavyApps.list(),
    },
  ));
  s.memoryWaits = () => memoryGate.state();
  const dispatcher = new DispatcherImpl({ services, executor: new TurnExecutor(services), memoryGate });
  s.dispatcher = dispatcher;
  createSplits(s); // B-057: services.splits on the dispatcher's lanes (compose/splits.ts)
  // 21.10. 17:09: the person's emergency stop; a stored stop holds the dispatcher before it starts.
  const workStop = new WorkStop({ services });
  bindWorkStop(s, workStop);
  workStop.restore();
  createCalls(s); // realtime voice and the call talker in chats (stop: compose/lifecycle.ts 'calls')
  createCalendar(s); // B-041 the calendar (compose/calendar.ts; stopCalendar at shutdown)
  // The task watcher: hourly, at each planned look, on rows that change or arrive, and when an account or model comes
  // back (accounts and catalog exist now).
  if (s.ownership instanceof TaskWatcher) s.ownership.start();
  // B-047 D10: a plan found signed out becomes a sign-in task (or the person's to-do), closed when the account works again.
  const relogin = new Relogin({ services });
  s.relogin = relogin;
  relogin.watch();

  return { services: s, supervisor, finder, engines, catalog, dispatcher, scheduler, mcp, mesh, identity, ownerPc: bootOwnerPc(previousOwner, identity), secrets, knowledge, org, chats, media, refreshDetection, accountMonitor: accounts.monitor };
}
