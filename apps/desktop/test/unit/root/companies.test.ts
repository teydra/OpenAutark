// B-072 several companies on one PC, the runtime's side: companies.list reads the data folders (the first one and every
// "<first> Companies/<id>") and names each from its settings.json profile (JSONC; company, else "Unnamed company" – never
// the person's name or the folder), the current one is ticked, folders that are no company id are skipped; without AppInfo.companies (a test
// profile, headless) the list is empty. Another company's workspace is its own <data>/workspace. The RPC methods are
// owner scope; companies.open checks the id and hands over to the host (unavailable without one).
// 18.12.2026 remote.find ("+" › Connect to an existing company): the code of this company, or of one running beside it, is told.
// 21.12.2026: a folder holding only logs\ is no company, however new (host/company-folder.ts: only the creation mark of "+"
// makes one in creation), unless it is the one asking.
// Owns: these assertions only. Never: starts a company or reads the real data folders.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { CREATING_FILE } from '../../../src/host/company-folder.ts';
import { companyWorkspace, listCompanies, loginsFolder, withOtherFacts, withPictures } from '../../../src/runtime/root/companies.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { codeLink } from '../../../src/shared/company/index.ts';
import { companyLabel, isCompanyId, REMOVED_FILE, RUNTIME_FILE, type CompanyEntry } from '../../../src/shared/model/companies.ts';
import { validRemoteId } from '../../../src/shared/model/remote.ts';
import type { WorkforceError } from '../../../src/shared/errors.ts';
import { KEYS } from '../company/same-number.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-root-companies-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const first = path.join(tmp, 'Autark');
const dir = path.join(tmp, 'Autark Companies');
const settingsIn = (folder: string, text: string) => { mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, 'settings.json'), text); };

settingsIn(first, '// Autark settings\n{\n  "profile": {\n    // Your company\'s name\n    "company": "Teydra Lab",\n    "name": "Ann",\n  },\n}\n');
settingsIn(path.join(dir, 'company-10'), '{ "profile": { "company": "", "name": "Ann B." } }');
settingsIn(path.join(dir, 'company-2'), '{ "profile": { "company": "  Side Shop  " } }');
mkdirSync(path.join(dir, 'company-3'), { recursive: true }); // new from "+": its creation mark, no settings yet
writeFileSync(path.join(dir, 'company-3', CREATING_FILE), '{"at":1}\n');
settingsIn(path.join(dir, 'broken'), 'not json');
mkdirSync(path.join(dir, 'Not An Id'), { recursive: true });
mkdirSync(path.join(dir, 'logins', 'claude'), { recursive: true }); // 16.11.2026: this PC's plan logins beside the companies, no company
mkdirSync(path.join(dir, 'person-memory', 'references'), { recursive: true }); // 21.12.2026: the PC's person notes, no company – even with a db a runtime once left
writeFileSync(path.join(dir, 'person-memory', 'workforce.db'), 'db');
writeFileSync(path.join(dir, 'notes.txt'), 'a file, no company');

/** An entry without its birth time (21.12.2026: `created`, a number where the folder has one). */
const plain = ({ created, ...entry }: CompanyEntry): CompanyEntry => { assert.ok(created === undefined || (Number.isFinite(created) && created > 0), String(created)); return entry; };

test('the list: the first company first, the others by id, each named from its profile, the current one ticked', () => {
  const companies = { first, dir };
  assert.deepEqual(listCompanies({ dataDir: first, companies }).map(plain), [
    { id: null, label: 'Teydra Lab', folder: 'first', current: true },
    { id: 'broken', label: 'Unnamed company', folder: 'broken', current: false },
    { id: 'company-2', label: 'Side Shop', folder: 'company-2', current: false },
    { id: 'company-3', label: 'Unnamed company', folder: 'company-3', current: false }, // CEO 17.12.2026: no "Company 3"
    { id: 'company-10', label: 'Unnamed company', folder: 'company-10', current: false }, // 03.12.2026: the person's name is not the company's
  ]);
  const fromThird = listCompanies({ dataDir: path.join(dir, 'company-3'), companies });
  assert.deepEqual(fromThird.filter((entry) => entry.current).map((entry) => entry.id), ['company-3']);
  assert.deepEqual(listCompanies({ dataDir: first, companies: { first, dir: path.join(tmp, 'none yet') } }).map(plain), [{ id: null, label: 'Teydra Lab', folder: 'first', current: true }]);
  assert.deepEqual(listCompanies({ dataDir: first }), [], 'a test profile or headless: no companies');
});

test('labels and ids: the company name, else "Unnamed company" without a number; ids are short lower-case folder names', () => {
  assert.equal(companyLabel({ company: 'X' }), 'X');
  assert.equal(companyLabel({ company: ' ' }), 'Unnamed company');
  assert.equal(companyLabel(undefined), 'Unnamed company');
  assert.equal(companyLabel(null), 'Unnamed company');
  assert.equal(companyLabel({ company: 'x'.repeat(200) }).length, 80);
  for (const id of ['company-2', 'teydra', 'a', '9x']) assert.ok(isCompanyId(id), id);
  for (const id of ['', '-a', 'A', 'a b', '../a', 'a/b', 'a\\b', 'a.b', 'a'.repeat(41), 7, null, 'con', 'nul', 'com1', 'lpt9', 'logins', 'person-memory']) assert.ok(!isCompanyId(id), String(id));
  assert.equal(loginsFolder({ companies: { first: path.join(tmp, 'Autark'), dir } }), path.join(dir, 'logins'), 'the logins folder beside the companies');
  assert.equal(loginsFolder({}), undefined, 'a test profile or headless: <data>/accounts');
});

test('CEO 17.12.2026: two companies of the same name stay two, by id, each with its own logo from its own blob store', () => {
  const pcFirst = path.join(tmp, 'pc3', 'Autark');
  const pcDir = path.join(tmp, 'pc3', 'Autark Companies');
  const png = (tag: number) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, tag]);
  const withLogo = (folder: string, id: string, bytes: Buffer) => {
    settingsIn(folder, `{ "profile": { "company": "Dojo", "logoFileId": "${id}" } }`);
    mkdirSync(path.join(folder, 'blobs', id.slice(0, 2), id.slice(2, 4)), { recursive: true });
    writeFileSync(path.join(folder, 'blobs', id.slice(0, 2), id.slice(2, 4), id), bytes);
  };
  withLogo(pcFirst, 'a'.repeat(64), png(1));
  withLogo(path.join(pcDir, 'company-2'), 'b'.repeat(64), png(2));
  settingsIn(path.join(pcDir, 'company-3'), `{ "profile": { "company": "Dojo", "logoFileId": "${'c'.repeat(64)}" } }`); // its file is missing
  withLogo(path.join(pcDir, 'company-4'), 'd'.repeat(64), Buffer.from('not an image'));
  const app = { dataDir: pcFirst, companies: { first: pcFirst, dir: pcDir } };
  const list = withPictures(app, listCompanies(app));
  assert.deepEqual(list.map((entry) => [entry.id, entry.label]), [[null, 'Dojo'], ['company-2', 'Dojo'], ['company-3', 'Dojo'], ['company-4', 'Dojo']], 'one name four times, no number, each its own id');
  assert.equal(list[0]!.logo, `data:image/png;base64,${png(1).toString('base64')}`);
  assert.equal(list[1]!.logo, `data:image/png;base64,${png(2).toString('base64')}`);
  assert.notEqual(list[0]!.logo, list[1]!.logo, 'the logos tell them apart');
  assert.equal(list[2]!.logo, undefined, 'a missing file: no logo, the first letter shows');
  assert.equal(list[3]!.logo, undefined, 'not an image: no logo');
  assert.equal(listCompanies(app)[0]!.logo, undefined, 'the plain list (agents, tools) carries no pictures');
});

test('16.11.2026 a company being removed is no longer listed – the first one too; with facts, the others say whether they run', async () => {
  const pcFirst = path.join(tmp, 'pc2', 'Autark');
  const pcDir = path.join(tmp, 'pc2', 'Autark Companies');
  settingsIn(pcFirst, '{ "profile": { "company": "Teydra Lab" } }');
  settingsIn(path.join(pcDir, 'company-2'), '{ "profile": { "company": "Teydra Lab" } }');
  settingsIn(path.join(pcDir, 'company-3'), '{ "profile": { "company": "Old" } }');
  writeFileSync(path.join(pcDir, 'company-3', REMOVED_FILE), '{"at":1}\n');
  const app = { dataDir: path.join(pcDir, 'company-2'), companies: { first: pcFirst, dir: pcDir } };
  assert.deepEqual(listCompanies(app).map((entry) => `${entry.label} (${entry.folder})`), ['Teydra Lab (first)', 'Teydra Lab (company-2)'], 'the same name, told apart by the folder');
  writeFileSync(path.join(pcFirst, REMOVED_FILE), '{"at":1}\n');
  assert.deepEqual(listCompanies(app).map((entry) => entry.folder), ['company-2']);
  rmSync(path.join(pcFirst, REMOVED_FILE));
  const facts = await withOtherFacts(app, listCompanies(app), { timeoutMs: 500 });
  assert.deepEqual(facts.map((entry) => [entry.folder, entry.running]), [['first', false], ['company-2', undefined]], 'not running: no role or linked PCs; this one stays as it is');
});

test('21.12.2026 a folder a wake helper left (only logs\\, however new) is no company and not listed; a new one from "+" and the open one are', () => {
  const pcFirst = path.join(tmp, 'pc4', 'Autark');
  const pcDir = path.join(tmp, 'pc4', 'Autark Companies');
  settingsIn(pcFirst, '{ "profile": { "company": "Teydra Lab" } }');
  const old = new Date(Date.now() - 60 * 60_000);
  for (const id of ['company-2', 'company-7']) {
    mkdirSync(path.join(pcDir, id, 'logs'), { recursive: true });
    writeFileSync(path.join(pcDir, id, 'logs', 'sleeper.log'), 'wake helper started\n');
    for (const entry of [path.join(pcDir, id, 'logs', 'sleeper.log'), path.join(pcDir, id, 'logs'), path.join(pcDir, id)]) utimesSync(entry, old, old);
  }
  mkdirSync(path.join(pcDir, 'company-9'), { recursive: true }); // just made by "+": its creation mark, no files yet
  writeFileSync(path.join(pcDir, 'company-9', CREATING_FILE), '{"at":1}\n');
  mkdirSync(path.join(pcDir, 'company-6', 'logs'), { recursive: true }); // a helper's log line a moment ago: still no company
  writeFileSync(path.join(pcDir, 'company-6', 'logs', 'sleeper.log'), 'waiting for a wake at the meeting server\n');
  const app = { dataDir: pcFirst, companies: { first: pcFirst, dir: pcDir } };
  assert.deepEqual(listCompanies(app).map((entry) => entry.folder), ['first', 'company-9']);
  assert.deepEqual(listCompanies({ ...app, dataDir: path.join(pcDir, 'company-7') }).map((entry) => entry.folder), ['first', 'company-7', 'company-9'], 'the company asking is always in its own list');
});

test("another company's workspace is its own folder; the first keeps the default", () => {
  const companies = { first, dir };
  assert.equal(companyWorkspace({ dataDir: first, companies }), undefined);
  assert.equal(companyWorkspace({ dataDir: path.join(dir, 'company-2'), companies }), path.join(dir, 'company-2', 'workspace'));
  assert.equal(companyWorkspace({ dataDir: first }), undefined);
});

test('remote.find: this company\'s own code and one of a company running here are told apart before anyone is looked for', async (t) => {
  const own = path.join(tmp, 'find', 'Autark');
  const beside = own + ' Companies';
  settingsIn(own, '{ "profile": { "company": "Open" } }');
  settingsIn(path.join(beside, 'company-2'), '{ "profile": { "company": "Side Shop" } }');
  settingsIn(path.join(beside, 'company-3'), '{ "profile": { "company": "Not running" } }');
  const asked: string[] = [];
  // The company beside this one says itself whether a code is its own (remote.qr with the code); it hands out no QR code for that.
  const its = ['482913076', codeLink('482913076', KEYS[0])];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const call = JSON.parse(body) as { method: string; params?: { code?: string } };
      asked.push(call.method);
      res.end(JSON.stringify({ id: 1, result: { sameCompany: its.includes(call.params?.code ?? '') } }));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  writeFileSync(path.join(beside, 'company-2', RUNTIME_FILE), JSON.stringify({ port: (server.address() as AddressInfo).port, token: 'test', pid: process.pid }));
  const valid = (from: number) => Array.from({ length: 10 }, (_, i) => String(from + i)).find(validRemoteId)!; // one of ten has the right last digit
  const codes = { own: valid(100_000_000), elsewhere: valid(200_000_000) };
  const looked: unknown[] = [];
  const find = createHandlerTable().get('remote.find')!;
  assert.equal(find.rule.secure, true);
  const ask = async (code: string) => find.handler({ code } as never, {
    scope: { kind: 'owner', person: true, desktop: true }, signal: new AbortController().signal,
    services: { host: { app: { dataDir: own, companies: { first: own, dir: beside } } } },
    extras: { remote: { keyReady: async () => true, ids: () => ({ companyId: codes.own }), find: async (digits: string, by: unknown) => { looked.push([digits, by]); } }, company: { keys: { pub: () => KEYS[1] } } },
  } as never);
  await assert.rejects(ask('482913070'), { code: 'bad_request', message: /typo/ });
  await assert.rejects(ask(codes.own), { code: 'conflict', message: /This is your own code.*the other side shows/, details: { heldBy: null } });
  await assert.rejects(ask(codeLink(codes.own, KEYS[1])), { code: 'conflict', message: /This is your own code/ });
  assert.deepEqual(asked, []);
  await assert.rejects(ask('482 913 076'), { code: 'conflict', message: /Side Shop is on this PC already/, details: { heldBy: 'company-2' } });
  assert.deepEqual(looked, []);
  assert.deepEqual(await ask(codes.elsewhere), { ok: true });
  assert.deepEqual(await ask(codeLink(codes.elsewhere, KEYS[0])), { ok: true });
  assert.deepEqual(await ask(codeLink(codes.own, KEYS[0])), { ok: true }, 'the same nine digits with another company\'s key are not this one\'s');
  await assert.rejects(ask(codeLink('482913076', KEYS[0])), { code: 'conflict', message: /Side Shop is on this PC already/, details: { heldBy: 'company-2' } });
  const third = Buffer.alloc(32, 7).toString('base64url');
  assert.deepEqual(await ask(codeLink('482913076', third)), { ok: true }, 'nor those of the company running beside this one');
  assert.deepEqual(looked, [[codes.elsewhere, {}], [codes.elsewhere, { company: KEYS[0] }], [codes.own, { company: KEYS[0] }], ['482913076', { company: third }]], 'a link says whose devices count');
  assert.deepEqual(asked, Array(6).fill('remote.qr'), 'never remote.state: that opens the linking window there');
});

test('companies.list / companies.open: secure (the owner and their phone over a secure transport); open checks the id and hands over to the host', async () => {
  const table = createHandlerTable();
  const list = table.get('companies.list')!;
  const open = table.get('companies.open')!;
  assert.deepEqual(list.rule, { secure: true });
  assert.deepEqual(open.rule, { secure: true });
  const asked: unknown[] = [];
  const host = {
    app: { dataDir: first, companies: { first, dir } },
    openCompany: async (input: unknown) => { asked.push(input); return { ok: true, id: 'company-2' }; },
  };
  const ctx = (h: unknown) => ({ scope: { kind: 'owner', person: true }, services: { host: h }, extras: {}, topics: new Set(), signal: new AbortController().signal }) as never;
  const listed = await list.handler(undefined as never, ctx(host)) as { companies: unknown[] };
  assert.equal(listed.companies.length, 5);
  assert.deepEqual(await open.handler({ create: true } as never, ctx(host)), { ok: true, id: 'company-2' });
  await open.handler({ id: 'company-2' } as never, ctx(host));
  await open.handler(undefined as never, ctx(host));
  assert.deepEqual(asked, [{ id: null, create: true }, { id: 'company-2' }, { id: null }]);
  const code = async (params: unknown, h: unknown = host) => { try { await open.handler(params as never, ctx(h)); return 'none'; } catch (error) { return (error as WorkforceError).code; } };
  assert.equal(await code({ id: '../x' }), 'bad_request');
  assert.equal(await code({ id: 'a', extra: 1 }), 'bad_request');
  assert.equal(await code({ create: 'yes' }), 'bad_request');
  assert.equal(await code({}, { app: { dataDir: first } }), 'unavailable', 'headless or a test profile');
  assert.equal(asked.length, 3, 'nothing refused reached the host');
});

test('16.11.2026 companies.remove / export / import: secure; remove names the company to main, the params are checked first', async () => {
  const table = createHandlerTable();
  for (const name of ['companies.remove', 'companies.export', 'companies.import']) assert.deepEqual(table.get(name)!.rule, { secure: true }, name);
  const removed: unknown[] = [];
  const host = { app: { dataDir: first, companies: { first, dir } }, removeCompany: async (input: unknown) => { removed.push(input); return { ok: true }; } };
  const ctx = (h: unknown) => ({ scope: { kind: 'owner', person: true }, services: { host: h }, extras: { company: { leaveAlone: async () => () => undefined } }, topics: new Set(), signal: new AbortController().signal }) as never;
  const call = async (method: string, params: unknown, h: unknown = host) => { try { return await table.get(method)!.handler(params as never, ctx(h)); } catch (error) { return (error as WorkforceError).code; } };
  assert.deepEqual(await call('companies.remove', { id: 'company-2' }), { ok: true });
  assert.deepEqual(await call('companies.remove', { id: null }), { ok: true });
  assert.deepEqual(removed, [{ id: 'company-2', name: 'Side Shop' }, { id: null, name: 'Teydra Lab' }]);
  assert.equal(await call('companies.remove', {}), 'bad_request', 'the id is always named: null is the first company');
  assert.equal(await call('companies.remove', { id: '../x' }), 'bad_request');
  assert.equal(await call('companies.remove', { id: 'company-2' }, { app: { dataDir: first } }), 'unavailable', 'headless or a test profile');
  assert.equal(await call('companies.remove', { id: 'company-2', stop: 'a'.repeat(64) }), 'bad_request', 'only the company that is being added stops itself');
  assert.equal(await call('companies.remove', { id: null, stop: 'a' }), 'bad_request');
  assert.equal(removed.length, 2);
  assert.equal(await call('companies.export', { dir: 'relative/folder' }), 'bad_request', 'paths on this PC are absolute');
  assert.equal(await call('companies.export', { id: 'company-9', dir: path.join(tmp, 'out') }), 'not_found');
  assert.equal(await call('companies.import', { path: 'relative' }), 'bad_request');
  assert.equal(await call('companies.import', { path: path.join(tmp, 'no-export') }), 'unavailable', 'no openCompany on this host');
  // 27.12.2026: a phone names no folder (it has no picker for the PC's): the export lands in this PC's Downloads. The
  // backup stops here, so nothing is written there.
  let into = '';
  const exporting = { scope: { kind: 'owner', person: true }, topics: new Set(), signal: new AbortController().signal,
    services: { host, paths: { data: first }, clock: { now: () => 0 }, settings: { get: () => ({}) } },
    extras: { portability: { backup: async (folder: string) => { into = folder; throw new Error('far enough'); } } } } as never;
  await assert.rejects(async () => table.get('companies.export')!.handler({} as never, exporting), /far enough/);
  assert.equal(path.dirname(into), path.join(os.homedir(), 'Downloads'));
  assert.match(path.basename(into), /^Teydra Lab /);
});

test('20.11.2026 companies.remove of the company open here: it says its goodbye first, also as the only one; another one does it itself', async () => {
  const table = createHandlerTable();
  const steps: string[] = [];
  const host = { app: { dataDir: first, companies: { first, dir } }, removeCompany: async (input: { id: unknown }) => { steps.push(`remove ${String(input.id)}`); return { ok: true }; } };
  const company = { leaveAlone: async () => { steps.push('goodbye'); return () => { steps.push('stays'); }; } };
  const ctx = (h: unknown) => ({ scope: { kind: 'owner', person: true }, services: { host: h }, extras: { company }, topics: new Set(), signal: new AbortController().signal }) as never;
  const call = (params: unknown, h: unknown = host) => table.get('companies.remove')!.handler(params as never, ctx(h));
  await call({ id: null }); // the first company is the one open here (dataDir)
  assert.deepEqual(steps, ['goodbye', 'remove null'], 'its other devices drop this PC before it stops');
  steps.length = 0;
  await assert.rejects(async () => call({ id: null }, { ...host, removeCompany: async () => { throw new Error('in use'); } }));
  assert.deepEqual(steps, ['goodbye', 'stays'], 'it could not go: its goodbye is taken back');
  steps.length = 0;
  const stop = 'a'.repeat(64), claims: unknown[] = [];
  const stopping = { leaveAlone: async (claim?: string) => { claims.push(claim); return () => { steps.push('stays'); }; } };
  const asked = { ...host, removeCompany: async (input: { stop?: string }) => { claims.push(input.stop); throw new Error('in use'); } };
  await assert.rejects(async () => table.get('companies.remove')!.handler({ id: null, stop } as never, { ...(ctx(asked) as object), extras: { company: stopping } } as never), /in use/);
  assert.deepEqual([claims, steps], [[stop, stop], []], 'an add that is stopped: both get its claim, and once decided nothing is taken back');
  await call({ id: 'company-2' });
  assert.deepEqual(steps, ['remove company-2'], 'another company says its own goodbye when main asks it over loopback');
  steps.length = 0;
  const alone = path.join(tmp, 'Alone');
  settingsIn(alone, '{ "profile": { "company": "Solo" } }');
  await call({ id: null }, { ...host, app: { dataDir: alone, companies: { first: alone, dir: path.join(tmp, 'Alone Companies') } } });
  assert.deepEqual(steps, ['goodbye', 'remove null'], '2.1.118: the only company goes like any other');
  steps.length = 0;
  // Review fix: Leave on another running company – main writes the removal mark, then asks that company over loopback;
  // its own runtime no longer lists itself, yet it is the one asked (its folder is its data folder) and says goodbye.
  const other = path.join(dir, 'company-7');
  settingsIn(other, '{ "profile": { "company": "Remote Firm" } }');
  writeFileSync(path.join(other, REMOVED_FILE), '{"at":1}');
  try {
    await call({ id: 'company-7' }, { ...host, app: { dataDir: other, companies: { first, dir } } });
    assert.deepEqual(steps, ['goodbye', 'remove company-7'], 'the marked company itself says the goodbye before it quits');
  } finally { rmSync(other, { recursive: true, force: true }); }
});

test('2.1.118 companies.leave: the one open here leaves by its runtime, also as the only one; one that does not run is started without a window for it', async () => {
  const table = createHandlerTable();
  const steps: string[] = [];
  const asleep = path.join(dir, 'company-8');
  settingsIn(asleep, '{ "profile": { "company": "Asleep" } }');
  const server = createServer((req, res) => { req.resume(); req.on('end', () => { steps.push(`${req.method} ${req.url}`); res.end('{"id":1,"result":{"ok":true}}'); }); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = {
    app: { dataDir: first, companies: { first, dir } }, removeCompany: async () => ({ ok: true }),
    openCompany: async (input: unknown) => {
      steps.push(`open ${JSON.stringify(input)}`);
      writeFileSync(path.join(asleep, RUNTIME_FILE), JSON.stringify({ port: (server.address() as { port: number }).port, token: 't', pid: process.pid }));
      return { ok: true, id: 'company-8' };
    },
  };
  const company = { leaveAll: async () => { steps.push('leaveAll'); } };
  const ctx = (h: unknown) => ({ scope: { kind: 'owner', person: true }, services: { host: h }, extras: { company }, topics: new Set(), signal: new AbortController().signal }) as never;
  const call = (params: unknown, h: unknown = host) => table.get('companies.leave')!.handler(params as never, ctx(h));
  try {
    await call({ id: null });
    const alone = path.join(tmp, 'Alone 2');
    settingsIn(alone, '{ "profile": { "company": "Solo" } }');
    await call({ id: null }, { ...host, app: { dataDir: alone, companies: { first: alone, dir: path.join(tmp, 'Alone 2 Companies') } } });
    assert.deepEqual(steps, ['leaveAll', 'leaveAll']);
    steps.length = 0;
    assert.deepEqual(await call({ id: 'company-8' }), { ok: true });
    assert.deepEqual(steps, ['open {"id":"company-8","background":true}', 'POST /rpc']);
  } finally { server.close(); rmSync(asleep, { recursive: true, force: true }); }
});

test('CEO 17.12.2026: each company with its own logo (profile.logoFileId, its own blobs) as a data URL; none while missing or unreadable', () => {
  const root = path.join(tmp, 'logos');
  const firstDir = path.join(root, 'Autark');
  const others = path.join(root, 'Autark Companies');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const id = 'ab'.repeat(32);
  settingsIn(firstDir, `{ "profile": { "company": "Has Logo", "logoFileId": "${id}" } }`);
  mkdirSync(path.join(firstDir, 'blobs', 'ab', 'ab'), { recursive: true });
  writeFileSync(path.join(firstDir, 'blobs', 'ab', 'ab', id), png);
  settingsIn(path.join(others, 'company-2'), `{ "profile": { "company": "Bytes Elsewhere", "logoFileId": "${'cd'.repeat(32)}" } }`);
  settingsIn(path.join(others, 'company-3'), '{ "profile": { "company": "No Logo" } }');
  const app = { dataDir: firstDir, companies: { first: firstDir, dir: others } };
  const logos = withPictures(app, listCompanies(app)).map((entry) => entry.logo);
  assert.deepEqual(logos, [`data:image/png;base64,${png.toString('base64')}`, undefined, undefined]);
});

test('CEO 18.12.2026: the profile menu shows the person\'s picture as each company has it, else the account\'s photo, else the open company\'s for the same account only', () => {
  const root = path.join(tmp, 'faces');
  const firstDir = path.join(root, 'Autark');
  const others = path.join(root, 'Autark Companies');
  const jpeg = (tag: number, size = 0) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, tag]), Buffer.alloc(size)]);
  const url = (bytes: Buffer) => `data:image/jpeg;base64,${bytes.toString('base64')}`;
  const withFace = (folder: string, id: string, bytes: Buffer) => {
    settingsIn(folder, `{ "profile": { "company": "Dojo", "avatarFileId": "${id}" } }`);
    mkdirSync(path.join(folder, 'blobs', id.slice(0, 2), id.slice(2, 4)), { recursive: true });
    writeFileSync(path.join(folder, 'blobs', id.slice(0, 2), id.slice(2, 4), id), bytes);
  };
  const mine = jpeg(1, 600_000); // a usual photo, far over the old 256 KB
  withFace(firstDir, 'a'.repeat(64), mine);
  withFace(path.join(others, 'company-2'), 'b'.repeat(64), jpeg(2));
  for (const id of ['company-3', 'company-4', 'company-5']) settingsIn(path.join(others, id), '{ "profile": { "company": "Dojo" } }');
  const app = { dataDir: firstDir, companies: { first: firstDir, dir: others } };
  const account = (id: string, photo?: string) => ({ id, name: 'Mara', username: 'mara', ...(photo ? { photo } : {}) });
  const accounts = [account('me', 'old'), account('me', 'old'), account('me'), account('other'), account('third', 'theirs')];
  const photos = () => withPictures(app, listCompanies(app).map((entry, i) => ({ ...entry, profile: accounts[i]! }))).map((entry) => entry.profile?.photo);
  assert.deepEqual(photos(), [url(mine), url(jpeg(2)), url(mine), undefined, 'theirs']);
  settingsIn(firstDir, '{ "profile": { "company": "Dojo" } }'); // removed in Settings, the account's photo with it
  accounts[0] = account('me');
  assert.deepEqual(photos(), [undefined, url(jpeg(2)), undefined, undefined, 'theirs'], 'a removed picture does not come back');
  assert.equal(withPictures(app, listCompanies(app))[0]!.profile, undefined, 'no account: none made up');
});
