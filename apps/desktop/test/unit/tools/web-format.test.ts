// Round 65 A+B: bodyText chooses the format – XML keeps its character data (an RSS CDATA description is the text), an explicit
// text/plain stays as written (a "<NUMBER>" template is not a tag), HTML is extracted as before, an absent type is guessed.
// Owns: these assertions only. Never: network (a scripted fetch).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bodyText, readPageFor, webTools } from '../../../src/runtime/tools/builtin/web.ts';

const rss = (text: string) => `<rss><channel><item><description><![CDATA[${text}]]></description></item></channel></rss>`;
const signal = new AbortController().signal;
const serve = (body: string, type?: string) => async () => new Response(body, type ? { headers: { 'content-type': type } } : {});
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

test('A: a page watch sees an RSS description change inside CDATA', async () => {
  const url = 'https://sample.test/feed';
  const before = await readPageFor(undefined, 'a', url, signal, serve(rss('Train 18:20'), 'application/rss+xml'));
  const after = await readPageFor(undefined, 'a', url, signal, serve(rss('Train cancelled'), 'application/rss+xml'));
  assert.notEqual(before, after);
  assert.equal(flat(after), 'Train cancelled');
});

test('A: several items, escaped characters and CDATA with markup stay literal text', () => {
  const feed = '<rss><item><title>A &amp; B</title><description><![CDATA[Fare < 10 & <b>bold</b>]]></description></item><item><title>Two</title></item></rss>';
  assert.equal(flat(bodyText(feed, 'text/xml')), 'A & B Fare < 10 & <b>bold</b> Two');
});

test('B: explicit text/plain is returned as written, template brackets and addresses included', async () => {
  const source = '<REQUIRED> invoice <NUMBER>\nSend to <sales@example.test>';
  assert.equal(bodyText(source, 'text/plain; charset=utf-8'), source);
  const tool = webTools({ fetch: serve(source, 'text/plain; charset=utf-8') }).find((t) => t.name === 'web.fetch')!;
  const result = await tool.run({ url: 'https://sample.test/t', maxChars: 1000 }, { agent: { id: 'a' }, services: {}, signal } as never);
  assert.equal(result.content[0].type === 'text' && result.content[0].text.split('\n').slice(1).join('\n'), source);
});

test('B: HTML is still extracted, and an absent type is guessed from the first character', () => {
  assert.equal(bodyText('<h1>Plan</h1><p>Hello</p>', 'text/html'), '# Plan\nHello');
  assert.equal(bodyText('<p>Hello</p>', ''), 'Hello');
  assert.equal(bodyText('plain words', ''), 'plain words');
  assert.equal(bodyText('{"n":42}', 'application/json'), '{"n":42}');
});
