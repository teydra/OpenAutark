// Round 68 C + D: the role count sees real "## <name>" headings only – not ones inside a code fence, and an indented heading (up to three spaces) still counts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parsePattern } from '../../../src/runtime/patterns/format.ts';
import { RESOURCES } from '../store/helpers.ts';

const roles = (body: string) => parsePattern(`---\nname: Pair\n---\n${body}`).roles;

test('C: a heading inside a backtick or tilde fence is an example, not a role', () => {
  assert.equal(roles('## Lead\nExample:\n~~~md\n## Sample\n~~~'), 1);
  assert.equal(roles('## Lead\n```md\n## Sample\n```\n'), 1);
  assert.equal(roles('## Lead\n````\n```\n## Sample\n````\n'), 1);
  assert.equal(roles('## Lead\n```\n## A\n~~~\n## B\n```'), 1);
});

test('C: a real role after the closing fence counts, and a file with only the example is rejected', () => {
  assert.equal(roles('## Lead\n```md\n## Sample\n```\n## Editor'), 2);
  assert.throws(() => roles('Notes\n```md\n## Sample\n```'), /at least one/);
});

test('D: a heading indented by up to three spaces counts; four spaces is code', () => {
  assert.equal(roles('Notes.\n  ## Writer\nDrafts.\n## Editor'), 2);
  assert.equal(roles('Notes.\n   ## Writer'), 1);
  assert.throws(() => roles('Notes.\n    ## Writer'), /at least one/);
});

test('D: a heading needs its name on the same line, and the 30-role cap stays', () => {
  assert.throws(() => roles('##\nWriter'), /at least one/);
  assert.throws(() => roles('## \nWriter'), /at least one/);
  assert.equal(roles('## Lead\n##\nText'), 1);
  assert.equal(roles(Array.from({ length: 40 }, (_, i) => `## R${i}`).join('\n')), 30);
});

test('all built-in patterns keep their role count', () => {
  const dir = path.join(RESOURCES, 'patterns');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.equal(parsePattern(text).roles, text.match(/^## \S.*$/gm)?.length, file);
  }
});
