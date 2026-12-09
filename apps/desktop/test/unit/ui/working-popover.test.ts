// The chat's live texts as data (chat/live-text.ts modelLine, doingText): a live run's "model · effort" comes from the
// running run's live values, before that from the message's meta, never invented; what it does reads the same
// everywhere – its step before its note, a bare tool name as what the agent does, a context fold's as "Folding its
// context". Plus the wiring the window relies on (20.11.2026): the header's live line is a button for everyone that
// opens the lines of the live bar above the composer – the one place with steps, Stop and task.
// Owns: these assertions only. Never: renders or reads the store.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFORT_LABEL, FOLD_TEXT, doingOf, doingText, modelLine } from '../../../src/ui/chat/live-text.ts';

test('modelLine: the activity\'s display name and effort; a bare id without a name; the message meta before the activity knows', () => {
  assert.equal(modelLine({ model: 'claude:claude-opus-5-5', modelName: 'Claude Opus 5.5', effort: 'xhigh' }), 'Opus 5.5 · Very high');
  assert.equal(modelLine({ model: 'codex:gpt-6.1-sol', effort: 'medium' }), 'gpt-6.1-sol · Medium', 'no display name: the id without its provider');
  assert.equal(modelLine({ modelName: 'Local Qwen' }), 'Local Qwen', 'no effort: the name alone');
  assert.equal(modelLine({}, { model: 'GPT-6.1 Sol', effort: 'high' }), 'GPT-6.1 Sol · High', 'the streaming message meta while routing');
  assert.equal(modelLine({ modelName: 'Claude Sonnet 5', effort: 'low' }, { model: 'Claude Opus 5.5', effort: 'high' }), 'Sonnet 5 · Low', 'after a failover the activity wins over the first meta');
  assert.equal(modelLine({}, { model: 'GPT-6.1 Sol', effort: 'turbo' }), 'GPT-6.1 Sol', 'an unknown effort word is not shown');
  assert.equal(modelLine(undefined), '', 'routing: an empty slot');
  assert.equal(modelLine({}, { model: 42 }), '');
  assert.deepEqual(Object.keys(EFFORT_LABEL), ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
});

test('doingText: the one text for what a running run does – its step before its note, in words, upper case first, else "Working"', () => {
  assert.equal(doingText({ note: 'bash' }), 'Running a command');
  assert.equal(doingText({ note: 'waiting for approval' }), 'Waiting for approval');
  assert.equal(doingText({ note: 'cutting intro' }), 'Cutting intro');
  assert.equal(doingText({ note: 'bash', step: 'Reading a.pdf' }), 'Reading a.pdf', 'its step before its note');
  assert.equal(doingText({ note: '' }), 'Working');
  assert.equal(doingText({ note: '   ' }), 'Working');
  assert.equal(doingText({}), 'Working');
});

const source = (file: string, dir = 'chat') => readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui', dir, file), 'utf8');

test('22.11.2026: a context fold says "Folding its context" instead of its step – in the bar\'s line and the header\'s line', () => {
  assert.equal(doingOf({ step: 'Reading a.pdf', note: 'bash', fold: true }), FOLD_TEXT);
  assert.equal(doingOf({ step: 'Reading a.pdf', note: 'bash' }), 'Reading a.pdf');
  assert.equal(doingOf({ note: 'bash' }), 'bash');
  assert.equal(doingText({ step: 'Reading a.pdf', note: 'bash', fold: true }), 'Folding its context');
  assert.match(source('LiveBar.tsx'), /const text = lineText\(run\);/, 'the bar\'s line reads it too (live-text.ts lineText → doingText)');
  assert.match(source('live-text.ts'), /const doing = doingText\(run\);/);
});

test('one formatter: the bar, the Work page and Team say what a run does with doingText, never its raw note', () => {
  for (const [file, dir] of [['LiveBar.tsx', 'chat'], ['WorkNow.tsx', 'team'], ['model.ts', 'team']] as const) {
    assert.match(source(file, dir), file === 'LiveBar.tsx' ? /lineText\(/ : /doingText\(/, file);
  }
  assert.doesNotMatch(source('WorkNow.tsx', 'team'), /noteText|\.note\b/, 'the Work page never shows the bare note');
});

test('wiring: the live line is a button for everyone that opens the chat\'s live bar lines; no popover draws them twice', () => {
  const line = source('LiveLine.tsx');
  assert.ok(!/<span[^>]*class="chat-live[\s"]/.test(line), 'never plain text (its inner .chat-live-text span aside)');
  assert.match(line, /<button type="button" class="chat-live tabular"[^>]*aria-expanded=\{props\.open\}/);
  const header = source('ChatHeader.tsx');
  assert.match(header, /open=\{linesOpen\(runIds\)\} onToggle=\{\(\) => toggleLines\(runIds\)\}/, 'the line opens the bar\'s lines');
  assert.doesNotMatch(header, /Popover/);
  assert.match(source('LiveBar.tsx'), /export function toggleLines\(runIds: readonly string\[\]\): void/);
  const more = source('LiveBarMore.tsx');
  assert.match(more, /run\.taskId && can\('tasks\.get'\)/, 'the task link for whoever may read tasks');
  assert.match(more, /onClick=\{\(\) => openTask\(task\)\}/);
});
