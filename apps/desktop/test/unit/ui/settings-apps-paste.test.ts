// B-085 T6: a pasted Claude Desktop/Code/Cursor config goes into mcp.json as it is – every shape (mcpServers, servers, a bare
// map, one server, a fragment without outer braces), "type" dropped, an entry without command or url named – and only values
// that hold a secret move into Secrets, a "Bearer " in front kept; the own-server form's rows become env or headers.
// Owns: these assertions. Never: a real window, runtime, vault or file watcher.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readConnectors } from '../../../src/runtime/apps/connectors.ts';
import { addLine, holdsSecret, movedSecrets, namedValues, nameFromAddress, pastedServers, pasteBlock, pasteLine, secretSpots, UNENCRYPTED, withEntries } from '../../../src/ui/settings/apps-files.ts';

function read(mcp: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'apps-paste-'));
  try {
    mkdirSync(path.join(dir, 'connectors'));
    writeFileSync(path.join(dir, 'connectors', 'mcp.json'), mcp);
    return readConnectors(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const CLAUDE_DESKTOP = JSON.stringify({
  globalShortcut: 'Ctrl+Space',
  mcpServers: {
    github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_abc', NODE_ENV: 'production' } },
    linear: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer lin_123', 'X-Team': 'core' } },
  },
});

test('paste: every shape gives the same servers, "type" goes, serverUrl becomes url', () => {
  const { servers, error } = pastedServers(CLAUDE_DESKTOP);
  assert.equal(error, '');
  assert.deepEqual(servers.map((server) => server.name), ['github', 'linear']);
  assert.equal('type' in servers[1].entry, false);
  assert.deepEqual(pastedServers(JSON.stringify({ servers: { a: { type: 'stdio', command: 'uvx', args: ['a'] } } })).servers, [{ name: 'a', entry: { command: 'uvx', args: ['a'] } }]);
  assert.deepEqual(pastedServers('{"b": {"serverUrl": "https://b.example/mcp"}}').servers, [{ name: 'b', entry: { url: 'https://b.example/mcp' } }]);
  assert.deepEqual(pastedServers('{"url": "https://mcp.notion.com/mcp"}').servers, [{ name: 'notion', entry: { url: 'https://mcp.notion.com/mcp' } }]);
  assert.deepEqual(pastedServers('﻿"files": {"command": "npx", "args": ["x"]},').servers.map((server) => server.name), ['files'], 'a fragment without its braces');
  assert.deepEqual(pastedServers('{"lan": {"url": "http://192.168.1.20:8080/mcp"}}').servers[0].entry, { url: 'http://192.168.1.20:8080/mcp' }, 'an http address on the network goes in');
});

test('paste: what cannot go in says why, and nothing goes in', () => {
  assert.match(pastedServers('').error, /Paste an mcpServers block/);
  assert.match(pastedServers('{ broken').error, /^Not valid JSON/);
  assert.match(pastedServers('[1, 2]').error, /not an object/);
  assert.match(pastedServers('{"mcpServers": {}}').error, /No server/);
  const bad = pastedServers('{"mcpServers": {"ok": {"command": "npx"}, "half": {"args": ["x"]}}}');
  assert.deepEqual(bad, { servers: [], error: '"half" needs a "command" or a "url"' });
  assert.match(pastedServers('{"mcpServers": {"x": {"command": "  "}}}').error, /"x" needs/);
});

test('secrets: only secret-looking values move, a Bearer stays in front, handles and ${VAR} stay', () => {
  const [github, linear] = pastedServers(CLAUDE_DESKTOP).servers;
  assert.deepEqual(secretSpots(github.entry), [{ field: 'env', key: 'GITHUB_PERSONAL_ACCESS_TOKEN', prefix: '', value: 'ghp_abc' }]);
  assert.deepEqual(secretSpots(linear.entry), [{ field: 'headers', key: 'Authorization', prefix: 'Bearer ', value: 'lin_123' }]);
  assert.deepEqual(secretSpots({ headers: { 'X-Api-Key': 'k1', Accept: 'json' }, env: { API_KEY: 'secret://s1', TOKEN: '${TOKEN}', DB_URL: 'postgres://u:pw@h/db', PORT: '3000' } }), [
    { field: 'env', key: 'DB_URL', prefix: '', value: 'postgres://u:pw@h/db' },
    { field: 'headers', key: 'X-Api-Key', prefix: '', value: 'k1' },
  ]);
  assert.deepEqual(secretSpots({ headers: { Authorization: 'Bearer ' } }), [], 'nothing behind the scheme');
});

test('secrets: moved into the catalog by handle, the rest of the entry as it was', async () => {
  const saved: Array<[string, string, string]> = [];
  const store = async (label: string, kind: string, value: string) => { saved.push([label, kind, value]); return `sec_${saved.length}`; };
  const [github, linear] = pastedServers(CLAUDE_DESKTOP).servers;
  assert.deepEqual(await movedSecrets('github', github.entry, store), {
    command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'secret://sec_1', NODE_ENV: 'production' },
  });
  assert.deepEqual((await movedSecrets('linear', linear.entry, store)).headers, { Authorization: 'Bearer secret://sec_2', 'X-Team': 'core' });
  assert.deepEqual(saved, [['github GITHUB_PERSONAL_ACCESS_TOKEN', 'token', 'ghp_abc'], ['linear token', 'token', 'lin_123']]);
  assert.equal(JSON.stringify(github.entry).includes('secret://'), false, 'the pasted entry itself is not changed');
});

test('3.1.138: one line before connecting a plain http:// home address – not encrypted, home network only; once in a paste', () => {
  assert.equal(UNENCRYPTED, 'Not encrypted: for your home network only');
  for (const home of ['http://192.168.1.5:8123/api/mcp', ' http://homeassistant.local:8123/api/mcp ']) assert.equal(addLine(home, 'Keys go into Secrets'), UNENCRYPTED, home);
  for (const quiet of ['https://192.168.1.5:8123/api/mcp', 'http://127.0.0.1:3000/mcp', 'http://example.com/mcp', 'npx -y server', '']) {
    assert.equal(addLine(quiet, 'Keys go into Secrets'), 'Keys go into Secrets', quiet);
  }
  const two = pastedServers('{"mcpServers": {"ha": {"url": "http://192.168.1.5:8123/api/mcp"}, "ha2": {"url": "http://10.0.0.2/mcp"}}}').servers;
  assert.equal(pasteLine(two), `Adds ha, ha2 · ${UNENCRYPTED}`);
});

test('3.1.215: a pasted public http:// server is stopped like a typed one; home, this PC, https and commands go in', () => {
  const block = (text: string) => pasteBlock(pastedServers(text).servers);
  assert.equal(block('{"pub": {"url": "http://example.com/mcp"}}'), 'pub: This address needs https://. Plain http:// works only in your home network.');
  assert.match(block('{"lan": {"url": "http://192.168.1.20:8123/mcp"}, "pub": {"serverUrl": "http://8.8.8.8/mcp"}}'), /^pub: /, 'the refused one is named');
  for (const ok of ['{"lan": {"url": "http://homeassistant.local:8123/mcp"}}', '{"me": {"url": "http://localhost:3000/mcp"}}', '{"s": {"url": "https://mcp.example.com/mcp"}}', '{"c": {"command": "npx", "args": ["x"]}}']) {
    assert.equal(block(ok), '', ok);
  }
});
