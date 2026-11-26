// The YAML subset the team patterns still use for their front matter (runtime/importers/yaml-lite.ts). The importers
// themselves are gone – the AI reads an existing agent system (skill import-agent-system) and hires with agents.create.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseYaml, frontMatter } from '../../../src/runtime/importers/yaml-lite.ts';

test('the YAML subset reads nested maps, block scalars, flow and block lists and comments', () => {
  const { value, skipped } = parseYaml('a: 1 # note\nb: >\n  folded\n  text\nc: |\n  line 1\n  line 2\nd: [x, "y, z"]\ne:\n  - one\n  - two\nf:\n  g: "q\\"uote"\n');
  assert.equal(skipped, 0);
  assert.deepEqual(value, { a: '1', b: 'folded text', c: 'line 1\nline 2', d: ['x', 'y, z'], e: ['one', 'two'], f: { g: 'q"uote' } });
  assert.equal(frontMatter('no front matter'), undefined);
  assert.equal(frontMatter('---\nname: x\n---\nbody')?.body, 'body');
});
