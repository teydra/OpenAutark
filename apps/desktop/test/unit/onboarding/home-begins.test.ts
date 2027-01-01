// A whole runtime starts in a home, without a screen, a model or a network: it makes nothing of a company there, and after
// Start it holds exactly what a first start without homes makes. One list of the whole database is compared, so a new start
// step that is forgotten in a home, or runs twice, shows here without being named.
// Owns: that comparison, the places where the app can die between the home and its company, and a join from a home over this
// PC's own loopback. Never: a real profile, or another device.
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { homeIn } from '../../../src/host/home-folder.ts';
import { readHome, removeHome, USER_HOME_FILE } from '../../../src/host/user-home.ts';
import { isSetUp } from '../../../src/runtime/devices/connect.ts';
import { EVERY_LINK } from '../../../src/runtime/devices/mesh.ts';
import { PULL_METHOD, running } from '../../../src/runtime/devices/sync/pull.ts';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import { createRuntime, type Runtime } from '../../../src/runtime/main.ts';
import { markSetUp } from '../../../src/runtime/devices/first-run.ts';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { companyWaits } from '../../../src/runtime/onboarding/home-steps.ts';
import { inHome } from '../../../src/runtime/onboarding/user-home.ts';
import { homeHere } from '../../../src/runtime/person/home.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { PowerEvent } from '../../../src/shared/api/host-bridge.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { homePc } from '../host/home-fixture.ts';

// What listens in these tests listens on the loopback alone, at an address no other test asks.
const NETWORK = { WORKFORCE_TEST_DATA: 'test', WORKFORCE_TEST_LAN: '0', WORKFORCE_DISCOVERY_TARGETS: '127.0.0.62' };
const env = { ...process.env };
Object.assign(process.env, NETWORK);
after(() => {
  for (const name of Object.keys(NETWORK)) {
    if (env[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
});

type Companies = { first: string; dir: string };
type Power = Set<(event: PowerEvent) => void>;
const handlers = createHandlerTable();
const owner = { kind: 'owner', person: true, desktop: true };

/** Starts runtimes, and ends them before the test's folders go: hooks run in the order they are registered. */
function runtimes(t: TestContext) {
  const started = new Set<Runtime>();
  t.after(async () => { for (const runtime of started) await runtime.shutdown('quit'); });
  return async (dir: string, options: { companies?: Companies; peer?: 'lan'; power?: Power } = {}) => {
    const resources = path.join(path.dirname(dir), 'resources');
    mkdirSync(resources, { recursive: true });
    const made = {
      dataDir: dir, resourcesDir: resources, workspaceDir: path.join(dir, 'workspace'), staticDir: resources,
      version: 'test', launchToken: 'test', fakeEngine: true, port: 0, peer: options.peer ?? 'off' as const, relay: '',
    };
    const host = createNodeHost(made);
    if (options.companies) host.app.companies = options.companies;
    const { power } = options;
    if (power) host.onPower = (listener) => { power.add(listener); return () => { power.delete(listener); }; };
    const runtime = await createRuntime({ ...made, host });
    started.add(runtime);
    return runtime;
  };
}

/** A PC whose first folder is a home once it runs, unless homes are switched off. */
function pc(t: TestContext) {
  const start = runtimes(t);
  const here = homePc(t);
  here.add(1);
  return { ...here, start: (peer?: 'lan', power?: Power) => start(here.first, { companies: here.companies, ...(peer ? { peer } : {}), ...(power ? { power } : {}) }) };
}

/** The company of somebody else, on a PC of its own. */
async function otherCompany(t: TestContext): Promise<{ runtime: Runtime; id: string }> {
  const start = runtimes(t);
  const root = mkdtempSync(path.join(os.tmpdir(), 'autark-other-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = path.join(root, 'Other');
  mkdirSync(dir);
  anyPort(dir);
  const runtime = await start(dir, { peer: 'lan' });
  patch(runtime, { profile: { company: 'Dojo', name: 'Kim' }, onboarding: { completed: true, step: 'done' } });
  const id = await until('the Company ID', () => runtime.network.extras.remote.ids().companyId);
  runtime.network.extras.remote.codesShown(); // the person looks at the codes: only then does this PC answer
  await until('the open listener', () => runtime.network.peer.state().status === 'open' && runtime.network.peer.state().addresses.length > 0);
  return { runtime, id };
}

const anyPort = (dir: string) => writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } }));
const pressStart = (runtime: Runtime) => new Onboarding({ services: () => runtime.services }).start();
const ids = (runtime: Runtime) => runtime.services.org.list({ includeArchived: true }).map((agent) => agent.id);
const agents = (runtime: Runtime) => ids(runtime).length;
/** Until the returned call another program holds `file`: nobody can read it. */
function hold(t: TestContext, file: string): () => void {
  const real = fs.readFileSync as (...args: unknown[]) => unknown;
  const held = t.mock.method(fs, 'readFileSync', ((...args: unknown[]) => {
    if (args[0] === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return real(...args);
  }) as never);
  syncBuiltinESMExports();
  const free = () => { held.mock.restore(); syncBuiltinESMExports(); };
  t.after(free);
  return free;
}
/** Until the returned call nothing can take the place of `file`, as while another program has it open. */
function keepPlace(t: TestContext, file: string): () => void {
  const real = fs.renameSync;
  const kept = t.mock.method(fs, 'renameSync', ((from: string, to: string) => {
    if (to === file) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    real(from, to);
  }) as never);
  syncBuiltinESMExports();
  const free = () => { kept.mock.restore(); syncBuiltinESMExports(); };
  t.after(free);
  return free;
}
const chats = (runtime: Runtime) => runtime.services.chats.list({ includeHidden: true }).length;
const patch = (runtime: Runtime, params: unknown) =>
  handlers.get('settings.update')!.handler(params as never, { scope: owner, services: runtime.services, extras: runtime.network.extras } as never);

/** Rows that are written whenever they are ready, not at a step of the start. */
const LATER: Record<string, string> = { feed: " WHERE kind NOT IN ('vapid', 'plugin_reports')", meta: " WHERE key <> 'memory.blobs-scanned'" };

/**
 * How many rows each table holds, and every stored key by its name instead of their number. Ids drawn at random are left out
 * of a name, and so are the push key, this PC's report on its plugins and what the pass over the notes' files remembers
 * (knowledge/memory-blobs.ts): each is written whenever it is ready, not at a step of the start.
 */
function everything({ services: { db } }: Runtime): string[] {
  const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name", []);
  const rows = tables.filter(({ name }) => name !== 'kv').map(({ name }) => `${name}: ${db.get<{ n: number }>(`SELECT count(*) AS n FROM "${name}"${LATER[name] ?? ''}`, [])!.n}`);
  const keys = db.all<{ ns: string; key: string }>("SELECT ns, key FROM kv WHERE ns NOT IN ('pwa', 'plugin-reports', 'memory.blobs') ORDER BY ns, key", [])
    .map(({ ns, key }) => `${ns}/${key}`.replace(/acc_\w+/, '…'));
  return [...rows, ...keys];
}

/** What the rows of the company say, without what differs between two folders and two moments: ids, times and paths. */
function rows({ services: { db } }: Runtime): string[] {
  return ['agents', 'conversations', 'members', 'messages', 'tasks'].flatMap((table) => db.all<Record<string, unknown>>(`SELECT * FROM "${table}"`, [])
    .map((row) => `${table} ${JSON.stringify(row)}`.replace(/"[a-z]+_[A-Za-z0-9-]{10,}"(?!:)/g, '"id"').replace(/\b1[5-9]\d{11}\b/g, 'time')).sort());
}

/** Who listens to the app's events, and how often. */
const listeners = ({ services: { bus } }: Runtime) =>
  [...(bus as unknown as { listeners: Map<string, Set<unknown>> }).listeners].map(([name, all]) => `${name}: ${all.size}`).sort();

async function until<T>(what: string, look: () => T | undefined | false): Promise<T> {
  for (const end = Date.now() + 20_000; ;) {
    const found = look();
    if (found) return found;
    assert.ok(Date.now() < end, `${what} did not come`);
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
}

/** Asks to join by the Company ID and types the code this device shows on the other one, as the two people do. */
async function join(home: Runtime, other: { runtime: Runtime; id: string }): Promise<void> {
  const mine = home.network.extras.remote;
  const theirs = other.runtime.network.extras.remote;
  await mine.connect({ code: other.id, name: 'Momo' });
  const request = await until('the request', () => theirs.state().incoming[0]);
  const code = await until('the code to type', () => mine.state().outgoing?.code);
  assert.equal(await theirs.decide(request.id, true, { code }), 'accept', 'the digits say who asks');
  await theirs.decide(request.id, true, {});
  await until('the answer', () => mine.state().outgoing?.status === 'accepted');
}

test('a home has no agent and no chat; after Start, a second Start and a restart it holds what a first start makes', { timeout: 120_000 }, async (t) => {
  const run = async (here: ReturnType<typeof pc>) => {
    let runtime = await here.start();
    const first = { home: Boolean(homeIn(here.first)), agents: agents(runtime), chats: chats(runtime) };
    pressStart(runtime);
    const started = everything(runtime);
    const [said, listening] = [rows(runtime), listeners(runtime)];
    pressStart(runtime);
    const twice = everything(runtime);
    await runtime.shutdown('quit');
    runtime = await here.start();
    const again = everything(runtime);
    await runtime.shutdown('quit');
    return { first, lists: { started, twice, again }, said, listening };
  };
  const home = await run(pc(t));
  userHomes.on = false;
  const plain = pc(t);
  userHomes.on = false;
  const today = await run(plain);
  assert.deepEqual(home.first, { home: true, agents: 0, chats: 0 });
  assert.deepEqual(today.first, { home: false, agents: 1, chats: 1 });
  assert.deepEqual(home.lists, today.lists);
  assert.deepEqual(home.said, today.said);
  assert.deepEqual(home.listening, today.listening);
});

test('the AI tools are looked for when "New company" opens, the timers start with the company', { timeout: 60_000 }, async (t) => {
  const runtime = await pc(t).start();
  const ran: string[] = [];
  const { catalog, scheduler } = runtime.core;
  const startTimers = scheduler.start.bind(scheduler);
  catalog.start = () => { ran.push('models'); };
  runtime.core.refreshDetection = async () => { ran.push('AI tools'); };
  catalog.refresh = async () => undefined as never;
  scheduler.start = () => { ran.push('timers'); startTimers(); };
  patch(runtime, { profile: { name: 'Alex' } });
  patch(runtime, { onboarding: { step: 'tour' } });
  assert.deepEqual(ran, []);
  patch(runtime, { onboarding: { step: 'ai' } });
  patch(runtime, { onboarding: { step: 'about' } });
  assert.deepEqual(ran, ['models', 'AI tools']);
  assert.equal(agents(runtime), 0);
  pressStart(runtime);
  assert.deepEqual(ran, ['models', 'AI tools', 'timers']);
  assert.equal(agents(runtime), 1);
});

test('the app ends after the mark went and before the company stands: the home again, or an unfinished company beside a real one', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  let runtime = await here.start();
  removeHome(here.first);
  await runtime.shutdown('quit');
  runtime = await here.start();
  assert.ok(homeIn(here.first));
  assert.equal(agents(runtime), 0);

  removeHome(here.first);
  await runtime.shutdown('quit');
  const other = here.add(2);
  writeFileSync(path.join(other, 'settings.json'), JSON.stringify({ onboarding: { completed: true, step: 'done' } }));
  runtime = await here.start();
  assert.equal(homeIn(here.first), undefined, 'nothing hidden: it is listed as an unfinished company');
  assert.equal(isSetUp(runtime.services), false);
});

test('the app ends right after "set up" is written: the next start gives the company all it needs', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  let runtime = await here.start();
  new KvRepo(runtime.services.db).set('company.state', 'setUp', true, Date.now());
  removeHome(here.first);
  assert.equal(agents(runtime), 0);
  await runtime.shutdown('quit');
  runtime = await here.start();
  assert.equal(homeIn(here.first), undefined);
  assert.equal(agents(runtime), 1);
  assert.equal(chats(runtime), 1);
});

test('a request by Company ID is accepted in a home: the folder is that company, without a Manager of its own', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  const here = pc(t);
  anyPort(here.first);
  const runtime = await here.start('lan');
  assert.ok(homeIn(here.first));
  let timers = 0;
  const { scheduler } = runtime.core;
  const startTimers = scheduler.start.bind(scheduler);
  scheduler.start = () => { timers++; startTimers(); };
  await join(runtime, other);
  assert.equal(homeIn(here.first), undefined);
  assert.ok(isSetUp(runtime.services));
  assert.equal(runtime.services.settings.get().onboarding.step, 'done');
  assert.equal(runtime.network.extras.remote.ids().companyId, other.id);
  assert.equal(timers, 1);
  const theirs = new Set(ids(other.runtime));
  await until('the agent of that company', () => agents(runtime) > 0);
  assert.deepEqual(ids(runtime).filter((id) => !theirs.has(id)), []);
});

test('while a home asks to join a company, Start makes no other: not while that one is looked for, and not until the request is cancelled', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  const here = pc(t);
  anyPort(here.first);
  const runtime = await here.start('lan');
  patch(runtime, { profile: { company: 'Studio', name: 'Momo' } });
  const { remote } = runtime.network.extras;
  const start = async () => handlers.get('onboarding.start')!.handler({} as never, { scope: owner, services: runtime.services, extras: { ...runtime.network.extras, onboarding: new Onboarding({ services: () => runtime.services }) } } as never);
  const refused = { code: 'conflict', message: 'This device is joining a company. Cancel that first.' };
  const asked = remote.connect({ code: other.id, name: 'Momo' });
  assert.equal(remote.state().outgoing?.status, 'waiting', 'its digits show at once, while the company is still looked for');
  await assert.rejects(start, refused);
  await asked;
  await assert.rejects(start, refused);
  assert.ok(homeIn(here.first));
  assert.equal(agents(runtime), 0);
  remote.cancel();
  await until('the end of the request', () => !remote.joining());
  await start();
  assert.equal(homeIn(here.first), undefined);
  assert.equal(agents(runtime), 1);
});

test('the app ends between the accepted join and the end of the first run: the next start finishes it, without a Manager of its own', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  other.runtime.services.db.run('DELETE FROM agents', []); // none can come over the link: one that is here was made here
  const here = pc(t);
  anyPort(here.first);
  let runtime = await here.start('lan');
  const { settings } = runtime.services;
  settings.update = () => { throw new Error('the app is gone'); };
  await join(runtime, other);
  assert.equal(homeIn(here.first), undefined, 'the join is written: main and the other companies list it');
  assert.equal(isSetUp(runtime.services), false);
  await runtime.shutdown('quit');
  runtime = await here.start('lan');
  assert.equal(homeIn(here.first), undefined);
  assert.ok(isSetUp(runtime.services));
  assert.equal(runtime.network.extras.remote.ids().companyId, other.id);
  assert.equal(agents(runtime), 0);
});

test('the app ends after the join and before the first list came: no Manager is made, also while that PC gives no list; then only its agents come', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  const { mesh } = other.runtime.core;
  let refused = 0;
  mesh.register(PULL_METHOD, async () => { refused++; throw new Error('not now'); }, EVERY_LINK);
  const here = pc(t);
  anyPort(here.first);
  let runtime = await here.start('lan');
  await join(runtime, other);
  assert.ok(isSetUp(runtime.services), 'the first run is through');
  assert.equal(agents(runtime), 0);
  await runtime.shutdown('quit');
  runtime = await here.start('lan');
  const before = refused;
  await until('a request for the list', () => refused > before);
  assert.equal(agents(runtime), 0);
  assert.throws(() => pressStart(runtime), /on their way here/);
  assert.equal(agents(runtime), 0);

  mesh.register(PULL_METHOD, (params, from) => running.get(other.runtime.services)!.serve(params, from), EVERY_LINK);
  const sync = running.get(runtime.services)!;
  const [peer] = runtime.services.db.all<{ id: string }>("SELECT id FROM devices WHERE self = 0 AND kind = 'pc'", []);
  assert.ok(await sync.pull(peer!.id) || await sync.pull(peer!.id), 'the first can be the one still refused');
  assert.deepEqual(ids(runtime), ids(other.runtime));
  await runtime.shutdown('quit');
  runtime = await here.start('lan');
  assert.deepEqual(ids(runtime), ids(other.runtime));
});

test('the step changes in the settings file: "New company" looks for the AI tools, "done" gives the company all it needs', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  const runtime = await here.start();
  const ran: string[] = [];
  const { catalog, scheduler } = runtime.core;
  const startTimers = scheduler.start.bind(scheduler);
  catalog.start = () => { ran.push('models'); };
  runtime.core.refreshDetection = async () => { ran.push('AI tools'); };
  catalog.refresh = async () => undefined as never;
  scheduler.start = () => { ran.push('timers'); startTimers(); };
  const file = path.join(here.first, 'settings.json');
  const write = (onboarding: object) => {
    writeFileSync(file, JSON.stringify({ profile: { name: 'Alex' }, onboarding }));
    runtime.services.settings.latest!(); // what the folder's watcher does at the change
  };
  patch(runtime, { profile: { name: 'Alex' } });
  write({ completed: false, step: 'ai' });
  assert.deepEqual(ran, ['models', 'AI tools']);
  assert.ok(homeIn(here.first));
  assert.equal(agents(runtime), 0);
  write({ completed: true, step: 'done' });
  assert.deepEqual(ran, ['models', 'AI tools', 'timers']);
  assert.equal(homeIn(here.first), undefined);
  assert.equal(agents(runtime), 1);
  assert.equal(chats(runtime), 1, 'his chat: nobody pressed Start');
});

test('"done" comes after a join whose settings could not be saved: its timers start, and no Manager is made', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  other.runtime.services.db.run('DELETE FROM agents', []); // none can come over the link: one that is here was made here
  const here = pc(t);
  anyPort(here.first);
  const runtime = await here.start('lan');
  let timers = 0;
  const { scheduler } = runtime.core;
  const startTimers = scheduler.start.bind(scheduler);
  scheduler.start = () => { timers++; startTimers(); };
  const { settings } = runtime.services;
  const save = settings.update;
  settings.update = () => { throw new Error('the file is in use'); };
  await join(runtime, other);
  assert.equal(timers, 0);
  settings.update = save;
  settings.update({ onboarding: { completed: true, step: 'done' } });
  assert.equal(timers, 1);
  assert.equal(agents(runtime), 0);
});

test('a Start that could not be saved leaves no agent and no word in the home; a join then has only the agents of that company', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  const here = pc(t);
  anyPort(here.first);
  const runtime = await here.start('lan');
  const { settings } = runtime.services;
  const save = settings.trySave;
  settings.trySave = () => { throw new Error('the file is in use'); };
  assert.throws(() => pressStart(runtime), /in use/);
  settings.trySave = save;
  assert.ok(homeIn(here.first));
  assert.equal(agents(runtime), 0);
  assert.equal(chats(runtime), 0);
  assert.equal(runtime.services.db.all('SELECT 1 FROM messages', []).length, 0);

  await join(runtime, other);
  await until('the agent of that company', () => agents(runtime) > 0);
  assert.deepEqual(ids(runtime), ids(other.runtime));
});

for (const when of ['before', 'after'] as const) {
  test(`the app ends right ${when} "done" is saved: the next start opens that company, and Start there makes no second one`, { timeout: 60_000 }, async (t) => {
    const here = pc(t);
    let runtime = await here.start();
    const { settings } = runtime.services;
    const save = settings.update;
    settings.update = (patch, options) => {
      const done = patch.onboarding?.step === 'done';
      if (!done || when === 'after') save.call(settings, patch, options);
      if (done) throw new Error('the app is gone');
      return settings.get();
    };
    assert.throws(() => pressStart(runtime), /the app is gone/);
    const has = () => [homeIn(here.first), isSetUp(runtime.services), companyWaits(runtime.services.db), ids(runtime), chats(runtime),
      runtime.services.db.all('SELECT id FROM messages ORDER BY id', [])];
    const stands = has();
    assert.deepEqual(stands.slice(0, 3), [undefined, true, false]);
    assert.deepEqual([agents(runtime), chats(runtime)], [1, 2]);
    await runtime.shutdown('quit');
    runtime = await here.start();
    assert.deepEqual(has(), stands, 'after a restart');
    assert.equal(runtime.services.settings.get().onboarding.step === 'done', when === 'after');
    pressStart(runtime);
    assert.deepEqual(has(), stands, 'nobody greets twice');
    assert.equal(runtime.services.settings.get().onboarding.step, 'done');
  });
}

test('the PC wakes up: a home asks no AI account for its plan, a company does', { timeout: 60_000 }, async (t) => {
  const power: Power = new Set();
  const runtime = await pc(t).start(undefined, power);
  let asked = 0;
  runtime.core.accountMonitor.start = () => {};
  runtime.core.accountMonitor.resume = () => { asked++; };
  const wake = () => { for (const event of ['resume', 'online'] as const) for (const listener of power) listener(event); };
  wake();
  assert.equal(asked, 0);
  pressStart(runtime);
  wake();
  assert.equal(asked, 2);
});

test('the shells of this PC are looked for at once without homes, and in a home with the other AI tools', () => {
  // Read from the file: a test runtime never starts that search, and only Windows does.
  const main = readFileSync(new URL('../../../src/runtime/main.ts', import.meta.url), 'utf8');
  const calls = main.split('\n').filter((line) => /probeShells(?!\s*=)/.test(line)).map((line) => line.replace(/\s*\/\/.*/, '').trim());
  assert.deepEqual(calls, ['if (!userHomes.on) probeShells?.();', "if (userHomes.on && probeShells) prepare('shells', probeShells);"]);
});

// Every place where a Start can break off before the company is written: the home stays as it was.
const stop = (table: string, before = 0) => ({ services: { db } }: Runtime) => {
  db.exec(`CREATE TEMP TRIGGER broken BEFORE INSERT ON main."${table}" WHEN (SELECT count(*) FROM main."${table}") = ${before} BEGIN SELECT RAISE(ABORT, 'broke off'); END`);
  return () => db.exec('DROP TRIGGER broken');
};
const breaks: Array<[where: string, at: (runtime: Runtime) => () => void]> = [
  ['at the Manager', stop('agents')],
  ['at his chat', stop('conversations')],
  ['at his first line', stop('messages')],
  ['at the meeting', stop('conversations', 1)],
  ['at the settings file', ({ services: { settings } }) => {
    const save = settings.trySave;
    settings.trySave = () => { throw new Error('broke off'); };
    return () => { settings.trySave = save; };
  }],
  ['when the rows are kept', ({ services: { db } }) => {
    const exec = db.raw.exec.bind(db.raw);
    let broken = false;
    db.raw.exec = (sql: string) => {
      if (sql === 'COMMIT' && !broken) { broken = true; throw new Error('broke off'); }
      return exec(sql);
    };
    return () => { db.raw.exec = exec; };
  }],
];
for (const [where, at] of breaks) {
  test(`a Start breaks off ${where}: nothing of it stays, and Start works again`, { timeout: 60_000 }, async (t) => {
    const here = pc(t);
    let runtime = await here.start();
    const before = everything(runtime);
    const told: string[] = [];
    runtime.services.bus.on('agent.upserted', ({ id }) => { told.push(id); });
    const mend = at(runtime);
    assert.throws(() => pressStart(runtime), /broke off/);
    mend();
    assert.deepEqual(told, ids(runtime), 'nobody hears of an agent that did not stay');
    assert.deepEqual(everything(runtime), before);
    assert.ok(homeIn(here.first));
    assert.equal(runtime.services.settings.get().onboarding.completed, false);
    pressStart(runtime);
    const stands = (when: string) => {
      assert.equal(homeIn(here.first), undefined, when);
      assert.ok(isSetUp(runtime.services), when);
      assert.deepEqual([agents(runtime), chats(runtime)], [1, 2], when);
    };
    stands('now');
    await runtime.shutdown('quit');
    runtime = await here.start();
    stands('after a restart');
  });
}

test('an old company whose person closed every chat and never had a meeting stays as it is at every start', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  userHomes.on = false; // it is from before homes
  let runtime = await here.start();
  await runtime.shutdown('quit');
  writeFileSync(path.join(here.first, 'settings.json'), JSON.stringify({ profile: { name: 'Alex' }, onboarding: { completed: true, step: 'done' } }));
  runtime = await here.start();
  // As from before the meeting and the greeting: its Manager has worked, and the last chat was deleted.
  const { services } = runtime;
  for (const { id } of services.chats.list({ includeHidden: true })) services.chats.remove(id);
  const [stood, said] = [everything(runtime), rows(runtime)];
  assert.equal(services.db.all('SELECT 1 FROM messages', []).length, 0);
  userHomes.on = true;
  for (const when of ['once', 'twice']) {
    await runtime.shutdown('quit');
    runtime = await here.start();
    assert.deepEqual([everything(runtime), rows(runtime)], [stood, said], when);
  }
});

test('a home started without the app, from the command line, stays a home without an agent; Start makes the company', { timeout: 60_000 }, async (t) => {
  const boot = runtimes(t);
  const here = homePc(t);
  here.home(1);
  const runtime = await boot(here.first);
  assert.deepEqual([inHome(runtime.services.db), agents(runtime), chats(runtime)], [true, 0, 0]);
  pressStart(runtime);
  assert.equal(readHome(here.first), undefined);
  assert.deepEqual([agents(runtime), chats(runtime)], [1, 2]);
});

test('the mark cannot be read while the person presses Start, and the Start fails: nothing of a company stays, and the next one makes it whole', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  const file = path.join(here.first, USER_HOME_FILE);
  let runtime = await here.start();
  await runtime.shutdown('quit');
  writeFileSync(file, JSON.stringify({ version: 1, user: readHome(here.first)!.user, begin: 'new' }));
  runtime = await here.start();
  const [before, mark] = [everything(runtime), readHome(here.first)];
  assert.equal(mark?.begin, 'new');
  const { settings } = runtime.services;
  const save = settings.trySave;
  settings.trySave = () => { throw new Error('the file is in use'); };
  const free = hold(t, file);
  assert.throws(() => pressStart(runtime), /in use/);
  assert.equal(inHome(runtime.services.db), true, 'a home also while nobody can read it');
  free();
  settings.trySave = save;
  assert.deepEqual(everything(runtime), before);
  assert.deepEqual(readHome(here.first), mark, 'also how it began');
  pressStart(runtime);
  assert.deepEqual([agents(runtime), chats(runtime)], [1, 2]);
});

test('"set up" is written and taken back with the transaction around it: the folder is the same home again', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  const { services } = await here.start();
  const home = readHome(here.first);
  assert.throws(() => services.db.tx(() => { markSetUp(services); throw new Error('taken back'); }), /taken back/);
  assert.equal(isSetUp(services), false);
  assert.equal(inHome(services.db), true);
  assert.deepEqual(readHome(here.first), home);
});

test('nobody can add an agent in a home', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  const runtime = await here.start();
  const hire = () => handlers.get('agents.create')!.handler({ name: 'Test', role: 'Tester' } as never, { scope: owner, services: runtime.services, extras: runtime.network.extras } as never);
  await assert.rejects(async () => hire(), /Set up a company first/);
  assert.ok(homeIn(here.first));
  assert.equal(agents(runtime), 0);
  pressStart(runtime);
  await hire();
  assert.equal(agents(runtime), 2);
});

test('the PC with the agents gives no list: the person sees which one it is and starts without it, once', { timeout: 120_000 }, async (t) => {
  const other = await otherCompany(t);
  other.runtime.core.mesh.register(PULL_METHOD, async () => { throw new Error('not now'); }, EVERY_LINK);
  const here = pc(t);
  anyPort(here.first);
  let runtime = await here.start('lan');
  const ask = (method: string) => handlers.get(method)!.handler({} as never, { scope: owner, services: runtime.services, extras: runtime.network.extras } as never);
  assert.deepEqual(await ask('onboarding.waiting'), { pcs: [] }, 'a home waits for nobody');
  await join(runtime, other);
  const { name } = runtime.services.db.get<{ name: string }>("SELECT name FROM devices WHERE self = 0 AND kind = 'pc'", [])!;
  assert.deepEqual(await ask('onboarding.waiting'), { pcs: [name] });
  const before = chats(runtime);
  const { conversationId } = await ask('onboarding.startWithout') as { conversationId: string };
  assert.equal(agents(runtime), 1);
  assert.equal(chats(runtime), before + 1, 'his chat, and no second meeting');
  assert.ok(runtime.services.chats.messages(conversationId, { limit: 5 }).length > 0, 'he greets');
  assert.deepEqual(await ask('onboarding.waiting'), { pcs: [] });
  assert.deepEqual(await ask('onboarding.startWithout'), { conversationId });
  await runtime.shutdown('quit');
  runtime = await here.start('lan');
  assert.equal(agents(runtime), 1);
  assert.deepEqual(await ask('onboarding.waiting'), { pcs: [] });
});

test('the settings file cannot be replaced at Start: it keeps every word, the home stays, and Start works once it can', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  const file = path.join(here.first, 'settings.json');
  let runtime = await here.start();
  await runtime.shutdown('quit');
  writeFileSync(file, JSON.stringify({ profile: { name: 'Alex', company: 'Dojo' }, onboarding: { completed: false, step: 'ai' } }));
  runtime = await here.start();
  const text = readFileSync(file, 'utf8');
  const free = keepPlace(t, file);
  assert.throws(() => pressStart(runtime), /could not be saved/);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.ok(homeIn(here.first));
  assert.deepEqual([agents(runtime), chats(runtime)], [0, 0]);
  await runtime.shutdown('quit');
  free();
  runtime = await here.start();
  assert.equal(runtime.services.settings.get().profile.company, 'Dojo');
  pressStart(runtime);
  assert.deepEqual([agents(runtime), chats(runtime)], [1, 2]);
  assert.equal(runtime.services.settings.get().profile.company, 'Dojo');
});

test('another save in a home does not empty the settings file either when it cannot be replaced', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  const file = path.join(here.first, 'settings.json');
  const runtime = await here.start();
  patch(runtime, { profile: { name: 'Alex', company: 'Dojo' }, onboarding: { completed: false, step: 'ai' } });
  const text = readFileSync(file, 'utf8');
  const free = keepPlace(t, file);
  const real = fs.writeFileSync as (...args: unknown[]) => void;
  const full = t.mock.method(fs, 'writeFileSync', ((...args: unknown[]) => {
    if (args[0] !== file) return real(...args);
    real(file, ''); // written over in its place, and then the disk gives up
    throw Object.assign(new Error('EIO'), { code: 'EIO' });
  }) as never);
  syncBuiltinESMExports();
  t.after(() => { full.mock.restore(); syncBuiltinESMExports(); });
  await assert.rejects(async () => patch(runtime, { profile: { company: 'Studio' } }), /could not be saved/);
  assert.equal(readFileSync(file, 'utf8'), text);
  full.mock.restore();
  free();
  syncBuiltinESMExports();
  patch(runtime, { profile: { company: 'Studio' } });
  assert.equal(JSON.parse(JSON.stringify(runtime.services.settings.latest!())).profile.company, 'Studio');
});

test('a mark that cannot be read just now is no answer to who uses this device', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  let runtime = await here.start();
  await runtime.shutdown('quit');
  const file = path.join(here.first, USER_HOME_FILE);
  writeFileSync(file, JSON.stringify({ version: 1, user: readHome(here.first)!.user, begin: 'connect' }));
  const free = hold(t, file);
  runtime = await here.start();
  const { app } = runtime.services.host;
  assert.equal(inHome(runtime.services.db), true);
  assert.throws(() => homeHere(app), { code: 'unavailable' });
  free();
  assert.equal(homeHere(app)?.begin, 'connect');
});

for (const held of [false, true]) {
  test(`the mark cannot be read when the app starts: it is still a home, and Start makes the company${held ? ' also before it can' : ' once it can'}`, { timeout: 60_000 }, async (t) => {
    const here = pc(t);
    let runtime = await here.start();
    await runtime.shutdown('quit');
    const free = hold(t, path.join(here.first, USER_HOME_FILE));
    runtime = await here.start();
    assert.deepEqual([inHome(runtime.services.db), agents(runtime), chats(runtime)], [true, 0, 0]);
    if (!held) {
      free();
      assert.ok(homeIn(here.first));
    }
    pressStart(runtime);
    if (held) free();
    assert.equal(readHome(here.first), undefined);
    await runtime.shutdown('quit');
    runtime = await here.start();
    assert.deepEqual([agents(runtime), chats(runtime)], [1, 2]);
  });
}

test('a company whose old mark cannot be read stays a company', { timeout: 60_000 }, async (t) => {
  const here = pc(t);
  let runtime = await here.start();
  const mark = readFileSync(path.join(here.first, USER_HOME_FILE), 'utf8');
  pressStart(runtime);
  const has = () => [ids(runtime), chats(runtime), runtime.services.db.all('SELECT id FROM messages ORDER BY id', [])];
  const stands = has();
  await runtime.shutdown('quit');
  writeFileSync(path.join(here.first, USER_HOME_FILE), mark);
  hold(t, path.join(here.first, USER_HOME_FILE));
  runtime = await here.start();
  assert.deepEqual([inHome(runtime.services.db), companyWaits(runtime.services.db)], [false, false]);
  assert.deepEqual(has(), stands);
});
