// 4.4.4 (09.12.2026): a mailbox's contactStopFile may be workspace-relative, so one list in the workspace works on every PC
// (mail.json syncs, agents move between PCs). Absolute still works; anything that can't be a file here fails closed, by name.
// Owns: these assertions. Never: a real mailbox or a real contact list (fixture files in a temp folder).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertContactRecipients, contactStopPath } from '../../../src/runtime/apps/mail/contact-stop.ts';
import { AppConnections } from '../../../src/runtime/apps/connections.ts';
import type { Connector, McpConnection, McpTarget } from '../../../src/runtime/apps/types.ts';
import { ManualTimers } from './service-fakes.ts';

const LIST = [{ status: 'DNC', addresses: ['stopped@example.org'], organization_domains: ['blocked.example'] }];

function workspace(): { dir: string; done: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), 'contact-stop-'));
  mkdirSync(path.join(dir, 'communication'));
  writeFileSync(path.join(dir, 'communication', 'campaign-dnc.json'), JSON.stringify(LIST));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('a relative path is the workspace file on this PC, with / or \\ alike; an absolute one stays', () => {
  const ws = workspace();
  try {
    const file = path.join(ws.dir, 'communication', 'campaign-dnc.json');
    assert.equal(contactStopPath('communication/campaign-dnc.json', ws.dir), file);
    assert.equal(contactStopPath('communication\\campaign-dnc.json', ws.dir), file);
    assert.equal(contactStopPath('./communication/campaign-dnc.json', ws.dir), file);
    assert.equal(contactStopPath(file, ws.dir), file);
    assert.equal(contactStopPath(file, undefined), file);
    writeFileSync(path.join(ws.dir, '..dnc.json'), JSON.stringify(LIST));
    assert.equal(contactStopPath('..dnc.json', ws.dir), path.join(ws.dir, '..dnc.json'));
  } finally { ws.done(); }
});

test('the resolved list still refuses listed recipients and lets others through', () => {
  const ws = workspace();
  try {
    const file = contactStopPath('communication\\campaign-dnc.json', ws.dir);
    assert.throws(() => assertContactRecipients(file, ['Stopped@Example.org']), /recipient matches an explicit contact stop/);
    assert.throws(() => assertContactRecipients(file, ['a@mail.blocked.example']), /recipient matches an explicit contact stop/);
    assert.doesNotThrow(() => assertContactRecipients(file, ['owner@example.com']));
  } finally { ws.done(); }
});

test('fail closed, naming the path: another system\'s drive path, no workspace, outside the workspace, missing, invalid', () => {
  const ws = workspace();
  try {
    const refused = (configured: string, workspaceDir: string | undefined, named: string) => {
      const file = contactStopPath(configured, workspaceDir);
      assert.throws(() => assertContactRecipients(file, ['owner@example.com']), (error: Error) => {
        assert.match(error.message, /^Not sent: the contact-stop list /);
        assert.ok(error.message.includes(named), `${error.message} names ${named}`);
        return true;
      });
    };
    if (process.platform !== 'win32') refused('C:\\Users\\Heess\\Workforce\\communication\\campaign-dnc.json', ws.dir, 'C:\\Users\\Heess');
    refused('communication/campaign-dnc.json', undefined, 'communication/campaign-dnc.json');
    refused('../outside/campaign-dnc.json', ws.dir, '../outside/campaign-dnc.json');
    refused('communication/missing.json', ws.dir, path.join(ws.dir, 'communication', 'missing.json'));
    writeFileSync(path.join(ws.dir, 'communication', 'broken.json'), '{"not": "a list"}');
    refused('communication/broken.json', ws.dir, path.join(ws.dir, 'communication', 'broken.json'));
  } finally { ws.done(); }
});

test('the mail target reads a relative contactStopFile from the workspace of the PC that sends', async () => {
  const ws = workspace();
  try {
    const box = { id: 'hello', name: 'hello', transport: 'mail', enabled: true, fingerprint: 'f',
      mail: { address: 'me@example.com', password: 'secret://pw', contactStopFile: 'communication/campaign-dnc.json' } } as Connector;
    let target: McpTarget | undefined;
    const server = { host: 'mail.example.com', port: 993, tls: 'implicit' } as const;
    const conns = new AppConnections({
      connect: async (t) => { target = t; return { info: {}, listTools: async () => [], callTool: async () => ({ content: [] }), onToolsChanged: () => () => {}, close: async () => {} } as unknown as McpConnection; },
      clientInfo: { name: 'workforce', version: '0.2.0' }, oauth: { authHeaders: async () => ({}) },
      resolve: async (text) => text, mailServers: async () => ({ imap: server, smtp: { ...server, port: 465 } }),
      connector: () => box, onToolsChanged: () => {}, timers: new ManualTimers(), env: {}, platform: process.platform, workspace: ws.dir,
    });
    await conns.use(box, async () => undefined);
    assert.equal(target?.kind, 'mail');
    assert.equal((target as { contactStopFile?: string }).contactStopFile, path.join(ws.dir, 'communication', 'campaign-dnc.json'));
  } finally { ws.done(); }
});
