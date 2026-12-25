// B-075 (owner 04.11.2026: an agent could not find "Company 2" and asked back): agents act across the person's companies
// on this PC. tools.find finds companies.list for "companies list" / "other company" (not only the spaces); a call with
// company – through tools.call or in its own arguments – runs in that company's runtime over loopback (a fake runtime
// here, serving the real companies.tool and companies.list handlers), journaled here with the company in its summary, the
// result naming the company and that company's secret values masked, the tools there working as for an agent of that PC
// (no fromPc); this company runs it here; unknown, not running and refused companies are plain failures; a break-off
// leaves the effect unknown; tools.call's company stays apart from a tool's own `company` argument; the caller's abort
// listener goes once a call settles; a company where the person is an employee takes no calls; secrets.export /
// secrets.delete / companies.list are offered in every mode. 22.12.2026 (live: a mailbox connected in the other company was
// "Unknown tool" here): what only that company has – its connected apps – runs there too, journaled as an outside effect on
// both sides and judged strictly by this company's gate; a name it lacks gets its own closest ones, and tools.find run there
// lists what it has. A resend after the call ended answers as the first one did; out of a company where the person is an
// employee no call goes into their other companies and no MCP server is copied from one; a "once" counts for the company
// it was asked for.
// Owns: these assertions only. Never: reads the real data folders or a real company's runtime.json.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setup, tool } from './helpers.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { guestRunId } from '../../../src/runtime/tools/guest.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { callTarget, metaTools, rankTools } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { runCompanyTool } from '../../../src/runtime/tools/builtin/companies.ts';
import { callCompany, callResting, companyRests } from '../../../src/runtime/root/companies.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { appNeeds } from '../../../src/runtime/security/needs.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { toErrorData } from '../../../src/shared/errors.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput, ToolSpec } from '../../../src/runtime/tools/types.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const BOUNDED = { timeout: 15_000 };
const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const TASKS_ONLY = { ...GENERAL, key: 'tasks', tools: ['tasks.*'] } as unknown as ModeInfo;
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-companies-tools-'));
const first = path.join(tmp, 'Autark');
const dir = path.join(tmp, 'Autark Companies');
const second = path.join(dir, 'company-2');
mkdirSync(first, { recursive: true });
writeFileSync(path.join(first, 'settings.json'), '{ "profile": { "company": "Teydra lab" } }');
mkdirSync(second, { recursive: true });
writeFileSync(path.join(second, 'settings.json'), '{ "profile": { "company": "Side Shop" } }');
mkdirSync(path.join(dir, 'company-3'), { recursive: true }); // never started: no runtime.json, no name yet
writeFileSync(path.join(dir, 'company-3', 'settings.json'), '{}'); // a company's own file – an empty folder is a leftover (host/company-folder.ts)

/** A jot tool that records where it ran, what it saw and who called. */
function jot(where: string, seen: Array<{ where: string; args: Record<string, unknown>; agent: string; fromPc?: string }>) {
  return tool('notes.jot', 'write_local', {
    description: 'Write a short jot.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', minLength: 1 } }, required: ['text'], additionalProperties: false },
    run: async (args, ctx: ToolContext) => {
      seen.push({ where, args, agent: ctx.agent.name, fromPc: ctx.fromPc });
      return { content: [{ type: 'text', text: `jotted ${String(args.text)} in ${where} with b-pass-123` }] };
    },
  });
}

const seen: Array<{ where: string; args: Record<string, unknown>; agent: string; fromPc?: string }> = [];

/** A connected app's tool with its own `company` argument (a CRM's), recording where it ran and with what. */
function crm(where: string) {
  return tool('crm.add', 'write_local', {
    description: 'Add a contact.',
    inputSchema: { type: 'object', properties: { company: { type: 'string' } }, required: ['company'], additionalProperties: false },
    run: async (args, ctx: ToolContext) => { seen.push({ where, args, agent: ctx.agent.name, fromPc: ctx.fromPc }); return { content: [{ type: 'text', text: 'added' }] }; },
  });
}

/** Company B ("Side Shop", company-2): its own services and registry, behind a fake loopback runtime. */
const b = setup();
const servicesB = b.services as RuntimeServices;
const registryB = new Registry({ services: () => servicesB });
servicesB.tools = registryB;
registryB.register(jot('Side Shop', seen));
registryB.register(crm('Side Shop'));
servicesB.secrets = { redact: (text: string) => text.split('b-pass-123').join('[masked]') } as unknown as RuntimeServices['secrets'];
servicesB.host = { app: { dataDir: second, companies: { first, dir } } } as unknown as RuntimeServices['host'];
servicesB.devices = {
  self: () => ({ id: 'dev_b' }),
  list: () => [{ id: 'dev_b', name: 'notebook', kind: 'pc', status: 'online', self: true }, { id: 'dev_srv', name: 'office-pc', kind: 'pc', status: 'online', self: false }],
  online: () => true,
} as unknown as RuntimeServices['devices'];

/** Company A ("Teydra lab", the first): the caller. */
const a = setup();
const servicesA = a.services as RuntimeServices;
const registryA = new Registry({ services: () => servicesA });
servicesA.tools = registryA;
servicesA.modes = { get: () => GENERAL } as unknown as RuntimeServices['modes'];
servicesA.host = { app: { dataDir: first, companies: { first, dir } } } as unknown as RuntimeServices['host'];
for (const entry of metaTools) registryA.register(entry);
registryA.register(jot('Teydra lab', seen));
registryA.register(tool('only.here', 'read', { description: 'A tool only this company has.' }));
registryA.register(crm('Teydra lab'));
// Its describe reads this company's data and throws here (as secrets.run with that company's handles); the fake runtime
// drops the connection for it after the call arrived.
registryA.register(tool('notes.drop', 'write_local', { describe: () => { throw new Error('unknown handle'); } }));
const base = (): Omit<ToolContext, 'services'> => ({ agent: a.org.require('ag_tom'), runId: 'run_1', conversationId: a.chat.id, mode: 'general', signal: new AbortController().signal, status: () => {} });

/** What only Side Shop has: a connected mailbox, and a connector of a name that is another one in Teydra lab. */
const mail: Array<{ name: string; args: Record<string, unknown> }> = [];
const note = (name: string, answer: string) => async (args: Record<string, unknown>) => { mail.push({ name, args }); return { content: [{ type: 'text' as const, text: answer }] }; };
const QUERY = { type: 'object', properties: { query: { type: 'string', minLength: 1 } }, additionalProperties: false };
registryB.register(tool('app.shop.search', 'read', { description: 'Search the mails of shop@example.com.', inputSchema: QUERY, run: note('app.shop.search', '2 mails, one with b-pass-123') }));
registryB.register(tool('app.shop.send', 'communicate', {
  description: 'Send a mail from shop@example.com.',
  inputSchema: { type: 'object', properties: { to: { type: 'string' }, body: { type: 'string' } }, required: ['to', 'body'], additionalProperties: false },
  describe: (args) => ({ summary: `Mail to ${String(args.to)}`, reversible: false, external: true }), run: note('app.shop.send', 'sent'),
}));
registryB.register(tool('app.crm.find', 'read', { inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false }, run: note('app.crm.find', 'found there') }));
registryA.register(tool('app.crm.find', 'read', { inputSchema: { type: 'object', properties: { customer: { type: 'integer' } }, required: ['customer'], additionalProperties: false }, run: note('app.crm.find here', 'found here') }));

/** Both companies with their real journals while `run` runs; it reads what each wrote down of the calls in run `runId`. */
async function journaledIn(runId: string, run: (read: { here(): JournalLine[]; there(): JournalLine[] }) => Promise<void>): Promise<void> {
  const before = [servicesA.runs, servicesB.runs];
  const [here, there] = [a, b].map((company) => new Journal({ db: company.db, bus: company.bus, clock: company.clock }));
  servicesA.runs = here as unknown as RuntimeServices['runs'];
  servicesB.runs = there as unknown as RuntimeServices['runs'];
  here.start({ id: runId, agentId: 'ag_tom', conversationId: a.chat.id, trigger: 'message' });
  const calls = (journal: Journal, id: string): JournalLine[] => journal.items(id).filter((item) => item.kind === 'tool_call')
    .map((item) => ({ name: item.name, effect: item.effectStatus, ...(item.data as { summary?: string; args?: string }) }));
  try { await run({ here: () => calls(here, runId), there: () => calls(there, guestRunId({ runId }, { kind: 'company', id: 'Teydra lab' })) }); } finally { [servicesA.runs, servicesB.runs] = before; }
}
interface JournalLine { name?: string; effect?: string; summary?: string; args?: string }

const methods: string[] = [];
let server: Server;
before(async () => {
  const table = createHandlerTable();
  server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => { body += chunk; });
    req.on('end', async () => {
      if (req.headers.authorization !== 'Bearer tok_b') { res.writeHead(401).end(JSON.stringify({ id: 0, error: { code: 'forbidden', message: 'A valid token is required.' } })); return; }
      const frame = JSON.parse(body) as { id: number; method: string; params?: { name?: unknown } };
      methods.push(frame.method);
      if (frame.params?.name === 'notes.drop') { req.socket.destroy(); return; }
      try {
        const result = await table.get(frame.method)!.handler(frame.params as never, { scope: { kind: 'owner' }, services: servicesB, extras: {}, topics: new Set(), signal: new AbortController().signal } as never);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: frame.id, result }));
      } catch (error) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: frame.id, error: toErrorData(error) }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  writeFileSync(path.join(second, 'runtime.json'), JSON.stringify({ port, token: 'tok_b', pid: process.pid, at: new Date(0).toISOString() }));
});
after(() => { server?.close(); rmSync(tmp, { recursive: true, force: true }); });

test('tools.find: "companies list" and "other company" find companies.list first, not only the spaces', () => {
  const specs: ToolSpec[] = builtinTools().map((entry) => ({ name: entry.name, description: entry.description, inputSchema: entry.inputSchema }));
  assert.ok(specs.some((spec) => spec.name === 'companies.list'), 'registered with the built-in tools');
  for (const query of ['companies list', 'other company', 'firma', 'which companies are on this pc']) {
    assert.equal(rankTools(specs, query, 6)[0]?.name, 'companies.list', query);
  }
  assert.ok(rankTools(specs, 'space area', 6).some((spec) => spec.name.startsWith('spaces.')), 'spaces keep their words');
});

// CEO 21.12.2026 ("company-3 … soll nirgendswo mal verwendet werden"): no tool text names a company by its folder.
test('no tool description or argument offers a company folder id; tools.call takes the name companies.list gives', () => {
  const tools = builtinTools();
  for (const entry of tools) {
    const text = JSON.stringify({ description: entry.description, inputSchema: entry.inputSchema });
    assert.doesNotMatch(text, /company-\d|name or folder|its folder \(companies/i, entry.name);
  }
  const call = tools.find((entry) => entry.name === 'tools.call');
  assert.match(JSON.stringify(call?.inputSchema), /by its name as companies\.list gives it/);
});

test('secrets.export, secrets.delete and companies.list are offered in every mode and found by their words', () => {
  for (const name of ['secrets.export', 'secrets.delete', 'companies.list']) {
    assert.ok(registryA.allowed(tool(name, 'read'), a.org.require('ag_tom'), TASKS_ONLY), `${name} in a tasks-only mode`);
  }
  const specs: ToolSpec[] = ['secrets.list', 'secrets.save', 'secrets.import', 'secrets.export', 'secrets.delete'].map((name) => ({ name, description: 'The secrets catalog.', inputSchema: {} }));
  assert.equal(rankTools(specs, 'download passwords file', 3)[0].name, 'secrets.export');
  assert.equal(rankTools(specs, 'remove logins', 3)[0].name, 'secrets.delete');
});

test('tools.call takes company beside name and args; other extras still go inside args', () => {
  assert.deepEqual(callTarget({ name: 'notes.jot', args: { text: 'a' }, company: 'Side Shop' }), { name: 'notes.jot', args: { text: 'a' }, company: 'Side Shop' });
  assert.deepEqual(callTarget({ name: 'notes.jot', company: 'company-2', text: 'a' }), { name: 'notes.jot', args: { company: 'company-2', text: 'a' } });
  assert.ok('error' in callTarget({ name: 'notes.jot', args: { text: 'a' }, company: 'x', extra: 1 }));
  const schema = metaTools.find((entry) => entry.name === 'tools.call')!.inputSchema as { properties: Record<string, unknown> };
  assert.ok(schema.properties.company, 'tools.call declares company');
});

test('a call with company runs in that company over loopback: journaled here, the result names it, its secret values masked', BOUNDED, async () => {
  seen.length = 0;
  a.runItems.length = 0;
  const via = await registryA.call('tools.call', { name: 'notes.jot', args: { text: 'hello' }, company: 'side shop' }, base(), 'c1');
  assert.ok(!via.isError, textOf(via));
  assert.equal(textOf(via), 'In Side Shop:\njotted hello in Side Shop with [masked]');
  assert.deepEqual(seen, [{ where: 'Side Shop', args: { text: 'hello' }, agent: 'Tom (Teydra lab)', fromPc: undefined }], 'ran there, as the calling company\'s agent on this PC (no linked-PC limits), without the company argument');
  const call = a.runItems.find((item) => item.kind === 'tool_call');
  assert.equal((call?.data as { summary?: string }).summary, 'notes.jot in Side Shop', 'journaled here with the company');

  const direct = await registryA.call('notes.jot', { text: 'again', company: 'company-2' }, base(), 'c2');
  assert.equal(textOf(direct), 'In Side Shop:\njotted again in Side Shop with [masked]', 'by folder, in the call\'s own arguments');
  for (const here of ['this', 'Teydra lab', 'first']) {
    const local = await registryA.call('notes.jot', { text: 'local', company: here }, base(), `c3-${here}`);
    assert.match(textOf(local), /^jotted local in Teydra lab/, here);
  }
  assert.deepEqual(methods.filter((method) => method === 'companies.tool').length, 2, 'only the two calls for company-2 went there');
});

test('unknown, not running and refused companies are plain failures; nothing ran there', BOUNDED, async () => {
  seen.length = 0;
  const unknown = await registryA.call('notes.jot', { text: 'x', company: 'Ernst' }, base(), 'u1');
  assert.ok(unknown.isError);
  assert.equal(textOf(unknown), 'No company on this PC is called "Ernst". Companies here: Teydra lab (this one), Side Shop, Unnamed company.', 'by name, never the folder (CEO 21.12.2026)');
  const idle = await registryA.call('notes.jot', { text: 'x', company: 'company-3' }, base(), 'u2');
  assert.ok(idle.isError && !idle.effect);
  assert.match(textOf(idle), /^Unnamed company: That company does not run right now, so nothing ran there\./);
  const missing = await registryA.call('only.here', { company: 'Side Shop' }, base(), 'u3');
  assert.ok(missing.isError);
  assert.match(textOf(missing), /^Side Shop: This company has no tool "only\.here"\./);
  assert.deepEqual(seen, []);
});

// 12.1.21: a company that stood still ended itself – for a call it is needed again
test('a call starts a company that rests, in the background and once for two calls; one a person closed stays closed', BOUNDED, async () => {
  seen.length = 0;
  const runtime = path.join(second, 'runtime.json');
  const state = (value: object) => writeFileSync(path.join(second, 'run-state.json'), JSON.stringify(value));
  const up = readFileSync(runtime, 'utf8');
  const opened: unknown[] = [];
  const { host } = servicesA;
  const jotIn = (id: string) => registryA.call('tools.call', { name: 'notes.jot', args: { text: id }, company: 'Side Shop' }, base(), id);
  servicesA.host = { ...host, openCompany: async (input: unknown) => {
    opened.push(input);
    // The host returns before the child writes either file.
    return { ok: true, id: 'company-2' };
  } } as unknown as RuntimeServices['host'];
  try {
    rmSync(runtime);
    for (const closed of [{ state: 'quit', at: 1, by: 'person' }, { state: 'quit', at: 1, by: 'update' }, { state: 'running', at: 1, pid: 1 }]) {
      state(closed);
      assert.equal(companyRests(second), false, JSON.stringify(closed));
      assert.match(textOf(await jotIn('r1')), /^Side Shop: That company does not run right now, so nothing ran there\./);
    }
    assert.deepEqual([opened, seen], [[], []], 'nothing was started');
    state({ state: 'quit', at: 1, by: 'rest' });
    assert.equal(companyRests(second), true);
    const stopped = new AbortController();
    stopped.abort();
    await assert.rejects(callResting(servicesA.host, { id: 'company-2', dir: second }, 'companies.list', undefined, { signal: stopped.signal }), /does not run/);
    assert.deepEqual(opened, [], 'a stopped turn starts nothing');
    const company = { id: 'company-2', dir: second };
    const failed = { openCompany: async () => { throw new Error('spawn failed'); } };
    await assert.rejects(callResting(failed, company, 'companies.list', undefined), /spawn failed/);

    const caller = new AbortController();
    const waiting = callResting(servicesA.host, company, 'companies.list', undefined, { signal: caller.signal });
    const other = callResting(servicesA.host, company, 'companies.list', undefined);
    const answers = [jotIn('r2'), jotIn('r3')];
    await new Promise((resolve) => setImmediate(resolve));
    caller.abort();
    await assert.rejects(waiting, /Stopped before/);
    assert.equal(companyRests(second), true, 'both calls arrived before the child wrote running');
    state({ state: 'running', at: 2, pid: process.pid });
    writeFileSync(runtime, up);
    await other;
    for (const [at, answer] of (await Promise.all(answers)).entries()) assert.equal(textOf(answer), `In Side Shop:\njotted r${at + 2} in Side Shop with [masked]`);
    assert.deepEqual(opened, [{ id: 'company-2', background: true }], 'once, without a window');
    assert.deepEqual(seen.map(({ args }) => args.text).sort(), ['r2', 'r3'], 'each ran once');

    rmSync(runtime);
    state({ state: 'quit', at: 3, by: 'person' });
    assert.match(textOf(await jotIn('r4')), /^Side Shop: That company does not run right now, so nothing ran there\./);
    assert.equal(opened.length, 1, 'a successful start is not permission to wait across a later quit');

    state({ state: 'quit', at: 4, by: 'rest' });
    const interrupted = callResting(servicesA.host, company, 'companies.list', undefined);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(opened.length, 2, 'a new rest needs a new start');
    state({ state: 'quit', at: 5, by: 'person' });
    await assert.rejects(interrupted, /nothing ran there/);
  } finally {
    servicesA.host = host;
    writeFileSync(runtime, up);
    rmSync(path.join(second, 'run-state.json'), { force: true });
  }
});

test('a company that rests is called only once its new run is up, also when another program has its old pid by now', BOUNDED, async () => {
  const runtime = path.join(second, 'runtime.json');
  const state = path.join(second, 'run-state.json');
  const up = readFileSync(runtime, 'utf8');
  writeFileSync(runtime, JSON.stringify({ ...JSON.parse(up), port: 1 })); // left by the run that ended: its pid lives, nobody listens there
  writeFileSync(state, JSON.stringify({ state: 'quit', at: 1, by: 'rest' }));
  let opened = 0;
  let listens: ReturnType<typeof setTimeout> | undefined;
  const host = { openCompany: async () => { opened++; listens = setTimeout(() => writeFileSync(runtime, up), 2_500); } };
  try {
    assert.ok(await callResting(host, { id: 'company-2', dir: second }, 'companies.list', undefined), 'the first call gets its answer');
    assert.equal(opened, 1);
  } finally {
    clearTimeout(listens);
    writeFileSync(runtime, up);
    rmSync(state, { force: true });
  }
});

test('companies.list names each company, this one, the role, whether it runs and its linked PCs; an employee company takes no calls', BOUNDED, async () => {
  const listed = JSON.parse(textOf(await registryA.call('companies.list', {}, base(), 'l1'))) as { companies: Array<Record<string, unknown>>; note: string };
  assert.deepEqual(listed.companies, [
    { name: 'Teydra lab', current: true, running: true, role: 'owner' },
    { name: 'Side Shop', running: true, role: 'owner', linkedPcs: [{ name: 'office-pc', online: true }] },
    { name: 'Unnamed company', running: false },
  ]);
  assert.match(listed.note, /tools\.call with company/);
  assert.doesNotMatch(JSON.stringify(listed), /company-\d|folder/i, 'CEO 21.12.2026: no folder ids');

  // Side Shop joins another firm's PC as an employee: its data is that firm's.
  new DevicesRepo(b.db).upsert({ id: 'dev_firm', name: 'firm-pc', kind: 'pc', role: 'home', fingerprint: 'fp_firm', addresses: [], caps: {}, status: 'online', self: false, joinedAs: 'employee' });
  seen.length = 0;
  const refused = await registryA.call('notes.jot', { text: 'x', company: 'Side Shop' }, base(), 'e1');
  assert.ok(refused.isError && !refused.effect);
  assert.match(textOf(refused), /^Side Shop: The person works in this company as an employee of another firm/);
  assert.deepEqual(seen, [], 'nothing ran there');
  mail.length = 0;
  for (const [id, name, args] of [['e2', 'app.shop.search', { query: 'x' }], ['e3', 'tools.find', { query: 'mail' }], ['e4', 'app.shop.nothing', {}]] as const) {
    const closed = await registryA.call('tools.call', { name, args, company: 'Side Shop' }, base(), id);
    assert.ok(closed.isError && !closed.effect, name);
    assert.match(textOf(closed), /^Side Shop: The person works in this company as an employee of another firm/, `${name}: neither its tools nor their names`);
    assert.doesNotMatch(textOf(closed), /app\.shop\.search|app\.crm/);
  }
  assert.deepEqual(mail, []);
  const again = JSON.parse(textOf(await registryA.call('companies.list', {}, base(), 'l2'))) as { companies: Array<Record<string, unknown>> };
  assert.equal(again.companies[1].role, 'employee');
  await assert.rejects(runCompanyTool(servicesB, { name: 'notes.jot', args: { text: 'x' }, agentId: 'ag_x', runId: 'run_x' }, new AbortController().signal), /employee of another firm/);
  b.db.run('DELETE FROM devices WHERE id = ?', ['dev_firm']);
});

test('companies.tool: loopback only (secure, and the handler refuses every non-owner scope); it runs no tools.call and takes no other PC', BOUNDED, async () => {
  assert.deepEqual(createHandlerTable().get('companies.tool')?.rule, { secure: true });
  registryB.register(metaTools.find((entry) => entry.name === 'tools.call')!);
  await assert.rejects(runCompanyTool(servicesB, { name: 'tools.call', args: { name: 'notes.jot', args: { text: 'x' } }, agentId: 'ag_x', runId: 'run_x' }, new AbortController().signal), /Name the tool to run in this company/);
  await assert.rejects(runCompanyTool(servicesB, { name: 'notes.jot', args: { text: 'x', device: 'office-pc' }, agentId: 'ag_x', runId: 'run_x' }, new AbortController().signal), /runs on this PC/);
  await assert.rejects(runCompanyTool(servicesB, { name: 'notes.jot', args: {}, agentId: 'ag_x', runId: 'run_x' }, new AbortController().signal), /Invalid arguments for notes\.jot/);
});

test('tools.call\'s company places the call; a tool\'s own company argument stays its own', BOUNDED, async () => {
  seen.length = 0;
  const there = await registryA.call('tools.call', { name: 'crm.add', args: { company: 'ACME' }, company: 'Side Shop' }, base(), 'o1');
  assert.equal(textOf(there), 'In Side Shop:\nadded');
  const here = await registryA.call('crm.add', { company: 'Side Shop' }, base(), 'o2');
  assert.equal(textOf(here), 'added', 'its own argument: data, run here');
  assert.deepEqual(seen.map(({ where, args }) => ({ where, args })), [{ where: 'Side Shop', args: { company: 'ACME' } }, { where: 'Teydra lab', args: { company: 'Side Shop' } }]);
});

test('a call into another company that breaks off has an unknown effect, even where this company could not judge it', BOUNDED, async () => {
  a.runItems.length = 0;
  const dropped = await registryA.call('tools.call', { name: 'notes.drop', args: {}, company: 'Side Shop' }, base(), 'b1');
  assert.ok(dropped.isError);
  assert.equal(dropped.effect?.status, 'unknown', 'never retried blindly');
  const call = a.runItems.find((item) => item.kind === 'tool_call');
  assert.equal(call?.effectStatus, 'pending', 'journaled as an external effect');
  assert.equal((call?.data as { summary?: string }).summary, 'notes.drop in Side Shop');
});

// Live 21.12.2026: tools.call {name: "app.hello.search", company: …} was "Unknown tool" by this company's list, though the
// mailbox stood connected in the other one.
test('a connected app only the other company has runs there, its secret values masked; its arguments are checked there', BOUNDED, async () => {
  mail.length = 0;
  const found = await registryA.call('tools.call', { name: 'app.shop.search', args: { query: 'invoice' }, company: 'Side Shop' }, base(), 'm1');
  assert.equal(textOf(found), 'In Side Shop:\n2 mails, one with [masked]');
  const beside = await registryA.call('tools.call', { name: 'app.shop.search', company: 'Side Shop' }, base(), 'm2');
  assert.equal(textOf(beside), 'In Side Shop:\n2 mails, one with [masked]', 'as the live call had it, without args');
  assert.deepEqual(mail, [{ name: 'app.shop.search', args: { query: 'invoice' } }, { name: 'app.shop.search', args: {} }]);
  const wrong = await registryA.call('tools.call', { name: 'app.shop.search', args: { words: 'invoice' }, company: 'Side Shop' }, base(), 'm3');
  assert.match(textOf(wrong), /^Side Shop: Invalid arguments for app\.shop\.search:/);

  const same = await registryA.call('tools.call', { name: 'app.crm.find', args: { name: 'ACME' }, company: 'Side Shop' }, base(), 'm4');
  assert.equal(textOf(same), 'In Side Shop:\nfound there', 'the same name here is another connector: this one\'s schema does not judge that one\'s arguments');
});

test('a name the other company lacks gets that company\'s closest ones; without a company, or with one nobody knows, this one answers', BOUNDED, async () => {
  const missing = await registryA.call('tools.call', { name: 'app.shop.serch', args: { query: 'x' }, company: 'Side Shop' }, base(), 'w1');
  assert.ok(missing.isError && !missing.effect);
  assert.match(textOf(missing), /^Side Shop: This company has no tool "app\.shop\.serch"\. Closest: app\.shop\.search, app\.shop\.send, app\.crm\.find\. tools\.find, run through tools\.call with the same company, finds what it has\.$/);
  const here = await registryA.call('tools.call', { name: 'app.shop.search', args: { query: 'x' } }, base(), 'w2');
  assert.match(textOf(here), /^Unknown tool "app\.shop\.search"\./);
  assert.doesNotMatch(textOf(here), /app\.shop\.send/, 'the other company\'s names are not this one\'s to tell');
  const nowhere = await registryA.call('tools.call', { name: 'app.shop.search', args: { query: 'x' }, company: 'Ernst' }, base(), 'w3');
  assert.match(textOf(nowhere), /^No company on this PC is called "Ernst"\./);
  const own = await registryA.call('tools.call', { name: 'crm.ad', args: { company: 'ACME' } }, base(), 'w4');
  assert.match(textOf(own), /^Unknown tool "crm\.ad"\. Closest: .*crm\.add.*No company on this PC is called "ACME"\./, 'its company may have been the tool\'s own argument: both reasons');
});

test('a mail sent through the other company\'s mailbox is an outside effect in both journals, and a resend sends no second one', BOUNDED, async () => {
  mail.length = 0;
  await journaledIn('run_mail', async (read) => {
    const send = () => registryA.call('tools.call', { name: 'app.shop.send', args: { to: 'mia@example.com', body: 'Hello' }, company: 'Side Shop' }, { ...base(), runId: 'run_mail' }, 's1');
    const [sent, resent] = await Promise.all([send(), send()]);
    assert.equal(textOf(sent), 'In Side Shop:\nsent');
    assert.equal(textOf(resent), 'In Side Shop:\nsent', 'a resend while it runs gets its result');
    assert.equal(textOf(await send()), 'In Side Shop:\nsent', 'and one after it ended the answer the first had, not a false reason');
    assert.equal(mail.length, 1, 'one mail');
    const [here, ...more] = read.here();
    assert.deepEqual([here.name, here.effect, here.summary, more.length], ['app.shop.send', 'confirmed', 'app.shop.send in Side Shop', 0]);
    assert.match(here.args ?? '', /mia@example\.com/, 'to whom it went stands here as well');
    const [there] = read.there();
    assert.deepEqual([there.name, there.effect, there.summary], ['app.shop.send', 'confirmed', 'Mail to mia@example.com']);
  });
});

test('a resend after the call ended answers as the first call did, whichever company has the name', BOUNDED, async () => {
  mail.length = seen.length = 0;
  await journaledIn('run_again', async () => {
    const run = (name: string, args: Record<string, unknown>, id: string) => registryA.call('tools.call', { name, args, company: 'Side Shop' }, { ...base(), runId: 'run_again' }, id);
    for (const [name, args, answer] of [
      ['app.shop.search', { query: 'invoice' }, 'In Side Shop:\n2 mails, one with [masked]'], // only that company has it
      ['app.crm.find', { name: 'ACME' }, 'In Side Shop:\nfound there'], // both do, as two connectors
      ['notes.jot', { text: 'hi' }, 'In Side Shop:\njotted hi in Side Shop with [masked]'], // both do, as one built-in tool
    ] as const) {
      assert.equal(textOf(await run(name, args, name)), answer);
      const again = await run(name, args, name);
      assert.deepEqual([textOf(again), again.isError ?? false], [answer, false], name);
    }
    assert.match(textOf(await run('app.shop.search', {}, 'app.crm.find')), /withheld/, 'another tool under a used call id gets nobody else\'s result');
  });
  assert.deepEqual([mail.length, seen.length], [2, 1], 'each ran once');
});

test('out of a company where the person is an employee no call goes into their other companies, and no MCP server is copied from one', BOUNDED, async () => {
  registryA.register(builtinTools().find((entry) => entry.name === 'apps.copy_from')!);
  mkdirSync(path.join(second, 'connectors'), { recursive: true });
  writeFileSync(path.join(second, 'connectors', 'mcp.json'), JSON.stringify({ mcpServers: { books: { url: 'https://books.example.com/mcp', headers: { 'X-Key': 'b-own-key' } } } }));
  const added: unknown[] = [];
  servicesA.apps = { list: () => [], validateAdd: () => undefined, mutate: (change: unknown) => { added.push(change); } } as unknown as RuntimeServices['apps'];
  new DevicesRepo(a.db).upsert({ id: 'dev_firm', name: 'firm-pc', kind: 'pc', role: 'home', fingerprint: 'fp_firm', addresses: [], caps: {}, status: 'online', self: false, joinedAs: 'employee' });
  mail.length = seen.length = methods.length = 0;
  const said = /^The person works in this company as an employee of another firm, .*nothing from here reaches the person's other companies/;
  try {
    for (const [id, name, args, company] of [
      ['s1', 'app.shop.search', { query: 'offer' }, 'Side Shop'], ['s2', 'app.crm.find', { name: 'ACME' }, 'Side Shop'], ['s3', 'notes.jot', { text: 'x' }, 'Side Shop'],
      ['s4', 'tools.find', { query: 'mail' }, 'Side Shop'], ['s5', 'app.shop.serch', {}, 'Side Shop'], ['s6', 'notes.jot', { text: 'x' }, 'Ernst'],
    ] as const) {
      const closed = await registryA.call('tools.call', { name, args, company }, base(), id);
      assert.ok(closed.isError && !closed.effect, name);
      assert.match(textOf(closed), said, name);
      assert.doesNotMatch(textOf(closed), /app\.shop\.(search|send)|app\.crm|Side Shop/, `${name}: neither its tools nor the companies are named`);
    }
    assert.match(textOf(await registryA.call('notes.jot', { text: 'x', company: 'company-2' }, base(), 's7')), said, 'nor with the company among the arguments');
    assert.match(textOf(await registryA.call('apps.copy_from', { company: 'Side Shop' }, base(), 's8')), said);
    assert.deepEqual([methods, mail, seen, added], [[], [], [], []], 'nothing went there, nothing came in');

    for (const here of ['this', 'Teydra lab']) assert.match(textOf(await registryA.call('notes.jot', { text: 'local', company: here }, base(), `s9-${here}`)), /^jotted local in Teydra lab/, here);
    const listed = JSON.parse(textOf(await registryA.call('companies.list', {}, base(), 's10'))) as { companies: Array<{ role?: string }>; note: string };
    assert.equal(listed.companies[0].role, 'employee');
    assert.match(listed.note, /Where the role is "employee" the person works for another firm: calls from other companies are not taken there, and none go out from there/);
  } finally { a.db.run('DELETE FROM devices WHERE id = ?', ['dev_firm']); }
  assert.match(textOf(await registryA.call('apps.copy_from', { company: 'Side Shop' }, base(), 's11')), /"added":\s*\[\s*"books"/, 'a company of the person\'s own copies as before');
  registryA.unregister('apps.copy_from');
  delete (servicesA as Partial<RuntimeServices>).apps;
});

test('a "once" for a step in the other company lets that step pass there only, not the same one at home', BOUNDED, async () => {
  for (const [registry, answer] of [[registryA, 'mailed here'], [registryB, 'mailed there']] as const) registry.register(tool('app.crm.mail', 'write_system', { needs: appNeeds(false), run: note('app.crm.mail', answer) }));
  const before = servicesA.settings.get().security;
  servicesA.settings.update({ security: securityDefaults('secure') } as never);
  const security = new Security({ services: () => servicesA, waitMs: 30 });
  servicesA.security = security;
  mail.length = 0;
  try {
    const args = { to: 'mia@example.com' };
    const there = (id: string) => registryA.call('tools.call', { name: 'app.crm.mail', args, company: 'Side Shop' }, base(), id);
    assert.ok((await there('p1')).isError, 'held for the person');
    security.answer(security.requests()[0].id, 'once');
    assert.ok((await registryA.call('app.crm.mail', args, base(), 'p2')).isError, 'the same name and arguments at home are another step');
    assert.deepEqual(mail, []);
    assert.match(textOf(await there('p3')), /In Side Shop:\nmailed there$/, 'the step it was asked for goes through');
    assert.ok((await there('p4')).isError, 'and only once');
    assert.equal(mail.length, 1);
  } finally {
    delete (servicesA as Partial<RuntimeServices>).security;
    servicesA.settings.update({ security: before } as never);
    for (const registry of [registryA, registryB]) registry.unregister('app.crm.mail');
  }
});

test('a tool only the other company knows is never harmless here: this company\'s gate takes it for a message, and its arguments stay out of the journal', BOUNDED, async () => {
  mail.length = 0;
  const asked: string[] = [];
  servicesA.security = { check: () => 'open', gate: async (request: { capability: string; summary: string }) => { asked.push(`${request.capability}: ${request.summary}`); return { ok: false, text: 'Messages are off here.' }; } } as unknown as RuntimeServices['security'];
  try {
    const refused = await registryA.call('tools.call', { name: 'app.shop.search', args: { query: 'x' }, company: 'Side Shop' }, base(), 'g1');
    assert.equal(textOf(refused), 'Messages are off here.');
    assert.deepEqual([asked, mail], [['message: app.shop.search in Side Shop'], []], 'even one that only reads over there');
  } finally { delete (servicesA as Partial<RuntimeServices>).security; }

  await journaledIn('run_typo', async (read) => {
    const typo = await registryA.call('tools.call', { name: 'secrets.sav', args: { name: 'shop', value: 'hunter2' }, company: 'Side Shop' }, { ...base(), runId: 'run_typo' }, 'g2');
    assert.match(textOf(typo), /^Side Shop: This company has no tool "secrets\.sav"\./);
    assert.deepEqual([read.here()[0].name, read.here()[0].effect], ['secrets.sav', 'failed']);
    assert.match(read.here()[0].args ?? '', /\[hidden\]/);
    assert.doesNotMatch(JSON.stringify([read.here(), read.there()]), /hunter2/, 'a password under a mistyped name is written down nowhere');
  });
});

test('tools.find with company lists what that company has and says to run a hit there', BOUNDED, async () => {
  registryB.register(metaTools.find((entry) => entry.name === 'tools.find')!);
  servicesB.modes = { get: () => GENERAL } as unknown as RuntimeServices['modes'];
  const jobs = await registryA.call('tools.call', { name: 'tools.find', args: { query: 'search mails' }, company: 'Side Shop' }, base(), 'f1');
  assert.ok(!jobs.isError, textOf(jobs));
  assert.match(textOf(jobs), /^In Side Shop:\nTools for "search mails", best first – tools\.call \{"name": …, "args": \{…\}, "company": …\} runs one:\n- app\.shop\.search:/);
  const exact = await registryA.call('tools.call', { name: 'tools.find', args: { query: 'app.shop.send' }, company: 'Side Shop' }, base(), 'f2');
  assert.match(textOf(exact), /"required":\["to","body"\][\s\S]*I run it with tools\.call \{"name": "app\.shop\.send", "args": \{…\}, "company": …\}\.$/);
  const direct = await registryA.call('tools.call', { name: 'tools.find', args: { query: 'notes.jot' }, company: 'Side Shop' }, base(), 'f3');
  assert.doesNotMatch(textOf(direct), /in my list/, 'nothing there is in this agent\'s own list');
  const here = await registryA.call('tools.find', { query: 'app.crm.find' }, base(), 'f4');
  assert.match(textOf(here), /I run it with tools\.call \{"name": "app\.crm\.find", "args": \{…\}\}\.$/, 'my own tools are found as before');
  const listed = JSON.parse(textOf(await registryA.call('companies.list', {}, base(), 'f5'))) as { note: string };
  assert.match(listed.note, /tools\.find run that way finds the tools it has/);
});

test('callCompany takes its abort listener off the caller\'s signal once the call settles', BOUNDED, async () => {
  const controller = new AbortController();
  for (let i = 0; i < 12; i += 1) await callCompany(second, 'companies.list', undefined, { signal: controller.signal });
  await assert.rejects(callCompany(second, 'no.such.method', undefined, { signal: controller.signal }));
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});
