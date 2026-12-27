// A key the app itself holds for one agent (secrets/app-key.ts, owner 24.12.2026: an agent has its GOTCHA key at once, "der
// liegt dann bei uns, also auch separat von einem normalen Key"): its handle is refused wherever a handle becomes a value,
// also for the agent it belongs to; only ownKey reads it, by the agent and never by an id; no agent finds, changes, exports
// or deletes it; the person sees it, renames it and may delete it; it travels to the person's other PCs.

import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { appToolDefs } from '../../../src/runtime/apps/tools.ts';
import { appToolName } from '../../../src/runtime/apps/tools-schema.ts';
import type { AppToolHost, Connector, McpToolDef } from '../../../src/runtime/apps/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { register as registerSecurity } from '../../../src/runtime/rpc/handlers/security.ts';
import { exportSecrets } from '../../../src/runtime/secrets/export.ts';
import { parseExport } from '../../../src/runtime/secrets/import-parse.ts';
import { secretFinds } from '../../../src/runtime/secrets/metadata.ts';
import { handleFor } from '../../../src/runtime/secrets/redact.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { secretTools } from '../../../src/runtime/tools/builtin/secrets.ts';
import { webTools, type FetchFn } from '../../../src/runtime/tools/builtin/web.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { ManualClock } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};
const MIRA = 'ga-made-up-value-of-mira';
const BEN = 'ga-made-up-value-of-ben';

async function setup(t: TestContext) {
  const temp = tempDir('wf-app-key-');
  t.after(temp.cleanup);
  const db = new Db(':memory:');
  migrate(db);
  const vault = new SecretVault({ db, host, clock: new ManualClock() });
  /** An entry as the store holds it, whatever the vault's own rules for writing one are. */
  const held = async (id: string, value: string | null, kind = 'app-key') => {
    db.run("INSERT INTO secrets (id, label, kind, cipher, agents, domains, created_at, description, tags) VALUES (?, ?, ?, ?, '[\"*\"]', '[]', 1, '', '[]')",
      [id, `GOTCHA key ${id}`, kind, value === null ? null : await host.encrypt(value)]);
  };
  await held('gotcha-ag_mira', MIRA);
  await held('gotcha-ag_ben', BEN);
  await vault.init();
  const out: string[] = []; // everything that left: commands, headers, connector calls
  const shell: ShellSpawn = (command, options) => {
    out.push(JSON.stringify([command, options.env]));
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null, kill: () => true });
    setImmediate(() => child.emit('close', 0));
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const fetch: FetchFn = async (url, init) => { out.push(JSON.stringify([url, init.headers])); return new Response('ok'); };
  const services = {
    db, secrets: vault, paths: { data: path.join(temp.dir, 'data'), workspace: path.join(temp.dir, 'work') },
    devices: { self: () => ({ id: 'dev_self', name: 'Desk' }), list: () => [] },
  } as unknown as RuntimeServices;
  const ctx: ToolContext = {
    agent: { id: 'ag_mira', name: 'Mira' } as ToolContext['agent'], runId: 'run_1', mode: 'coding', services, signal: new AbortController().signal, status() {},
  };
  return { db, vault, held, services, ctx, out, shell, fetch };
}

test('no handle of such a key becomes a value: not the own one, not another agent\'s', async (t) => {
  const { ctx, out, shell, fetch, vault } = await setup(t);
  const exec = fileTools({ shell }).find((tool) => tool.name === 'shell.exec')!;
  const web = webTools({ fetch })[0]!;
  const tools: McpToolDef[] = [{ name: 'create-page', description: 'Create a page.', inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }];
  const connector: Connector = { id: 'notion', name: 'Notion', transport: 'http', url: 'https://mcp.notion.com/mcp', enabled: true, fingerprint: 'f' };
  const app: AppToolHost = { state: () => ({ connector, status: 'ok' }), call: (_id, tool, args) => { out.push(JSON.stringify([tool, args])); return Promise.resolve({ content: [] }); } };
  const page = appToolDefs(connector, tools, app).find((tool) => tool.name === appToolName('notion', 'create-page'))!;

  for (const id of ['gotcha-ag_mira', 'gotcha-ag_ben']) {
    const handle = handleFor(id);
    const refused = { code: 'forbidden', message: /held by the app/ };
    await assert.rejects(async () => exec.run({ command: 'echo $env:KEY', env: { KEY: handle } }, ctx), refused, `${id} in a command`);
    await assert.rejects(async () => web.run({ url: 'https://example.com/', headers: { authorization: `Bearer ${handle}` } }, ctx), refused, `${id} in a header`);
    await assert.rejects(async () => web.run({ url: 'https://gotcha.openautark.com/desk', headers: { authorization: `Bearer ${handle}` } }, ctx), refused, `${id} in a header to GOTCHA itself`);
    assert.equal((await page.run({ title: handle }, ctx)).isError, true, `${id} in a connector`);
    for (const who of ['ag_mira', 'ag_ben', HUMAN_ID, SYSTEM_ID]) await assert.rejects(vault.use(id, who), refused, `${id} used by ${who}`);
  }
  assert.deepEqual(out, [], 'nothing left');
});

const draft = (value: string) => () => ({ label: 'GOTCHA key', description: 'Made by the app.', value });
const row = (db: Db, id: string) => db.get<{ label: string; cipher: Uint8Array | null; description: string }>('SELECT label, cipher, description FROM secrets WHERE id = ?', [id]);

test('ownKey: each agent its own key, made once, stored before it is handed out, hidden in every text', async (t) => {
  const { db, vault } = await setup(t);
  let made = 0;
  const fresh = () => draft(`ga-made-up-${++made}`)();
  const [one, two] = await Promise.all([vault.ownKey('gotcha', '2.1.7', fresh), vault.ownKey('gotcha', '2.1.7', fresh)]);
  assert.deepEqual([one, two, made], [{ id: 'gotcha-2-1-7', value: 'ga-made-up-1' }, one, 1], 'two calls at the same moment make one key');
  assert.equal(await host.decrypt(row(db, one.id)!.cipher!), one.value, 'it is in the store');
  assert.equal(vault.redact(`the key ${one.value}`), `the key ${handleFor(one.id)}`);
  assert.equal((await vault.ownKey('gotcha', '2.1.7', fresh)).value, one.value, 'the same one later');
  assert.deepEqual([(await vault.ownKey('gotcha', 'ag_mira', fresh)).value, (await vault.ownKey('gotcha', 'ag_ben', fresh)).value, made], [MIRA, BEN, 1]);
});

test('ownKey: no key is handed out that could not be stored or whose id another secret has; an entry without its value gets a new one', async (t) => {
  const { db, vault, held } = await setup(t);
  await held('gotcha-ag_lio', 'someone else', 'token');
  await assert.rejects(vault.ownKey('gotcha', 'ag_lio', draft('ga-new')), { code: 'conflict' });
  assert.equal(await vault.use('gotcha-ag_lio', 'ag_lio'), 'someone else', 'that secret stays as it is');

  await held('gotcha-ag_kim', null);
  assert.equal((await vault.ownKey('gotcha', 'ag_kim', draft('ga-new-kim'))).value, 'ga-new-kim');
  assert.equal(row(db, 'gotcha-ag_kim')!.label, 'GOTCHA key gotcha-ag_kim', 'the name it had stays');

  const broken = new SecretVault({ db, host: { ...host, encrypt: async () => { throw new Error('no keychain'); } }, clock: new ManualClock() });
  await assert.rejects(broken.ownKey('gotcha', 'ag_zoe', draft('ga-new-zoe')));
  assert.equal(row(db, 'gotcha-ag_zoe'), undefined);
});

test('nobody writes a value into such an entry or makes one by hand; its name and purpose change', async (t) => {
  const { vault, db } = await setup(t);
  const refused = { code: 'bad_request', message: /makes and holds this kind of key itself/ };
  await assert.rejects(vault.save({ id: 'gotcha-ag_ben', label: 'Ben', kind: 'app-key', value: 'mine now' }), refused, 'another value');
  await assert.rejects(vault.save({ id: 'gotcha-ag_ben', label: 'Ben', kind: 'token' }), refused, 'an ordinary kind, whose handle works');
  await assert.rejects(vault.save({ id: 'gotcha-ag_new', label: 'New', kind: 'app-key', value: 'mine' }), refused, 'one made by hand');
  await vault.save({ id: 'gotcha-ag_ben', label: 'Ben on GOTCHA', kind: 'app-key', description: 'His voice' });
  assert.deepEqual([row(db, 'gotcha-ag_ben')!.label, row(db, 'gotcha-ag_ben')!.description], ['Ben on GOTCHA', 'His voice']);
  assert.equal((await vault.ownKey('gotcha', 'ag_ben', draft('unused'))).value, BEN);
});

test('no agent finds, exports or deletes one, by its id or with all the others; an import takes none', async (t) => {
  const { vault, services, ctx, db } = await setup(t);
  Object.assign(services, { host, clock: new ManualClock() });
  await vault.save({ id: 'sec_shop', label: 'GOTCHA shop token', kind: 'token', value: 'shop-token-value' });
  const run = async (name: string, args: Record<string, unknown>) => JSON.stringify(await secretTools.find((tool) => tool.name === name)!.run(args, ctx));

  const listed = await run('secrets.list', { query: 'gotcha' });
  assert.match(listed, /sec_shop/);
  assert.doesNotMatch(listed, /gotcha-ag_/);
  assert.deepEqual(secretFinds(services, 'the gotcha key gotcha-ag_mira').map((hit) => hit.entry.id), ['sec_shop']);

  for (const [name, ids] of [['named', ['gotcha-ag_mira', 'gotcha-ag_ben', 'sec_shop']], ['all', undefined]] as const) {
    const result = await exportSecrets(services, { file: path.join(path.dirname(services.paths.data), `${name}.csv`), ...(ids ? { ids } : {}) });
    assert.deepEqual([result.count, result.skipped], [1, ids ? 2 : 0], name);
    const text = readFileSync(result.file, 'utf8');
    assert.ok(text.includes('shop-token-value') && !text.includes(MIRA) && !text.includes(BEN), name);
  }

  assert.match(await run('secrets.delete', { ids: ['gotcha-ag_mira'] }), /notFound/);
  await run('secrets.delete', { all: true });
  assert.deepEqual(db.all<{ id: string }>('SELECT id FROM secrets ORDER BY id').map((entry) => entry.id), ['gotcha-ag_ben', 'gotcha-ag_mira']);
  assert.deepEqual(parseExport('name,url,username,password,kind\nBen,,,ga-another-value,app-key\n').items, []);
});

test('the person sees such an entry as the app\'s own, without its value, and deletes it; an agent\'s call for that is refused', async (t) => {
  const { vault, services, db } = await setup(t);
  type Call = (params: unknown, ctx: unknown) => unknown;
  const handlers = new Map<string, Call>();
  registerSecurity({ add: (name: string, _rule: unknown, handler: Call) => handlers.set(name, handler) } as never);
  const call = (name: string, params: unknown, scope: object) => handlers.get(name)!(params, { services, scope });
  const person = { kind: 'owner', person: true };

  const list = await call('secrets.list', {}, person) as Array<{ id: string; usedByApp?: boolean }>;
  assert.deepEqual(list.map((info) => [info.id, info.usedByApp]).sort(), [['gotcha-ag_ben', true], ['gotcha-ag_mira', true]]);
  assert.ok(!JSON.stringify(list).includes('made-up'));
  for (const scope of [{ kind: 'owner', agentId: 'ag_mira' }, { ...person, agentId: 'ag_ben' }, { kind: 'owner' }]) {
    assert.throws(() => call('secrets.delete', { id: 'gotcha-ag_ben' }, scope), { code: 'forbidden' }, JSON.stringify(scope));
  }
  assert.ok(row(db, 'gotcha-ag_ben'));
  assert.deepEqual(await call('secrets.delete', { id: 'gotcha-ag_ben' }, person), { ok: true });
  assert.equal((await vault.ownKey('gotcha', 'ag_ben', draft('ga-new-ben'))).value, 'ga-new-ben', 'the next need makes a new one');
});
