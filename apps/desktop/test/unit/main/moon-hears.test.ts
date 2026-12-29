// Moonwalk's panel could not read what was said (main/moon-hears.ts): the app's window asks what to use, once for a run of tries, and only
// where nothing on this PC turns speech into text.
// Owns: these assertions. Never: a real panel, microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askToHear } from '../../../src/main/moon-hears.ts';

function rig(hears: string | undefined, fails = false) {
  const opened: unknown[] = [];
  let looks = 0;
  const deps = {
    rpc: { call: async (method: string) => { assert.equal(method, 'voice.localModels'); looks += 1; if (fails) throw new Error('gone'); return { hears }; } },
    open: (what: unknown) => { opened.push(what); },
  } as unknown as Parameters<typeof askToHear>[0];
  return { deps, opened, looks: () => looks };
}

test('nothing hears: the window asks once for a run of tries, and again after a pause', async () => {
  const { deps, opened, looks } = rig('missing');
  for (let at = 0; at < 60_000; at += 1_000) await askToHear(deps, at);
  assert.deepEqual(opened, [{ hear: true }]);
  assert.equal(looks(), 1);
  await askToHear(deps, 100_000);
  assert.equal(opened.length, 2);
});

test('something hears, it is off on purpose, or the PC gives no answer: nobody is asked', async () => {
  for (const { deps, opened } of [rig('ready'), rig('off'), rig(undefined), rig('missing', true)]) {
    await askToHear(deps, 0);
    assert.deepEqual(opened, []);
  }
});
