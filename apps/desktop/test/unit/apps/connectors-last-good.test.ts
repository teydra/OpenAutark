// Einfach-Runde 2 point 10 (30.11.2026): mcp.json and mail.json are open files with a last good state. An AI's edit that
// leaves an extra comma used to empty the list, so apply() disconnected every connector and deleted the stored mail
// identities while STATUS said only "problem". Now the last good entries stay in use, STATUS.md names the file and the
// problem, and the service's own writes (status.json, the files it creates) are told to the data folder watcher.
// Owns: these assertions only. Never: a real server or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { openFileProblems } from '../../../src/runtime/root/open-file.ts';
import { statusFacts, statusText } from '../../../src/runtime/root/status.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { appsFixture } from './service-fakes.ts';

const settle = async (f: ReturnType<typeof appsFixture>) => { await f.apps.idle(); f.timers.fireAll(); await f.apps.idle(); };
const problemOf = (label: string) => openFileProblems.list().find((entry) => entry.label === label)?.problem;
const statusOf = (dataDir: string) => statusText(statusFacts({ paths: { data: dataDir }, clock: { now: () => 0 } } as unknown as RuntimeServices, { boot: () => undefined, disk: () => undefined }));

test('an extra comma in mcp.json keeps every connector; STATUS.md names the file and the problem; fixing it clears both', async () => {
  const f = appsFixture();
  f.data.write('mcp.json', { mcpServers: { linear: { url: 'https://mcp.linear.app/mcp' }, files: { command: 'fake-server' } } });
  f.servers.add('https://mcp.linear.app/mcp', ['list_issues']);
  f.servers.add('fake-server', ['read']);
  f.apps.start();
  await settle(f);
  assert.deepEqual(f.tools.names(), ['app.files.read', 'app.linear.list_issues']);
  const closed = () => f.servers.connections.filter((conn) => conn.closed).length;
  const closedBefore = closed();

  f.data.write('mcp.json', '{ "mcpServers": { "linear": { "url": "https://mcp.linear.app/mcp" }, "files": { "command": "fake-server" }, } }');
  f.changedFile();
  await settle(f);
  assert.deepEqual(f.tools.names(), ['app.files.read', 'app.linear.list_issues'], 'the tools stay');
  assert.deepEqual(f.apps.list().map((app) => [app.id, app.status]), [['linear', 'ok'], ['files', 'ok']]);
  assert.equal(closed(), closedBefore, 'nothing was disconnected');
  assert.deepEqual(f.oauth.forgotten, [], 'no sign-in was dropped');
  assert.ok(problemOf('connectors/mcp.json'), 'the problem is listed');
  assert.doesNotMatch(problemOf('connectors/mcp.json')!, /linear|fake-server/, 'no file content in the problem');
  assert.match(statusOf(f.data.dir), /needs you – Open files: connectors\/mcp\.json: .+ – its last good state stays in use/);
  const report = f.data.read('status.json') as { problems?: string[] };
  assert.match(report.problems?.[0] ?? '', /^mcp\.json:/, 'status.json names it too');

  f.data.write('mcp.json', { mcpServers: { linear: { url: 'https://mcp.linear.app/mcp' } } });
  f.changedFile();
  await settle(f);
  assert.deepEqual(f.tools.names(), ['app.linear.list_issues'], 'a file that passes again is applied');
  assert.equal(problemOf('connectors/mcp.json'), undefined);
  assert.doesNotMatch(statusOf(f.data.dir), /Open files/);
  await f.apps.stop();
});

test('an extra comma in mail.json keeps the mailbox and its stored mail identity', async () => {
  const f = appsFixture();
  f.data.write('mail.json', { mailboxes: { work: { address: 'me@example.com', password: 'secret://pw' } } });
  f.apps.start();
  await settle(f);
  assert.ok(f.kv.get('mailidentity:work'), 'the identity is stored');

  f.data.write('mail.json', '{ "mailboxes": { "work": { "address": "me@example.com", "password": "secret://pw", } } }');
  f.changedFile('mail.json');
  await settle(f);
  assert.ok(f.kv.get('mailidentity:work'), 'the identity stays');
  assert.deepEqual(f.apps.list().map((app) => app.id), ['work']);
  assert.ok(problemOf('connectors/mail.json'));
  await f.apps.stop();
  assert.equal(problemOf('connectors/mail.json'), undefined, 'a stopped service names nothing');
});

test("a mailbox sends under its entry's name, else the person's name from the settings as it is now", async () => {
  const f = appsFixture();
  const profile = { name: ' Alex Kern ' };
  const servers = { imap: { host: 'imap.example.com', port: 993, tls: 'implicit' }, smtp: { host: 'smtp.example.com', port: 465, tls: 'implicit' } };
  f.deps.services.settings = { get: () => ({ profile }) } as unknown as NonNullable<typeof f.deps.services.settings>;
  f.data.write('mail.json', { mailboxes: { own: { address: 'own@example.com', name: 'Studio Kern', password: 'pw', ...servers }, work: { address: 'me@example.com', password: 'pw', ...servers } } });
  f.servers.add('own@example.com', ['send']);
  f.servers.add('me@example.com', ['send']);
  f.apps.start();
  await settle(f);
  const nameOf = (address: string) => {
    const target = f.servers.opened.find((item) => item.kind === 'mail' && item.address === address);
    assert.ok(target?.kind === 'mail', address);
    return target.fromName?.();
  };
  assert.equal(nameOf('own@example.com'), 'Studio Kern');
  assert.equal(nameOf('me@example.com'), 'Alex Kern');
  profile.name = 'Alex Berg';
  assert.equal(nameOf('me@example.com'), 'Alex Berg');
  profile.name = '';
  assert.equal(nameOf('me@example.com'), undefined);
  await f.apps.stop();
});

test("the service's own writes are told to the data folder watcher; a broken file is never written over by a change", async () => {
  const wrote: string[] = [];
  const f = appsFixture();
  f.deps.services.rootWatcher = { ...f.deps.services.rootWatcher!, wrote: (file) => { wrote.push(path.basename(file)); } };
  f.data.write('mcp.json', { mcpServers: { a: { url: 'https://a.example/mcp' } } });
  f.servers.add('https://a.example/mcp', ['one']);
  f.apps.start();
  await settle(f);
  assert.ok(wrote.includes('mail.json'), 'the created mail.json');
  assert.ok(wrote.includes('status.json'), 'status.json');

  f.data.write('mcp.json', '{ "mcpServers": { "a": { "url": "https://a.example/mcp" }, } }');
  f.changedFile();
  await settle(f);
  assert.throws(() => f.apps.mutate({ kind: 'setEnabled', id: 'a', name: 'a', transport: 'http', enabled: false }), /invalid/);
  assert.match(JSON.stringify(f.data.read('status.json')), /mcp\.json/);
  await f.apps.stop();
});
