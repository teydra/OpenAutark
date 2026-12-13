// The one state rule of a schedule (src/ui/tasks/schedule-state.ts) – next run, no next run, paused by someone, ended by
// itself – and the agent page's split: its next three by their next run, the rest (later ones, then the paused) under
// "More", ended one-shots without history left out. Both lists use the rule (source read: .tsx); Settings › Scheduled holds the person's own.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Schedule } from '../../../src/shared/model/tasks.ts';
import { byNextRun, scheduleState } from '../../../src/ui/tasks/schedule-state.ts';

type Row = Pick<Schedule, 'id' | 'ownerId' | 'active' | 'nextAt' | 'pausedBy' | 'createdAt' | 'recentRuns'>;
const row = (id: string, patch: Partial<Row> = {}): Row => ({ id, ownerId: 'ag_konrad', active: true, createdAt: 0, ...patch });

test('the state: next, none, paused (someone paused it), ended (it used up its runs)', () => {
  assert.equal(scheduleState({ active: true, nextAt: 5 }), 'next');
  assert.equal(scheduleState({ active: true }), 'none', 'active without a next run known here');
  assert.equal(scheduleState({ active: false, pausedBy: 'human' }), 'paused');
  assert.equal(scheduleState({ active: false, pausedBy: 'ag_konrad', nextAt: 5 }), 'paused');
  assert.equal(scheduleState({ active: false }), 'ended', 'a one-shot reminder that fired – no Paused label');
});

test('next runs are sorted by time, ties by creation', () => {
  assert.deepEqual([row('b', { createdAt: 2 }), row('a', { createdAt: 1 })].sort(byNextRun).map((item) => item.id), ['a', 'b']);
});

test('both lists draw the one rule; both use ScheduleTiming', () => {
  const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
  const settings = readFileSync(path.join(ui, 'settings/ScheduledPage.tsx'), 'utf8');
  assert.match(settings, /schedules\.value\.filter\(\(schedule\) => schedule\.ownerId === HUMAN_ID\)/, 'Settings › Scheduled: the person\'s own');
  assert.doesNotMatch(settings, /Set up by agents/, 'the person\'s own only');
  const chat = readFileSync(path.join(ui, 'chat/details/Schedules.tsx'), 'utf8');
  assert.match(chat, /<ScheduleTiming schedule=\{schedule\}/);
  assert.match(settings, /<ScheduleTiming schedule=\{schedule\}/);
  const timing = readFileSync(path.join(ui, 'tasks/ScheduleTiming.tsx'), 'utf8');
  assert.match(timing, /const state = scheduleState\(schedule\);/);
  assert.match(timing, /none: 'No next run', paused: 'Paused', ended: 'Ended'/);
  // Quests round 20.11.2026: a chat's schedules are two kinds – a message sent later and an agent's reminder
  assert.match(chat, /message: \{ icon: 'chat-text', label: 'Send later' \},\s*reminder: \{ icon: 'bell', label: 'Reminder' \},\s*\};/);
  assert.doesNotMatch(chat, /routine|timer/i);
});
