import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEntry } from '../../../src/runtime/knowledge/memory-tree.ts';

const title = (raw: string, rel = 'company/rules.md') => parseEntry(rel, raw, 1_000_000).title;

test('a heading inside a backtick or tilde fence is no title', () => {
  assert.equal(title('```sh\n# Billing\n```\n\n# Setup\n'), 'Setup');
  assert.equal(title('~~~\n# Billing\n~~~\n# Setup\n'), 'Setup');
  assert.equal(title('````\n```\n# Billing\n````\n# Setup\n'), 'Setup');
});

test('the first heading of any level names a file without metadata', () => {
  assert.equal(title('Intro\n\n## Dispatch\n\n# Later\n'), 'Dispatch');
  assert.equal(title('###### Deep ##\n'), 'Deep');
});

test('#123 and fenced-only files are no heading; metadata titles win', () => {
  assert.equal(title('#123 is an issue\n'), 'rules');
  assert.equal(title('```\n# Billing\n```\n'), 'rules');
  assert.equal(title('---\ntitle: Own\n---\n\n# Setup\n'), 'Own');
});
