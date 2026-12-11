// 3.4.13, Sara's emulator run on 0.3.53: (1) a phone.wait keeps the phone's bubble – the phone only learns of the wait from its
// state reads, so they say so; a watch (phoneProbe alone) does not. (2) A split part's bubble names the part, not only the agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitForPhone, phoneProbe } from '../../../src/runtime/phone/wait.ts';
import type { PhoneState, PhoneStepOptions } from '../../../src/runtime/phone/driver.ts';
import { bubbleName, BUBBLE_NAME_MAX, phoneStep } from '../../../src/runtime/phone/step.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const ready: PhoneState = { serial: 'one', locked: false, interactive: true, biometric: false, front: { pkg: 'org.example.notes', title: 'Notes' } };
const clock = () => { let now = 0; return { now: () => now, sleep: async (ms: number) => { now += ms; }, deadline: () => new AbortController().signal }; };

test('phone.wait reads the phone with waiting set, so the bubble stays while the AI waits for the person', async () => {
  const seen: Array<PhoneStepOptions | undefined> = [];
  const result = await waitForPhone({
    async state(_serial, step) { seen.push(step); return ready; },
    async uiTree() { assert.fail('unlocked wait must not read the tree'); },
  }, undefined, { for: 'unlocked' }, { job: 'run' }, clock());
  assert.equal(result.met, true);
  assert.ok(seen.length > 0 && seen.every((step) => step?.waiting === true && step.job === 'run'));
});

test('a watch that polls the phone is no wait: it does not keep the bubble', async () => {
  const seen: Array<PhoneStepOptions | undefined> = [];
  const probe = phoneProbe({ async state(_s, step) { seen.push(step); return ready; }, async uiTree() { assert.fail('no tree'); } }, undefined, { for: 'unlocked' }, { job: 'run' });
  assert.ok('check' in probe);
  await probe.check(new AbortController().signal);
  assert.equal(seen[0]?.waiting, undefined);
});

test('a split part names its title in the bubble, a normal run only its agent', () => {
  assert.equal(bubbleName('Manager', undefined), 'Manager');
  assert.equal(bubbleName('Manager', 'Fix the cache'), 'Manager · Fix the cache');
  assert.equal(bubbleName(undefined, 'Fix the cache'), undefined);
  const long = bubbleName('Manager', 'A very long title that does not fit into the bubble at all')!;
  assert.ok(long.length <= BUBBLE_NAME_MAX && long.startsWith('Manager · A very long') && long.endsWith('…'), long);
  assert.equal(bubbleName('A name that is nearly the whole forty chars', 'Part'), 'A name that is nearly the whole forty chars', 'the agent keeps its name when no room is left');
});

test('phoneStep carries the part title from the split the call runs in', () => {
  const ctx = (split?: { title: string }) => ({
    agent: { id: 'agent_1', name: 'Manager' }, runId: 'run_1', signal: new AbortController().signal,
    services: {}, ...(split ? { split } : {}),
  }) as unknown as ToolContext;
  assert.equal(phoneStep(ctx()).by, 'Manager');
  assert.equal(phoneStep(ctx({ title: 'Fix the cache' })).by, 'Manager · Fix the cache');
});
