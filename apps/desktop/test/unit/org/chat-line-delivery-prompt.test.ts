// 18.11.2026 (Konrad #190/#193, Noah): at least 26 rounds since 13.11. wrote their line to someone only in their thinking
// ("I write Lena: …") and never sent it. The standard and the chats skill give the reason: only what went out is a message;
// thinking reaches nobody and is not even in the run log. The skill is read with the Beta switch on and off, so it teaches
// no block of its own: which way holds stands in "How I work" (22.12.2026).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shippedHow } from '../context/standard-file.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (relative: string) => readFile(path.join(root, relative), 'utf8');

test('How I work: a line reaches a chat as a <chat> block, everything else is my working log', () => {
  // CEO 14.12.2026 (the short standard): one sentence says it; the chats skill carries the look back. CEO 19.12.2026: only
  // a block reaches anyone – nothing posts the text outside it.
  assert.match(shippedHow(), /A line reaches someone only as a `<chat to="ID">text<\/chat>` block/);
  assert.match(shippedHow(), /Everything else I write is my working log\./);
});

test('skill chats: the look back comes first in its paragraph, and thinking is named as not sent', async () => {
  const skill = await read('resources/skills/chats/SKILL.md');
  const at = skill.indexOf('Before a turn ends I look back: did every line I meant to send go out?');
  assert.ok(at > skill.indexOf('## When') && at < skill.indexOf('## How loud'), 'the paragraph stands under "When"');
  const paragraph = skill.slice(at, skill.indexOf('\n\n', at)).replace(/\s+/g, ' ');
  assert.ok(paragraph.startsWith('Before a turn ends I look back'), 'the look back opens the paragraph');
  assert.match(paragraph, /My thinking is not a message either\. It stays with me and is not in my run log\./);
  assert.match(paragraph, /A line I only worded there \("I write Lena: …"\) is not sent, and its reader is still waiting for me\./);
});

test('no skill teaches a <chat> block as the way to write: with Beta on nothing reads one', async () => {
  const dir = path.join(root, 'resources', 'skills');
  const pages = (await readdir(dir, { recursive: true })).filter((name) => name.endsWith('.md'));
  assert.ok(pages.length > 50, String(pages.length));
  for (const name of pages) assert.doesNotMatch(await readFile(path.join(dir, name), 'utf8'), /<chat to=/, name);
  const how = (await read('resources/skills/chats/SKILL.md')).split('## How a line goes out')[1]!;
  assert.match(how, /Where it names `chat\.send`, that call is\s+the only way\./);
  assert.match(how, /Where it names a `<chat>` block, the block in my text goes out by itself/);
});
