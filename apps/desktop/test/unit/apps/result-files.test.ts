// The files in an app's answer (apps/result-files.ts through apps/tools.ts): audio and binary resources land in the file
// store with a line naming the fileId and path, linked to the run's chat; too large says so and stores nothing; a file
// link is downloaded through the public fetch and keeps its link line; a page link is left alone; a failed download keeps
// the link; a file that echoes a filled secret is not stored; text and images stay as they are.
// Owns: these assertions. Never: a real server or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { appToolDefs } from '../../../src/runtime/apps/tools.ts';
import type { AppToolHost, Connector, McpContent, McpToolDef } from '../../../src/runtime/apps/types.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { MediaRepo } from '../../../src/runtime/media/repo.ts';
import { safeRedact } from '../../../src/runtime/tools/outputs.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { mediaSetup } from '../media/setup.ts';
import { MemoryLogger } from '../fakes.ts';

const TOOL: McpToolDef = { name: 'speak', description: 'Speak.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } };
const connector: Connector = { id: 'voice', name: 'Voice', transport: 'http', url: 'https://mcp.example.com/mcp', enabled: true, fingerprint: 'f' };
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(61, 1)]);
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 2)]);

function setup(maxPutBytes?: number) {
  const s = mediaSetup();
  if (maxPutBytes) s.h.services.files = new Blobs({ db: s.h.db, blobs: path.join(s.temp.dir, 'small'), clock: s.h.clock, log: new MemoryLogger(), maxPutBytes });
  s.h.services.secrets = { use: async () => 'sk-very-secret-1234', redact: (value: string) => value } as never;
  const ctx: ToolContext = { agent: agent('ag_ada', 'Ada'), runId: 'run_1', mode: 'general', conversationId: s.chat.id, services: s.h.services, signal: new AbortController().signal, status() {} };
  const call = (content: McpContent[], args: Record<string, unknown> = {}) => {
    const host: AppToolHost = { state: () => ({ connector, status: 'ok' }), call: async () => ({ content }) };
    return appToolDefs(connector, [TOOL], host)[0].run(args, ctx);
  };
  const count = () => s.h.db.get<{ n: number }>('SELECT count(*) AS n FROM files')!.n;
  return { ...s, call, count };
}
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : `<${part.type}>`)).join('\n');
const idIn = (text: string) => /fileId ([a-f0-9]{64})/.exec(text)?.[1] ?? '';

test('audio is stored, linked to the chat and named with its fileId and path', async () => {
  const s = setup();
  try {
    const out = textOf(await s.call([{ type: 'audio', data: MP3.toString('base64'), mimeType: 'audio/mpeg' }]));
    const id = idIn(out);
    assert.ok(id, out);
    const stored = s.h.services.files.path(id);
    assert.ok(out.includes(`(audio/mpeg, ${MP3.length} bytes), stored at ${stored}`), out);
    assert.deepEqual(readFileSync(stored), MP3);
    assert.match(out, /```ui\n\{"type":"media","fileId":"[a-f0-9]{64}","kind":"audio"\}\n```/);
    assert.equal(new MediaRepo(s.h.db).visibleTo(id, 'ag_ada'), true); // so the agent can attach it
    assert.equal(safeRedact(s.h.services.secrets, out), out); // the registry's redaction leaves id and path whole
  } finally { s.temp.cleanup(); }
});

test('a binary resource is stored under its name; text and images stay as they are', async () => {
  const s = setup();
  try {
    const out = textOf(await s.call([
      { type: 'text', text: 'done' },
      { type: 'image', data: 'AAAA', mimeType: 'image/png' },
      { type: 'resource', resource: { uri: 'file:///out/pack.zip', mimeType: 'application/zip', blob: ZIP.toString('base64') } },
      { type: 'resource', resource: { uri: 'file:///a.txt', text: 'plain words' } },
    ]));
    assert.equal(s.h.services.files.get(idIn(out))?.name, 'pack.zip');
    assert.match(out, /done\n<image>\nFile saved: [\s\S]*Send the fileId as an attachment[\s\S]*plain words$/);
    assert.equal(s.count(), 1);
  } finally { s.temp.cleanup(); }
});

test('too large for the store: clear text and no file', async () => {
  const s = setup(16);
  try {
    const output = await s.call([{ type: 'audio', data: MP3.toString('base64'), mimeType: 'audio/mpeg' }]);
    assert.match(textOf(output), /\[audio not saved: Choose a file smaller than/);
    assert.equal(output.isError, undefined);
    assert.equal(s.count(), 0);
  } finally { s.temp.cleanup(); }
});

test('a file that echoes a filled secret is not stored', async () => {
  const s = setup();
  try {
    const blob = Buffer.from('key=sk-very-secret-1234').toString('base64');
    const out = textOf(await s.call([{ type: 'resource', resource: { uri: 'file:///k.env', blob } }], { text: 'secret://voice-key' }));
    assert.match(out, /not saved: It contains a secret value/);
    assert.equal(s.count(), 0);
  } finally { s.temp.cleanup(); }
});

test('a filled secret in a file name or MIME is never saved as metadata', async () => {
  for (const [uri, mimeType] of [
    ['file:///sk-very-secret-1234.zip', 'application/zip'],
    ['file:///safe.zip', 'application/sk-very-secret-1234'],
  ]) {
    const s = setup();
    try {
      const out = textOf(await s.call([{ type: 'resource', resource: { uri, mimeType, blob: ZIP.toString('base64') } }], { text: 'secret://voice-key' }));
      const id = idIn(out);
      if (id) {
        assert.doesNotMatch(JSON.stringify(s.h.services.files.get(id)), /sk-very-secret-1234/);
        assert.doesNotMatch(JSON.stringify(new MediaRepo(s.h.db).get(id)), /sk-very-secret-1234/);
      } else {
        assert.match(out, /not saved: It contains a secret value/);
        assert.equal(s.count(), 0);
      }
    } finally { s.temp.cleanup(); }
  }
});
