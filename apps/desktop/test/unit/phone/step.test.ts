// 3.4.13: a split part's bubble names the part, not only the agent; one rule cuts the name (bubbleName), the driver passes it on.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bubbleName, BUBBLE_NAME_MAX, phoneStep } from '../../../src/runtime/phone/step.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

test('a split part names its title in the bubble, a normal run only its agent', () => {
  assert.equal(bubbleName('Manager', undefined), 'Manager');
  assert.equal(bubbleName('Manager', '  '), 'Manager');
  assert.equal(bubbleName('Manager', 'Fix the cache'), 'Manager · Fix the cache');
  assert.equal(bubbleName('Manager\n  Two', 'Fix\n the   cache'), 'Manager Two · Fix the cache', 'blanks collapse');
  assert.equal(bubbleName(undefined, 'Fix the cache'), undefined);
  assert.equal(bubbleName('  ', 'Fix the cache'), undefined);
  const long = bubbleName('Manager', 'A very long title that does not fit into the bubble at all')!;
  assert.ok(long.length <= BUBBLE_NAME_MAX && long.startsWith('Manager · A very long') && long.endsWith('…'), long);
  assert.equal(bubbleName('A name that is nearly the whole forty chars', 'Part'), 'A name that is nearly the whole forty c…', 'a name longer than the bubble is cut by the same rule');
  assert.equal(bubbleName('A name that is nearly 36 chars long', 'Part'), 'A name that is nearly 36 chars long', 'the agent keeps its name when no room is left for the title');
});

test('phoneStep carries the part title from the split the call runs in', () => {
  const ctx = (split?: { title: string }) => ({
    agent: { id: 'agent_1', name: 'Manager' }, runId: 'run_1', signal: new AbortController().signal,
    services: {}, ...(split ? { split } : {}),
  }) as unknown as ToolContext;
  assert.equal(phoneStep(ctx()).by, 'Manager');
  assert.equal(phoneStep(ctx({ title: 'Fix the cache' })).by, 'Manager · Fix the cache');
});
