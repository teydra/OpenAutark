// The page of Moonwalk's panel on the PC (src/main/moon-page.ts) is one text put together from several sources.
// Owns: that its scripts are sound. One name declared twice and the whole panel stands there and does nothing.
// Never: how it behaves (test/ui/moonwalk-quick-window.test.mjs, in a real browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { moonPage } from '../../../src/main/moon-page.ts';

test('every script of the panel\'s page can run', () => {
  const scripts = [...moonPage().matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(([, code]) => code!);
  assert.ok(scripts.length);
  for (const code of scripts) assert.doesNotThrow(() => new vm.Script(code));
});
