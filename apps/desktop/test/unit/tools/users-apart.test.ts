// The companies of the same user on one PC (root/local-users.ts companiesOfUser, root/company-caller.ts): what a company's
// agents list, name, copy from and call where this PC has several users, which calls a company takes, and that nothing of it
// shows while the switch is off. Three companies on a temporary PC, each with its own services, tools and loopback runtime
// serving the real rpc handlers: Blue Studio (the first) and Blue Garden (company-3), and Green Works (company-2).
// Owns: these assertions only. Never: reads the real data folders, a real company's runtime.json or the real registrations.

import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setup, tool } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { callCompany, companyFolder } from '../../../src/runtime/root/companies.ts';
import { NO_COMPANY, signedAs } from '../../../src/runtime/root/company-caller.ts';
import { companiesOfUser, createLocalUser, severalUsers, usersApart } from '../../../src/runtime/root/local-users.ts';
import { saveProfile } from '../../../src/runtime/root/profiles.ts';
import { bind, bindingFile } from '../../../src/runtime/root/person.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { RUN_STATE_FILE } from '../../../src/shared/model/launch.ts';
import { toErrorData } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const BOUNDED = { timeout: 30_000 };
const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const AGENT = { kind: 'owner', agentId: 'ag_tom' };
const SCRIPT = { kind: 'owner' };
const WINDOW = { kind: 'owner', person: true, desktop: true };
/** Trust AI: every company method reaches its handler for an agent and a script too, companies.export among them. */
const TRUST = {
  security: { current: () => ({ mode: 'trust' }), check: () => 'open', gate: async () => ({ ok: true }) }, org: { get: () => ({ name: 'Tom' }) },
  settings: { get: () => ({ security: { mode: 'trust' } }), update: () => assert.fail('nothing is saved') },
};
const MAIN = { kind: 'owner', main: true };
const PHONE = { kind: 'device', deviceId: 'dev_phone' };
const ALL = ['Blue Studio', 'Green Works', 'Blue Garden'];
const BLUES = ['Blue Studio', 'Blue Garden'];

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-users-apart-'));
const table = createHandlerTable();
const switched = usersApart.on;
after(() => { usersApart.on = switched; rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); });

const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const named = (dataDir: string, company: string) => writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ profile: { company } }));

type Sent = Record<string, unknown>;

/** The companies that rest now, by folder: what starts each again. */
const resting = new Map<string, () => void>();

/** One company with its runtime: `heard` is every call that reached it, `ran` the agents its tool ran for. */
async function company(t: TestContext, companies: { first: string; dir: string }, dataDir: string, name: string) {
  mkdirSync(dataDir, { recursive: true });
  named(dataDir, name);
  const h = setup();
  const app = { dataDir, companies };
  const token = 'tok_' + randomUUID();
  const heard: Array<{ method: string; params: Sent }> = [];
  const ran: string[] = [];
  const opened: unknown[] = [];
  const removed: unknown[] = [];
  const services = h.services as RuntimeServices;
  const registry = new Registry({ services: () => services });
  Object.assign(services as unknown as Sent, {
    tools: registry, modes: { get: () => GENERAL }, secrets: { redact: (text: string) => text, list: () => [] },
    apps: { list: () => [], validateAdd: () => undefined, mutate: () => undefined },
    host: { app, openCompany: async (wanted: { id: string | null }) => { opened.push(wanted); resting.get(companyFolder(app, wanted.id) ?? '')?.(); return { ok: true }; }, removeCompany: async (wanted: unknown) => { removed.push(wanted); return { ok: true }; } },
  });
  for (const wanted of ['tools.call', 'companies.list', 'apps.copy_from']) registry.register(builtinTools().find((entry) => entry.name === wanted)!);
  registry.register(tool('notes.jot', 'write_local', { run: async (_args, ctx: ToolContext) => { ran.push(ctx.agent.name); return { content: [{ type: 'text', text: `jotted in ${name}` }] }; } }));

  const rpc = async (method: string, params: unknown, scope: object, over: object = {}) => table.get(method)!.handler(params as never, {
    scope, services: { ...services, ...over }, extras: { company: { leaveAll: async () => undefined, leaveAlone: async () => undefined } }, topics: new Set(), signal: new AbortController().signal,
  } as never);
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { body += chunk; });
    req.on('end', async () => {
      if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end('{}'); return; }
      const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: Sent };
      heard.push({ method, params });
      const answer = await rpc(method, params, SCRIPT).then((result) => ({ id, result }), (error) => ({ id, error: toErrorData(error) }));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const runtimeFile = path.join(dataDir, 'runtime.json');
  const runs = () => writeFileSync(runtimeFile, JSON.stringify({ port: (server.address() as AddressInfo).port, token, pid: process.pid, at: new Date(0).toISOString() }));
  runs();

  let calls = 0;
  const call = async (wanted: string, args: Sent = {}) => {
    calls += 1;
    return registry.call(wanted, args, { agent: h.org.require('ag_tom'), runId: 'run_1', conversationId: h.chat.id, mode: 'general', signal: new AbortController().signal, status: () => {} }, `c${calls}`);
  };
  return {
    app, dataDir, db: h.db, heard, ran, opened, removed, runtimeFile, rpc, call,
    /** The names its agent's companies.list gives. */
    listed: async () => {
      const answer = textOf(await call('companies.list'));
      assert.match(answer, /^\s*\{/, 'companies.list answered with a list, not an error');
      return (JSON.parse(answer) as { companies: Array<{ name: string }> }).companies.map((entry) => entry.name);
    },
    /** What its agent hears that runs a tool in the company it names. */
    into: async (wanted: string) => textOf(await call('tools.call', { name: 'notes.jot', args: {}, company: wanted })),
    tools: () => heard.filter((frame) => frame.method === 'companies.tool').map((frame) => frame.params),
    belongsTo: (id: string) => bind(dataDir, { id, storeId: randomUUID() }),
    /** It ended itself because it stood still; opened again, it runs as before. */
    rests: () => {
      const state = path.join(dataDir, RUN_STATE_FILE);
      rmSync(runtimeFile);
      writeFileSync(state, JSON.stringify({ state: 'quit', at: 1, by: 'rest' }));
      resting.set(dataDir, () => { resting.delete(dataDir); writeFileSync(state, JSON.stringify({ state: 'running', at: 2 })); runs(); });
    },
  };
}

/** The three companies, none of them with a user yet; the switch as asked, until the test ends. */
async function pc(t: TestContext, on = true) {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const companies = { first, dir: first + ' Companies' };
  const studio = await company(t, companies, first, 'Blue Studio');
  const works = await company(t, companies, path.join(companies.dir, 'company-2'), 'Green Works');
  const garden = await company(t, companies, path.join(companies.dir, 'company-3'), 'Blue Garden');
  usersApart.on = on;
  t.after(() => { usersApart.on = switched; });
  return { studio, works, garden, companies };
}

/** Two registered users: Blue Studio and Blue Garden belong to one, Green Works to the other. */
async function twoUsers(t: TestContext, on = true) {
  const three = await pc(t, on);
  const blue = createLocalUser(three.studio.app, 'Dana Lane').id;
  const green = createLocalUser(three.studio.app, 'Kim Reed').id;
  three.studio.belongsTo(blue);
  three.garden.belongsTo(blue);
  three.works.belongsTo(green);
  return { ...three, blue, green };
}

const sent = (over: Sent = {}) => ({ name: 'notes.jot', args: {}, agentId: 'ag_tom', agentName: 'Tom', runId: 'run_1', callId: 'c1', mode: 'general', from: 'Blue Studio', ...over });
type Company = Awaited<ReturnType<typeof company>>;
const labels = async (at: Company, scope: object) => ((await at.rpc('companies.list', {}, scope)) as { companies: Array<{ label: string }> }).companies.map((entry) => entry.label);
/** What a call answers when it fails, as the other side of the wire reads it. */
const failed = async (run: Promise<unknown>) => { const { code, message } = await run.then(() => assert.fail('it went through'), toErrorData); return { code, message }; };

test('two users on one PC: an agent lists, names and calls only its own user\'s companies, and another one sounds like none at all', BOUNDED, async (t) => {
  const { studio, works, garden } = await twoUsers(t);
  assert.deepEqual([await studio.listed(), await garden.listed(), await works.listed()], [BLUES, BLUES, ['Green Works']]);
  for (const wanted of ['Green Works', 'green works', 'company-2', 'Nowhere']) {
    assert.equal(await studio.into(wanted), `No company on this PC is called "${wanted}". Companies here: Blue Studio (this one), Blue Garden.`);
  }
  for (const wanted of ['Blue Studio', 'first', 'company-3', 'Nowhere']) {
    assert.equal(await works.into(wanted), `There is no other company on this PC, so "${wanted}" names none (companies.list).`);
  }
  assert.deepEqual(works.heard, [], 'nothing was even asked there');
  assert.deepEqual([studio.ran, works.ran, garden.ran], [[], [], []]);
});

test('a namesake of another user neither shows nor makes a name mean two companies', BOUNDED, async (t) => {
  const { studio, works } = await twoUsers(t);
  named(works.dataDir, 'Blue Garden');
  assert.deepEqual(await studio.listed(), BLUES);
  assert.equal(await studio.into('Blue Garden'), 'In Blue Garden:\njotted in Blue Garden');
  assert.deepEqual(works.heard, []);
});

test('a call into a company of the same user runs there, signed by the company it comes from and under that company\'s own name', BOUNDED, async (t) => {
  const { studio, garden } = await twoUsers(t);
  assert.equal(await studio.into('Blue Garden'), 'In Blue Garden:\njotted in Blue Garden');
  assert.equal(await garden.into('Blue Studio'), 'In Blue Studio:\njotted in Blue Studio');
  assert.deepEqual([garden.ran, studio.ran], [['Tom (Blue Studio)'], ['Tom (Blue Garden)']]);
  const [{ folder, proof }] = garden.tools();
  assert.equal(folder, 'first');
  assert.match(String(proof), /^[0-9a-f]{64}$/, 'a signature, never the token');

  const call = sent({ from: 'Somebody Else', callId: 'c9' });
  await callCompany(garden.dataDir, 'companies.tool', { ...call, ...signedAs(studio.app, garden.dataDir, call) });
  assert.equal(garden.ran.at(-1), 'Tom (Blue Studio)', 'the name it gives itself does not count');
});

test('a company takes no call that its own user\'s company did not sign, and says the same as one that does not exist', BOUNDED, async (t) => {
  const { studio, works, garden } = await twoUsers(t);
  const call = sent();
  const good = signedAs(studio.app, garden.dataDir, call);
  assert.ok(good.proof && good.folder);
  const refused: Array<[string, Sent]> = [
    ['only a name', call],
    ['a folder without a signature', { ...call, folder: 'first' }],
    ['an empty signature', { ...call, folder: 'first', proof: '' }],
    ['an empty folder', { ...call, ...good, folder: '' }],
    ['a made-up signature', { ...call, folder: 'first', proof: '0'.repeat(64) }],
    ['the other user\'s own signature', { ...call, ...signedAs(works.app, garden.dataDir, call) }],
    ['the other user\'s signature under this one\'s folder', { ...call, ...signedAs(works.app, garden.dataDir, call), folder: 'first' }],
    ['a signature for another company', { ...call, ...signedAs(studio.app, works.dataDir, call) }],
    ['a signature of another tool', { ...call, ...good, name: 'companies.list' }],
    ['a signature of another agent', { ...call, ...good, agentId: 'ag_eve' }],
    ['a signature of another run', { ...call, ...good, runId: 'run_2' }],
    ['a signature of another call', { ...call, ...good, callId: 'c2' }],
    ['this company itself', { ...call, ...signedAs(garden.app, garden.dataDir, call) }],
    ['a folder that is not there', { ...call, ...good, folder: 'company-9' }],
  ];
  for (const [what, params] of refused) {
    assert.deepEqual(await failed(callCompany(garden.dataDir, 'companies.tool', params)), { code: 'forbidden', message: NO_COMPANY }, what);
  }
  assert.deepEqual(garden.ran, []);
  await callCompany(garden.dataDir, 'companies.tool', { ...call, ...good });
  assert.deepEqual(garden.ran, ['Tom (Blue Studio)'], 'the one it signed runs');
});

test('the signature names the company, not the path one side writes for it', BOUNDED, async (t) => {
  const { studio, works, garden } = await twoUsers(t);
  const root = path.dirname(studio.dataDir);
  const link = path.join(tmp, 'link-' + randomUUID());
  symlinkSync(root, link, 'junction');
  const through = (dir: string) => path.join(link, path.relative(root, dir));
  const { first, dir } = studio.app.companies;
  const app = { dataDir: through(studio.dataDir), companies: { first: through(first), dir: through(dir) } };
  const call = sent();
  await callCompany(garden.dataDir, 'companies.tool', { ...call, ...signedAs(app, through(garden.dataDir), call) });
  assert.deepEqual(garden.ran, ['Tom (Blue Studio)']);
  assert.equal((await failed(callCompany(garden.dataDir, 'companies.tool', { ...call, ...signedAs(app, through(works.dataDir), call) }))).message, NO_COMPANY);
  assert.deepEqual(signedAs(app, path.join(tmp, 'elsewhere'), call), {}, 'a folder that is no company here is not signed for');
});

test('the refusal comes before anything a company says about itself', BOUNDED, async (t) => {
  const { studio, garden } = await twoUsers(t);
  new DevicesRepo(garden.db).upsert({ id: 'dev_firm', name: 'firm-pc', kind: 'pc', role: 'home', fingerprint: 'fp_firm', addresses: [], caps: {}, status: 'online', self: false, joinedAs: 'employee' });
  const call = sent();
  assert.equal((await failed(callCompany(garden.dataDir, 'companies.tool', call))).message, NO_COMPANY);
  assert.match((await failed(callCompany(garden.dataDir, 'companies.tool', { ...call, ...signedAs(studio.app, garden.dataDir, call) }))).message, /as an employee of another firm/);
});

test('a company that says it is not there is answered like a name nobody has', BOUNDED, async (t) => {
  const { studio, garden } = await twoUsers(t);
  rmSync(studio.runtimeFile); // it cannot sign
  assert.equal(await studio.into('Blue Garden'), 'There is no other company on this PC, so "Blue Garden" names none (companies.list).');
  assert.equal(garden.tools().length, 1, 'that company was asked and said so itself');
  assert.deepEqual(garden.ran, []);
});

test('one person\'s older companies stay together although their profile ids differ, beside a registered user too', BOUNDED, async (t) => {
  const { studio, works, garden, companies } = await pc(t);
  studio.belongsTo(randomUUID());
  garden.belongsTo(randomUUID()); // person.ts gives a company that nothing places an id of its own
  assert.equal(severalUsers(studio.app), false);
  assert.deepEqual(await studio.listed(), ALL, 'nobody is registered: all of them, the one without a record too');
  assert.equal(await studio.into('Blue Garden'), 'In Blue Garden:\njotted in Blue Garden');
  assert.equal(await studio.into('Green Works'), 'In Green Works:\njotted in Green Works');
  assert.deepEqual(Object.keys(garden.tools()[0]).filter((key) => key === 'folder' || key === 'proof'), [], 'and nothing to sign');

  const registry = path.join(companies.dir, '.profiles', 'local');
  mkdirSync(registry, { recursive: true });
  mkdirSync(path.join(registry, 'notes'));
  writeFileSync(path.join(registry, 'notes.txt'), '');
  assert.equal(severalUsers(studio.app), false, 'what is no user\'s id says nothing');
  const odd = path.join(registry, randomUUID());
  writeFileSync(odd, '');
  assert.equal(severalUsers(studio.app), true, 'a user\'s id that is no folder may be somebody\'s');
  rmSync(odd);

  const kim = createLocalUser(studio.app, 'Kim Reed').id;
  assert.equal(severalUsers(studio.app), true);
  assert.deepEqual(await studio.listed(), ALL, 'a user without a company takes none away');
  assert.equal(await garden.into('Green Works'), 'In Green Works:\njotted in Green Works', 'one without a record is an older one');

  works.belongsTo(kim);
  assert.deepEqual([await studio.listed(), await garden.listed(), await works.listed()], [BLUES, BLUES, ['Green Works']], 'the new user and the older companies are apart, both ways');
  assert.equal(await studio.into('Blue Garden'), 'In Blue Garden:\njotted in Blue Garden');
  assert.equal(await garden.into('Blue Studio'), 'In Blue Studio:\njotted in Blue Studio');
});

test('a company whose record cannot be read is on its own until it can; a registration that cannot be read is still a user\'s', BOUNDED, async (t) => {
  const { studio, works, garden, companies, green } = await twoUsers(t);
  writeFileSync(bindingFile(garden.dataDir), '{');
  const of = (at: Company) => companiesOfUser(at.app).map((entry) => entry.label);
  assert.deepEqual([await studio.listed(), of(garden), await works.listed()], [['Blue Studio'], ['Blue Garden'], ['Green Works']]);
  assert.equal(await garden.into('Blue Studio'), 'There is no other company on this PC, so "Blue Studio" names none (companies.list).');
  const call = sent();
  assert.equal((await failed(callCompany(studio.dataDir, 'companies.tool', { ...call, ...signedAs(garden.app, studio.dataDir, call) }))).message, NO_COMPANY);

  writeFileSync(path.join(companies.dir, '.profiles', 'local', green, 'profile.json'), '{');
  assert.deepEqual([await studio.listed(), await works.listed()], [['Blue Studio'], ['Green Works']]);

  writeFileSync(bindingFile(works.dataDir), '{');
  assert.deepEqual([of(studio), of(garden), of(works)], [['Blue Studio'], ['Blue Garden'], ['Green Works']], 'two unreadable records do not make one user');
});

test('no record at all makes an older company; one that cannot be read, or something else in the place of the record or the folder, is on its own', BOUNDED, async (t) => {
  const { studio, works, garden, companies } = await twoUsers(t);
  const of = (at: Company) => companiesOfUser(at.app).map((entry) => entry.label);
  rmSync(bindingFile(studio.dataDir));
  rmSync(bindingFile(garden.dataDir));
  assert.deepEqual([of(studio), of(garden), of(works)], [BLUES, BLUES, ['Green Works']]);
  // The PC's record may name an added user for either; while it cannot be read, nobody knows.
  const record = path.join(companies.dir, '.profiles', 'owners.db');
  writeFileSync(record, 'no database');
  assert.deepEqual([of(studio), of(garden), of(works)], [['Blue Studio'], ['Blue Garden'], ['Green Works']], 'each on its own until the PC\'s record can be read');
  rmSync(record);
  assert.deepEqual([of(studio), of(garden), of(works)], [BLUES, BLUES, ['Green Works']]);

  mkdirSync(bindingFile(garden.dataDir));
  assert.deepEqual([of(studio), of(garden)], [['Blue Studio'], ['Blue Garden']]);
  rmSync(bindingFile(garden.dataDir), { recursive: true });
  assert.deepEqual([of(studio), of(garden)], [BLUES, BLUES]);

  const moved = studio.dataDir + ' moved';
  renameSync(studio.dataDir, moved);
  symlinkSync(moved, studio.dataDir, 'junction');
  assert.deepEqual([of(studio), of(garden)], [['Blue Studio'], ['Blue Garden']], 'a link in the place of the folder');
});

test('the list still comes where a record cannot be read, this company\'s own too, also with facts', BOUNDED, async (t) => {
  for (const on of [true, false]) {
    const { studio, works, garden } = await twoUsers(t, on);
    for (const broken of [garden, studio]) {
      writeFileSync(bindingFile(broken.dataDir), '{');
      for (const params of [{}, { facts: true }]) {
        for (const [scope, names] of [[WINDOW, ALL], [AGENT, on ? ['Blue Studio'] : ALL]] as const) {
          const { companies } = await studio.rpc('companies.list', params, scope, TRUST) as { companies: Array<{ label: string }> };
          assert.deepEqual(companies.map((entry) => entry.label), names, JSON.stringify([on, params, scope]));
        }
      }
      assert.deepEqual([await studio.listed(), await garden.listed(), await works.listed()], on ? [['Blue Studio'], ['Blue Garden'], ['Green Works']] : [ALL, ALL, ALL]);
    }
  }
});

test('an added user whose card is gone is still a user: their company does not count among the older ones', BOUNDED, async (t) => {
  const { studio, works, garden, companies, blue, green } = await twoUsers(t);
  const card = (id: string) => path.join(companies.dir, '.profiles', 'local', id, 'profile.json');
  rmSync(card(green));
  studio.belongsTo(randomUUID());
  garden.belongsTo(randomUUID());
  assert.deepEqual([await studio.listed(), await garden.listed(), await works.listed()], [BLUES, BLUES, ['Green Works']]);
  assert.equal(await works.into('Blue Garden'), 'There is no other company on this PC, so "Blue Garden" names none (companies.list).');
  const call = sent({ from: 'Green Works' });
  assert.equal((await failed(callCompany(garden.dataDir, 'companies.tool', { ...call, ...signedAs(works.app, garden.dataDir, call) }))).message, NO_COMPANY);
  assert.deepEqual(garden.ran, []);

  rmSync(card(blue));
  assert.equal(severalUsers(studio.app), true, 'also with no card left at all');
  assert.deepEqual([await studio.listed(), await works.listed()], [BLUES, ['Green Works']]);
});

test('a call starts a resting company of the same user; one of another user stays at rest and sounds like none at all', BOUNDED, async (t) => {
  const { studio, works, garden } = await twoUsers(t);
  works.rests();
  garden.rests();
  for (const wanted of ['Green Works', 'company-2', 'Nowhere']) {
    assert.equal(await studio.into(wanted), `No company on this PC is called "${wanted}". Companies here: Blue Studio (this one), Blue Garden.`);
  }
  for (const [method, params] of [['companies.export', { dir: tmp }], ['companies.leave', {}], ['companies.remove', {}], ['companies.open', {}]] as const) {
    for (const scope of [AGENT, SCRIPT]) {
      const [other, none] = [await failed(studio.rpc(method, { ...params, id: 'company-2' }, scope, TRUST)), await failed(studio.rpc(method, { ...params, id: 'company-9' }, scope, TRUST))];
      assert.deepEqual(other, none, method);
      assert.equal(other.code, 'not_found', method);
    }
  }
  assert.deepEqual([studio.opened, studio.removed, works.heard], [[], [], []], 'nothing was started or asked for it');
  assert.ok(resting.has(works.dataDir), 'it still rests');

  assert.equal(await studio.into('Blue Garden'), 'In Blue Garden:\njotted in Blue Garden');
  assert.deepEqual(studio.opened, [{ id: 'company-3', background: true }]);
  assert.deepEqual(garden.ran, ['Tom (Blue Studio)'], 'the call it was started for is signed too');
});

test('with the switch off nothing changes: the same list, texts and calls, nothing signed and nothing asked for', BOUNDED, async (t) => {
  const { studio, works } = await twoUsers(t, false);
  assert.equal(severalUsers(studio.app), false);
  assert.deepEqual([await studio.listed(), await works.listed()], [ALL, ALL]);
  assert.equal(await studio.into('Nowhere'), 'No company on this PC is called "Nowhere". Companies here: Blue Studio (this one), Green Works, Blue Garden.');
  assert.equal(await studio.into('Green Works'), 'In Green Works:\njotted in Green Works');
  const [params] = works.tools();
  assert.deepEqual([params.from, 'folder' in params, 'proof' in params], ['Blue Studio', false, false]);
  await callCompany(works.dataDir, 'companies.tool', sent({ from: 'Any Name' }));
  assert.deepEqual(works.ran, ['Tom (Blue Studio)', 'Tom (Any Name)']);
  assert.deepEqual(await labels(studio, AGENT), ALL);
});

test('apps.copy_from takes from a company of the same user and names no other', BOUNDED, async (t) => {
  const { studio, works, garden } = await twoUsers(t);
  for (const at of [works, garden]) {
    mkdirSync(path.join(at.dataDir, 'connectors'), { recursive: true });
    writeFileSync(path.join(at.dataDir, 'connectors', 'mcp.json'), JSON.stringify({ mcpServers: { books: { url: 'https://books.example.com/mcp' } } }));
  }
  for (const wanted of ['Green Works', 'company-2', 'Nowhere']) {
    assert.equal(textOf(await studio.call('apps.copy_from', { company: wanted })), `No other company "${wanted}" on this PC. Companies: Blue Garden.`);
  }
  assert.equal(textOf(await works.call('apps.copy_from', { company: 'Blue Garden' })), 'There is no other company on this PC.');
  assert.match(textOf(await studio.call('apps.copy_from', { company: 'Blue Garden' })), /"added":\s*\[\s*"books"/);
});

test('the company methods: an agent and a script see their own user\'s companies, the person and main all of this PC\'s', BOUNDED, async (t) => {
  const { studio, works } = await twoUsers(t);
  for (const scope of [AGENT, SCRIPT]) assert.deepEqual([await labels(studio, scope), await labels(works, scope)], [BLUES, ['Green Works']]);
  for (const scope of [WINDOW, MAIN, PHONE]) assert.deepEqual(await labels(studio, scope), ALL, JSON.stringify(scope));

  const dir = path.join(tmp, 'exports');
  for (const scope of [AGENT, SCRIPT]) {
    for (const [method, params] of [['companies.remove', {}], ['companies.leave', {}], ['companies.export', { dir }], ['companies.open', {}], ['companies.open', { create: true }]] as const) {
      const theirs = await failed(studio.rpc(method, { ...params, id: 'company-2' }, scope, TRUST));
      assert.deepEqual(theirs, await failed(studio.rpc(method, { ...params, id: 'company-9' }, scope, TRUST)), `${method}: as one that is not there`);
      assert.notEqual(theirs.code, 'forbidden', `${method}: the look for the company answered`);
      assert.doesNotMatch(theirs.message, /Green/);
    }
  }
  assert.deepEqual([works.heard, studio.opened, studio.removed], [[], [], []], 'nothing reached that company or main');

  await studio.rpc('companies.open', { id: 'company-3' }, AGENT);
  await studio.rpc('companies.open', { create: true }, AGENT);
  await studio.rpc('companies.open', { id: 'company-2' }, WINDOW);
  assert.deepEqual(studio.opened, [{ id: 'company-3' }, { id: 'company-4', create: true }, { id: 'company-2' }], 'a new one is its own user\'s (rpc/new-company-user.test.ts)');
  await studio.rpc('companies.open', { id: 'company-9', create: true }, WINDOW);
  assert.deepEqual(studio.opened.at(-1), { id: 'company-9', create: true }, 'the person can name a folder not yet in the list');
  await studio.rpc('companies.remove', { id: 'company-3' }, AGENT);
  await studio.rpc('companies.remove', { id: 'company-2' }, WINDOW);
  await works.rpc('companies.remove', { id: 'company-2' }, SCRIPT);
  assert.deepEqual([studio.removed, works.removed], [
    [{ id: 'company-3', name: 'Blue Garden' }, { id: 'company-2', name: 'Green Works' }], [{ id: 'company-2', name: 'Green Works' }],
  ], 'its own companies, and what the person takes off');
});

test('an agent that may join profiles is offered none of another user, neither to join nor for a new company', BOUNDED, async (t) => {
  const photo = 'data:image/jpeg;base64,abcd';
  const { studio, blue, green } = await twoUsers(t, true);
  saveProfile(studio.app, 'Dana Lane', photo);
  type Listed = { companies: Array<{ profile?: { id: string; photo?: string }; userAdded?: true }> };
  const { companies } = await studio.rpc('companies.list', {}, AGENT, TRUST) as Listed;
  assert.deepEqual(companies.map((entry) => entry.profile?.id), [blue, blue]);
  assert.ok(companies.every((entry) => !('userAdded' in entry) && !('photo' in entry.profile!)), 'who was added here is for the window\'s forms only');
  const windowList = (await studio.rpc('companies.list', {}, WINDOW, TRUST) as Listed).companies;
  assert.deepEqual(windowList.map((entry) => entry.userAdded), [true, true, true]);
  assert.deepEqual(windowList.map((entry) => entry.profile?.photo), [photo, undefined, photo]);
  for (const [method, more] of [['profiles.join', {}], ['profiles.createCompany', { company: 'New Place' }]] as const) {
    const theirs = await failed(studio.rpc(method, { ...more, profileId: green }, AGENT, TRUST));
    assert.deepEqual(theirs, await failed(studio.rpc(method, { ...more, profileId: randomUUID() }, AGENT, TRUST)), `${method}: as one that is not there`);
  }
  assert.deepEqual(companiesOfUser(studio.app).map((entry) => entry.id), [null, 'company-3']);
  assert.deepEqual(studio.opened, []);
});
