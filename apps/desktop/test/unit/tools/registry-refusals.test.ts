// Round 82 E+F – tools.call refusals and the failure counter (registry.ts):
// - E: the company tools.call is given is part of which call failed: three failed lookups in three companies are three
//   different calls, three in one company still warn;
// - F: a tools.call refused before its target runs (a misspelled tool) counts too, keeps its own error, and counts once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';

const NOTE = 'change the approach';
const BOUNDED = { timeout: 10_000 };

function rig() {
  const services: Record<string, unknown> = { modes: { get: () => ({ key: 'manager' }) }, secrets: { redact: (s: string) => s }, db: { all: () => [] }, runs: { item: () => ({ id: 'stub' }) } };
  const registry = new Registry({ services: () => services as never });
  services.tools = registry;
  registry.register({ name: 'files.read', description: 'Read', inputSchema: { type: 'object' }, run: () => { throw Error('must not run'); } } as never);
  const base = { runId: 'probe', mode: 'manager', agent: { id: 'ada' } } as never;
  /** Each call is refused; the answers are what the agent reads. */
  return async (args: unknown[]) => {
    const answers: string[] = [];
    for (const [i, one] of args.entries()) {
      const out = await registry.call('tools.call', one, base, String(i + 1));
      assert.equal(out.isError, true);
      answers.push(out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'));
    }
    return answers;
  };
}

test('three failed lookups in three companies are not one repeated call; three in one company are', BOUNDED, async () => {
  const other = (company: string) => ({ name: 'files.read', args: { path: 'report' }, company });
  const apart = await rig()(['North', 'West', 'South'].map(other));
  assert.ok(!apart.at(-1)!.includes(NOTE));
  const same = await rig()(Array(3).fill(other('North')));
  assert.ok(same.at(-1)!.includes(NOTE));
});

test('a misspelled tool through tools.call is counted: the third try warns, the first two keep the original error', BOUNDED, async () => {
  const typo = { name: 'files.reed', args: { path: 'report' } };
  const [one, two, three] = await rig()(Array(3).fill(typo));
  assert.match(one, /^Unknown tool "files\.reed"\. Closest: files\.read/);
  assert.equal(two, one);
  assert.ok(three.startsWith(one) && three.endsWith('This exact call failed 3 times; change the approach.'), 'the original error first, the warning once');
});
