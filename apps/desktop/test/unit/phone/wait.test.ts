import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { phoneProbe, waitForPhone } from '../../../src/runtime/phone/wait.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { PhoneState, PhoneStepOptions, PhoneTree } from '../../../src/runtime/phone/driver.ts';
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

// Android lists the topmost window first; `state` names the app below a video's small window, so the first root is another app's.
test('text and gone are judged for the app in front although a small window lies above it', async () => {
  const [app] = tree().nodes;
  const small = { ...app, pkg: 'org.example.video', text: 'Playing' };
  const both = [small, { ...app, index: 1 }, { ...app, index: 2, depth: 1, parent: 1, text: 'Saved' }];
  const met = async (nodes: PhoneTree['nodes'], wait: { for: 'text' | 'gone'; value: string }) => {
    const driver = { async state() { return ready; }, async uiTree() { return tree({ nodes }); } };
    return (await waitForPhone(driver, 'one', { ...wait, timeoutS: 5 }, {}, fakeClock())).met;
  };
  assert.equal(await met(both, { for: 'text', value: 'saved' }), true);
  assert.equal(await met(both, { for: 'gone', value: 'loading' }), true);
  assert.equal(await met(both, { for: 'gone', value: 'saved' }), false);
  // the app in front was not read at all, or stands only inside another app's window: nothing is proven
  assert.equal(await met([small], { for: 'gone', value: 'saved' }), false);
  assert.equal(await met([small, { ...app, index: 1, depth: 1, parent: 0 }], { for: 'gone', value: 'saved' }), false);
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

test('phone.say answers held without a ✓, so the registry skips its waitFor; after ✓ it answers plainly', async () => {
  let answer = 'no';
  const driver = { async say() { return { serial: 'one', answer }; } };
  const ctx = { status() {} } as unknown as ToolContext;
  const say = phoneTools(driver as never).find((tool) => tool.name === 'phone.say')!;
  const args = { text: 'Please continue on your phone', ask: true };
  for (const unanswered of ['no', 'none', 'Later']) {
    answer = unanswered;
    assert.equal(((await say.run(args, ctx)).structured as { held?: boolean } | undefined)?.held, true, unanswered);
  }
  answer = 'yes';
  assert.equal(((await say.run(args, ctx)).structured as { held?: boolean } | undefined)?.held, undefined);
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

// 3.4.13: a phone.wait keeps the phone's bubble – the phone only learns of the wait from its state reads, so they say so; a watch (phoneProbe alone) does not.
test('phone.wait reads the phone with waiting set, so the bubble stays while the AI waits for the person', async () => {
  const seen: Array<PhoneStepOptions | undefined> = [];
  const result = await waitForPhone({
    async state(_serial, step) { seen.push(step); return ready; },
    async uiTree() { assert.fail('unlocked wait must not read the tree'); },
  }, undefined, { for: 'unlocked' }, { job: 'run' }, fakeClock());
  assert.equal(result.met, true);
  assert.ok(seen.length > 0 && seen.every((step) => step?.waiting === true && step.job === 'run'));
});

test('a watch that polls the phone is no wait: it does not keep the bubble, and the person\'s line does not end it', async () => {
  const seen: Array<PhoneStepOptions | undefined> = [];
  const probe = phoneProbe({ async state(_s, step) { seen.push(step); return { ...ready, wrote: true }; }, async uiTree() { assert.fail('no tree'); } }, undefined, { for: 'app', value: 'nothing' }, { job: 'run' });
  assert.ok('check' in probe);
  assert.equal(await probe.check(new AbortController().signal), undefined);
  assert.equal(seen[0]?.waiting, undefined);
});
