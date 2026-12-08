// A file link in an app's answer (apps/result-files.ts keepFiles): it is downloaded and keeps its link line, a page link
// is not fetched, a failed download keeps the link and says so, and the real public fetch refuses a private address.
// Owns: these assertions. Never: a real server or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepFiles } from '../../../src/runtime/apps/result-files.ts';
import type { McpCallResult } from '../../../src/runtime/apps/types.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';
import { mediaSetup } from '../media/setup.ts';

const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(61, 1)]);

function setup() {
  const s = mediaSetup();
  const ctx: ToolContext = { agent: agent('ag_ada', 'Ada'), runId: 'run_1', mode: 'general', conversationId: s.chat.id, services: s.h.services, signal: new AbortController().signal, status() {} };
  const count = () => s.h.db.get<{ n: number }>('SELECT count(*) AS n FROM files')!.n;
  return { ...s, ctx, count };
}
const textOf = (result: McpCallResult) => result.content.map((part) => (part.type === 'text' ? part.text : `<${part.type}>`)).join('\n');

test('a file link is downloaded and keeps its link; a page link is not fetched; a failed download keeps the link', async () => {
  const s = setup();
  try {
    const fetched: string[] = [];
    const result = await keepFiles({ content: [
      { type: 'resource_link', uri: 'https://cdn.example.com/a/speech.mp3?sig=abc', name: 'speech' },
      { type: 'resource_link', uri: 'https://example.com/page', name: 'page', mimeType: 'text/html' },
      { type: 'resource_link', uri: 'https://cdn.example.com/gone.wav', name: 'gone' },
    ] }, s.ctx, 'Voice', new Map(), async (url) => {
      fetched.push(url.href);
      if (url.pathname === '/gone.wav') throw new Error('Download returned HTTP 404.');
      return MP3;
    });
    assert.deepEqual(fetched, ['https://cdn.example.com/a/speech.mp3?sig=abc', 'https://cdn.example.com/gone.wav']);
    assert.deepEqual(result.content.map((part) => part.type), ['resource_link', 'text', 'resource_link', 'resource_link', 'text']);
    const id = /fileId ([a-f0-9]{64})/.exec(textOf(result))?.[1] ?? '';
    assert.equal(s.h.services.files.get(id)?.name, 'speech.mp3');
    assert.match(textOf(result), /was not saved, so only its link is here .*Download returned HTTP 404\./);
  } finally { s.temp.cleanup(); }
});

test('the real fetch refuses a private address, so only the link stays', async () => {
  const s = setup();
  try {
    const result = await keepFiles({ content: [{ type: 'resource_link', uri: 'https://127.0.0.1/x.mp3' }] }, s.ctx, 'Voice', new Map());
    assert.match(textOf(result), /not saved.*Use a public HTTPS URL/);
    assert.equal(s.count(), 0);
  } finally { s.temp.cleanup(); }
});

test('a filled secret in a link is not fetched, but an ordinary signed URL is', async () => {
  const s = setup();
  try {
    const fetched: string[] = [];
    await keepFiles({ content: [
      { type: 'resource_link', uri: 'https://cdn.example.com/a.mp3?key=secret-value' },
      { type: 'resource_link', uri: 'https://cdn.example.com/b.mp3?sig=ordinary' },
    ] }, s.ctx, 'Voice', new Map([['key', 'secret-value']]), async (url) => { fetched.push(url.href); return MP3; });
    assert.deepEqual(fetched, ['https://cdn.example.com/b.mp3?sig=ordinary']);
    assert.equal(s.count(), 1);
  } finally { s.temp.cleanup(); }
});

test('a policy change during download prevents storing and linking', async () => {
  const s = setup();
  try {
    let allowed = true;
    const result = await keepFiles({ content: [{ type: 'resource_link', uri: 'https://cdn.example.com/a.mp3' }] }, s.ctx, 'Voice', new Map(), async () => { allowed = false; return MP3; }, () => allowed);
    assert.match(textOf(result), /Result policy changed/);
    assert.equal(s.count(), 0);
  } finally { s.temp.cleanup(); }
});
