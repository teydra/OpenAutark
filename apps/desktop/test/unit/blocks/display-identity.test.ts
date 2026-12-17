// Round 80 G+H: what a block shows keeps its identity.
// G: tabs inside a tab are rejected, so the tab shows a warning callout instead of going blank.
// H: ids without an ASCII letter or digit (東京, 大阪) stay distinct and stable instead of all becoming "block".
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateBlock } from '../../../src/shared/blocks/validate.ts';

function tabBlock(inner: unknown): Record<string, unknown> {
  const result = validateBlock({ type: 'tabs', tabs: [{ label: 'Plan', blocks: [inner] }] });
  assert.ok(result.ok);
  return (result.block.tabs as Array<{ blocks: Array<Record<string, unknown>> }>)[0]!.blocks[0]!;
}

test('G: a nested tabs block becomes a warning callout, not a tabs block the renderer drops', () => {
  const nested = tabBlock({ type: 'tabs', tabs: [{ label: 'Risk', blocks: [{ type: 'callout', text: 'No backup' }] }] });
  assert.equal(nested.type, 'callout');
  assert.equal(nested.tone, 'warning');
  assert.match(String(nested.text), /tabs cannot be nested inside tabs/);
});

test('G: display children still work and a nested ask keeps its warning', () => {
  const callout = tabBlock({ type: 'callout', text: 'OK' });
  assert.equal(callout.type, 'callout');
  assert.equal(callout.text, 'OK');
  const ask = tabBlock({ type: 'choice', question: 'Go?', options: ['Yes', 'No'] });
  assert.equal(ask.type, 'callout');
  assert.equal(ask.tone, 'warning');
  assert.ok(validateBlock({ type: 'tabs', tabs: [{ label: 'A', blocks: [{ type: 'callout', text: 'x' }] }] }).ok);
});

function idOf(id: string): string | undefined {
  const result = validateBlock({ type: 'progress', label: 'Report', id });
  assert.ok(result.ok);
  return result.block.id as string | undefined;
}

test('H: ids without an ASCII slug get distinct, stable identities', () => {
  const tokyo = idOf('東京');
  const osaka = idOf('大阪');
  assert.ok(tokyo && osaka);
  assert.notEqual(tokyo, osaka);
  assert.equal(idOf('東京'), tokyo);
  assert.match(tokyo, /^[a-z0-9_-]+$/);
});

test('H: ASCII ids keep their slug, so "Render Video #1" still updates "render-video-1"', () => {
  assert.equal(idOf('Render Video #1'), 'render-video-1');
  assert.equal(idOf('render-video-1'), 'render-video-1');
  assert.equal(idOf('Plan 東京'), 'plan');
});
