// What the person sees of a pause (found in 0.3.25, 01.12.2026): the status line of a paused agent never shows an older
// step note and says when a running turn ends first; Pause / Resume confirm themselves; the 1:1 with a paused agent and
// its open lines under "At work" say that it is paused.
// Owns: these assertions only. Never: renders the DOM.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { agentStatusLine, PAUSES_AFTER_TURN, pausedChatLine, pausedWorkState, pauseNotice } from '../../../src/ui/team/model.ts';

const live: AgentActivity = { agentId: 'a', runId: 'run_1', note: 'Running Start-Sleep -Seconds 60', startedAt: 0 };

test('status line: paused beats an older note; a turn that still runs ends first', () => {
  const paused = { status: 'paused' as const, statusNote: 'Running Start-Sleep -Seconds 60', role: 'Developer' };
  assert.equal(agentStatusLine(paused, undefined), 'Paused');
  assert.equal(agentStatusLine(paused, live), PAUSES_AFTER_TURN);
  assert.equal(PAUSES_AFTER_TURN, 'Pauses after this turn');
  assert.equal(agentStatusLine({ ...paused, status: 'working' }, live), live.note, 'not paused: the step note as before');
});

test('the texts of the confirmation, the 1:1 line and the "At work" state', () => {
  assert.deepEqual(pauseNotice('Tom', true, false), { title: 'Tom paused', body: 'No new turns until you resume.' });
  assert.deepEqual(pauseNotice('Tom', true, true), { title: 'Tom paused', body: PAUSES_AFTER_TURN });
  assert.deepEqual(pauseNotice('Tom', false, false), { title: 'Tom resumed', body: 'Waiting work can start again.' });
  assert.equal(pausedChatLine('Tom', false), 'Tom is paused – replies after Resume.');
  assert.equal(pausedChatLine('Tom', true), 'Tom pauses after this turn.');
  assert.equal(pausedWorkState('open', false), 'agent paused');
  assert.equal(pausedWorkState('after Draft', false), 'after Draft · agent paused');
  assert.equal(pausedWorkState('running now', true), 'running now · pauses after this turn');
});

test('wiring: the switch, the composer, the agent page and "At work" use them', () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, '../../../src/ui', file), 'utf8');
  assert.match(read('team/menus.ts'), /pushToast\(pauseNotice\(agent\.name, paused, liveByAgent\.value\.has\(agent\.id\)\)\)/);
  assert.match(read('chat/Composer.tsx'), /<PausedHint chat=\{chat\} \/>/);
  assert.match(read('chat/PausedHint.tsx'), /directAgent\(props\.chat, agentMap\.value\)/, 'only the 1:1 with the agent');
  assert.match(read('team/AgentProfile.tsx'), /agent\.status === 'paused' \? \(live \? PAUSES_AFTER_TURN : undefined\)/);
  assert.match(read('tasks/AtWork.tsx'), /\{shownState\(line, props\.index, now\)\}/);
});
