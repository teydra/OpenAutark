// The work view's line without a helper (28.12.2026): the kind of work in plain words, never a tool, file, path or command.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemStep, plainOf } from '../../../src/runtime/chat/live.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import { plainSentence } from '../../../src/shared/text/plain-step.ts';

const call = (name: string, args: unknown, data: object = {}) => ({ kind: 'tool_call', name, data: { args: JSON.stringify(args), ...data } }) as unknown as RunItem;

test('a step reads in plain words, whatever the tool is called', () => {
  const cases: Array<[RunItem, string]> = [
    [call('Bash', { command: 'git status --short' }), 'Working on the PC'],
    [call('Read', { file_path: 'C:/x/src/ui/form.tsx' }), 'Looking through files'],
    [call('Grep', { pattern: 'liveBar', path: 'src' }), 'Looking through files'],
    [call('apply_patch', {}), 'Changing files'],
    [call('compact', { handover: 'x' }, { own: true }), 'Working'],
    [call('mcp__github__create_issue', {}), 'Working in a connected app'],
    [call('agents.split', { parts: [{}, {}] }, { own: true }), 'Handing out work'],
    [call('some_new.tool_name', {}), 'Working'],
  ];
  for (const [item, words] of cases) assert.equal(plainOf(item), words, JSON.stringify(itemStep(item)));
});

test("a call's own sentence for the person comes first, unless something technical stands in it", () => {
  assert.equal(plainOf(call('shell.exec', { command: 'npm test', why: 'Runs the tests of the login page' }, { own: true })), 'Runs the tests of the login page');
  assert.equal(plainOf(call('shell.exec', { command: 'npm test', why: 'Runs login.test.ts' }, { own: true })), 'Working on the PC');
});

test("an agent's sentence stays when it is plain; code, paths and ids do not reach the line", () => {
  assert.equal(plainSentence('now I compare the two offers.'), 'Now I compare the two offers');
  for (const said of ['Now I edit src/ui/form.tsx', 'Calling agents.split', 'Set workNote', 'Merged a2d821edbc2', 'Run it with --watch', 'Reading run_items', '']) assert.equal(plainSentence(said), undefined, said);
  assert.equal(plainOf({ kind: 'reasoning', data: { summary: '**Considering split_tell**' } } as unknown as RunItem), 'Thinking');
});
