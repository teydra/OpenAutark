import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { waitForPhone } from '../../../src/runtime/phone/wait.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { PhoneState, PhoneTree } from '../../../src/runtime/phone/driver.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const ready: PhoneState = { serial: 'one', locked: false, interactive: true, biometric: false, front: { pkg: 'org.example.notes', title: 'Notes' } };
const tree = (overrides: Partial<PhoneTree> = {}): PhoneTree => ({
  serial: 'one', text: 'not for tool output', count: 1, truncated: false,
  nodes: [{ index: 0, depth: 0, parent: -1, pkg: 'org.example.notes', text: 'Ready' }], ...overrides,
});

function fakeClock() {
  let now = 0;
  return { now: () => now, sleep: async (ms: number) => { now += ms; }, deadline: () => new AbortController().signal };
}

test('wait pins a phone after the first sample; off, locked and biometric are not unlocked', async () => {
  const calls: unknown[] = [];
  const samples = [{ ...ready, interactive: false }, { ...ready, locked: true }, { ...ready, biometric: true }, ready];
  const result = await waitForPhone({
    async state(serial, _step, aside) { calls.push([serial, aside]); return samples.shift()!; },
    async uiTree() { assert.fail('unlocked wait must not read the tree'); },
  }, undefined, { for: 'unlocked' }, {}, fakeClock());
  assert.deepEqual(result, { met: true, afterMs: 2100, state: ready });
  assert.deepEqual(calls, [[undefined, true], ['one', true], ['one', true], ['one', true]]);
});

test('app wait matches the exact name or package, not a prefix', async () => {
  const driver = { async state() { return ready; }, async uiTree() { assert.fail('app waits use state only'); } };
  assert.equal((await waitForPhone(driver, 'one', { for: 'app', value: 'Notes' }, {}, fakeClock())).met, true);
  assert.equal((await waitForPhone(driver, 'one', { for: 'app', value: 'org.example.notes' }, {}, fakeClock())).met, true);
  const miss = await waitForPhone(driver, 'one', { for: 'app', value: 'note', timeoutS: 5 }, {}, fakeClock());
  assert.deepEqual(miss, { met: false, afterMs: 5000, state: ready });
});

test('gone ignores failed, empty, changed and truncated observations', async () => {
  const reads = [undefined, tree({ nodes: [] }), tree({ nodes: [{ ...tree().nodes[0], pkg: 'other' }] }), tree({ truncated: true }), tree(), tree()];
  const result = await waitForPhone({
    async state() { return ready; },
    async uiTree(_serial, step) {
      assert.equal(step?.passive, true);
      const next = reads.shift();
      if (!next) throw new WorkforceError('timeout', 'not idle');
      return next;
    },
  }, undefined, { for: 'gone', value: 'missing' }, {}, fakeClock());
  assert.equal(result.met, true);
  assert.equal(result.afterMs, 4000);
});

test('wait cannot match password fields and never returns a screen tree to the caller', async () => {
  const driver = { async state() { return ready; }, async uiTree() { return tree(); } };
  const ctx = { status() {} } as unknown as ToolContext;
  const tool = phoneTools(driver as never).find((tool) => tool.name === 'phone.wait')!;
  const out = await tool.run({ for: 'text', value: 'ready' }, ctx);
  assert.equal((out.structured as { met: boolean }).met, true);
  assert.doesNotMatch(JSON.stringify(out), /not for tool output|Ready|org\.example/);
  const password = { ...driver, async uiTree() { return tree({ nodes: [{ ...tree().nodes[0], password: true }] }); } };
  assert.equal((await waitForPhone(password, 'one', { for: 'text', value: 'ready', timeoutS: 5 }, {}, fakeClock())).met, false);
});

test('cancel interrupts a read that never returns', async () => {
  const cancel = new AbortController();
  const stopped = new Error('test stopped');
  const driver = {
    async state(): Promise<PhoneState> { queueMicrotask(() => cancel.abort(stopped)); return new Promise(() => {}); },
    async uiTree() { assert.fail('cancelled'); },
  };
  await assert.rejects(waitForPhone(driver, 'one', { for: 'unlocked' }, { signal: cancel.signal }, fakeClock()), (error) => error === stopped);
});

test('phone.say waits on the phone that received the line and only after yes when asking', async () => {
  let answer = 'no';
  const calls: string[] = [];
  const driver = {
    async say() { calls.push('say'); return { serial: 'one', answer }; },
    async state(serial: string) { calls.push(serial); return ready; },
  };
  const ctx = { status() {} } as unknown as ToolContext;
  const say = phoneTools(driver as never).find((tool) => tool.name === 'phone.say')!;
  const args = { text: 'Please continue on your phone', ask: true, waitFor: { for: 'unlocked' } };
  await say.run(args, ctx);
  assert.deepEqual(calls, ['say']);
  answer = 'yes';
  const out = await say.run(args, ctx);
  assert.deepEqual(calls, ['say', 'say', 'one']);
  assert.equal((out.structured as { met: boolean }).met, true);
});

test('the authenticator handoff waits past a locked phone and the wrong app without reading screen text', async () => {
  const authenticator = { ...ready, front: { pkg: 'org.example.authenticator' } };
  const observations = [{ ...authenticator, locked: true }, ready, { ...authenticator, biometric: true }, authenticator];
  const result = await waitForPhone({
    async state() { return observations.shift()!; },
    async uiTree() { assert.fail('the app wait never reads codes or other screen text'); },
  }, 'one', { for: 'app', value: 'org.example.authenticator' }, {}, fakeClock());
  assert.equal(result.met, true);
  assert.equal(result.afterMs, 2100);
});
