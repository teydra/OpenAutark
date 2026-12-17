// R83 I+J: an end-of-line comment must not change what a front matter value means. `always: true # note` stays a
// boolean (the skill stays in the always set), `metadata: # note` keeps its nested modes, and a hash inside a
// quoted value stays part of the value.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';
import { skillAlways, skillModes } from '../../../src/runtime/skills/skill-file.ts';

const data = (lines: string) => parseFrontMatter(`---\nname: billing\n${lines}\n---\n\nBilling steps`).data;

test('a trailing comment after always: true keeps the always-skill on', () => {
  assert.equal(skillAlways(data('metadata:\n  always: true # every turn')), true);
  assert.equal(skillAlways(data('metadata:\n  always: false # off')), false);
});

test('a comment on the metadata line keeps the nested modes', () => {
  assert.deepEqual(skillModes(data('metadata: # routing\n  modes: [sales, ops]')), ['sales', 'ops']);
});

test('quoted hashes and plain values stay as they were', () => {
  assert.equal(data('description: "VAT #2" # note').description, 'VAT #2');
  assert.equal(data("description: 'VAT #2'").description, 'VAT #2');
  assert.equal(data('title: Tax#2').title, 'Tax#2');
  assert.equal(data('title: Tax # note').title, 'Tax');
  assert.deepEqual(skillModes(data('metadata:\n  modes: [sales, ops]')), ['sales', 'ops']);
});
