// Round 78 G+H: a tab close or switch that fails is reported and leaves the working tab where it was.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HiddenFields } from '../../../src/shared/secrets/hidden-fields.ts';
import { BrowserService } from '../../../src/runtime/browser/service.ts';

async function rig(fail: 'close' | 'switch' | 'none', goneOnFail = false) {
  const make = (id: string) => ({
    id, closed: false,
    isClosed() { return this.closed; },
    url: () => `https://example.test/${id}`,
    title: async () => id,
    async close() { if (fail === 'close') { this.closed = goneOnFail; throw new Error('driver: close failed'); } this.closed = true; },
    async bringToFront() { if (fail === 'switch') throw new Error('driver: switch failed'); },
  });
  const a = make('t1');
  const b = make('t2');
  const session = { active: a, downloads: [], context: { pages: () => [a, b] }, ids: new WeakMap([[a, 't1'], [b, 't2']]), hidden: new HiddenFields() };
  const service = new BrowserService({} as never);
  (service as any).pool.session = async () => session;
  const run = async (input?: { close?: string; activate?: string }) => {
    let error: Error | undefined;
    try { await service.tabs('demo', input); } catch (e) { error = e as Error; }
    const list = await service.tabs('demo');
    return { error, current: list.tabs.find((t) => t.active)?.tab, count: list.tabs.length };
  };
  return { run };
}

test('a close that fails is reported and the working tab stays', async () => {
  const { run } = await rig('close');
  const out = await run({ close: 't1' });
  assert.ok(out.error);
  assert.doesNotMatch(out.error.message, /driver/);
  assert.equal(out.current, 't1');
  assert.equal(out.count, 2);
});

test('a close that fails does not go on to the requested activation', async () => {
  const { run } = await rig('close');
  const out = await run({ close: 't1', activate: 't2' });
  assert.ok(out.error);
  assert.equal(out.current, 't1');
});

test('a close that rejects for a tab that is gone counts as closed', async () => {
  const { run } = await rig('close', true);
  const out = await run({ close: 't1' });
  assert.equal(out.error, undefined);
  assert.equal(out.current, 't2');
  assert.equal(out.count, 1);
});

test('a switch that fails is reported and the working tab stays', async () => {
  const { run } = await rig('switch');
  const out = await run({ activate: 't2' });
  assert.ok(out.error);
  assert.doesNotMatch(out.error.message, /driver/);
  assert.equal(out.current, 't1');
  assert.equal(out.count, 2);
});

test('a close and a switch that work still work; a list call changes nothing', async () => {
  const closed = await (await rig('none')).run({ close: 't1' });
  assert.equal(closed.error, undefined);
  assert.equal(closed.current, 't2');
  assert.equal(closed.count, 1);
  const switched = await (await rig('none')).run({ activate: 't2' });
  assert.equal(switched.error, undefined);
  assert.equal(switched.current, 't2');
  const listed = await (await rig('none')).run();
  assert.equal(listed.current, 't1');
});
