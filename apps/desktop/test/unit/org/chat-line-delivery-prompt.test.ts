// 18.11.2026 (Konrad #190/#193, Noah): at least 26 rounds since 13.11. wrote their line to someone only in their thinking
// ("I write Lena: …") and never sent a <chat> block. The standard and the chats skill now give the reason: a line exists
// once it stands as a block in the visible text; thinking reaches nobody and is not even in the run log.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { standardFile } from '../context/standard-file.ts'; // KI-Texte 02.12.2026: the one standard, read for a kind

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (relative: string) => readFile(path.join(root, relative), 'utf8');

for (const kind of ['agent', 'manager'] as const) {
  test(`the standard for one who ${kind === 'manager' ? 'leads' : 'does not lead'}: a line to someone exists only as a <chat> block in the answer text`, async () => {
    const text = standardFile(kind);
    // CEO 14.12.2026 (the short standard): one sentence says it; the chats skill carries the look back.
    assert.match(text, /A line reaches someone only as a `<chat to="ID">text<\/chat>` block \(ID as shown\)/);
    assert.match(text, /Everything else I write is my run log\./);
    assert.doesNotMatch(text, /What I write is my thinking and stays in my run log/);
  });
}

test('skill chats: the look back comes first in its paragraph, and thinking is named as not sent', async () => {
  const skill = await read('resources/skills/chats/SKILL.md');
  const at = skill.indexOf('Before a turn ends I look back: is every line I meant to send a block?');
  assert.ok(at > skill.indexOf('## When') && at < skill.indexOf('## How loud'), 'the paragraph stands under "When"');
  const paragraph = skill.slice(at, skill.indexOf('\n\n', at)).replace(/\s+/g, ' ');
  assert.ok(paragraph.startsWith('Before a turn ends I look back'), 'the look back opens the paragraph');
  assert.match(paragraph, /My thinking is not a message either\. It stays with me and is not in my run log\./);
  assert.match(paragraph, /nothing has been sent; the line exists once it stands as a block in my visible text/);
});
