// Round 65 G+J: a declared charset decodes the body (Windows-1252 euro sign and umlaut), and the clipped answer ends at a whole character.
// Owns: these assertions only. Never: network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webTools } from '../../../src/runtime/tools/builtin/web.ts';

const ctx = { agent: { id: 'probe' }, services: {}, signal: new AbortController().signal } as never;

async function read(body: Uint8Array | string, type: string, maxChars = 1000): Promise<string> {
  const tool = webTools({ fetch: async () => new Response(body as BodyInit, { headers: { 'content-type': type } }) }).find((t) => t.name === 'web.fetch')!;
  const result = await tool.run({ url: 'https://sample.test/notice', maxChars }, ctx);
  assert.ok(!result.isError, result.content[0].type === 'text' ? result.content[0].text : '');
  return (result.content[0] as { text: string }).text.split('\n').slice(1).join('\n');
}

test('G: a declared windows-1252 body keeps its euro sign and umlaut', async () => {
  const bytes = Buffer.from('Köln: 30 \x80', 'latin1');
  assert.equal(await read(bytes, 'text/plain; charset=windows-1252'), 'Köln: 30 €');
});

test('G: a quoted or upper-case label works; an unknown label and a missing one fall back to UTF-8', async () => {
  const latin = Buffer.from('Köln', 'latin1');
  assert.equal(await read(latin, 'text/html; charset="ISO-8859-1"'), 'Köln');
  assert.equal(await read(latin, "text/plain; CHARSET='Windows-1252'"), 'Köln');
  assert.equal(await read(Buffer.from('Köln', 'utf8'), 'text/plain; charset=nonsense-9'), 'Köln');
  assert.equal(await read(Buffer.from('Köln €', 'utf8'), 'text/plain'), 'Köln €');
});
