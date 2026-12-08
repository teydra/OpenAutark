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
import { AGENT_SCHEDULES_SHOWN, agentSchedules, byNextRun, scheduleState } from '../../../src/ui/tasks/schedule-state.ts';

type Row = Pick<Schedule, 'id' | 'ownerId' | 'active' | 'nextAt' | 'pausedBy' | 'createdAt' | 'recentRuns'>;
const row = (id: string, patch: Partial<Row> = {}): Row => ({ id, ownerId: 'ag_konrad', active: true, createdAt: 0, ...patch });

test('the state: next, none, paused (someone paused it), ended (it used up its runs)', () => {
  assert.equal(scheduleState({ active: true, nextAt: 5 }), 'next');
  assert.equal(scheduleState({ active: true }), 'none', 'active without a next run known here');
  assert.equal(scheduleState({ active: false, pausedBy: 'human' }), 'paused');
  assert.equal(scheduleState({ active: false, pausedBy: 'ag_konrad', nextAt: 5 }), 'paused');
  assert.equal(scheduleState({ active: false }), 'ended', 'a one-shot reminder that fired – no Paused label');
});

test('the agent page: the next three by their next run (none last), the rest under More – later ones, then paused newest first; ended without history and other owners left out', () => {
  const list = [
    row('late', { nextAt: 300 }),
    row('none', { createdAt: 1 }),
    row('soon', { nextAt: 100 }),
    row('later', { nextAt: 400 }),
    row('paused_old', { active: false, pausedBy: 'human', createdAt: 5 }),
    row('paused_new', { active: false, pausedBy: 'ag_konrad', createdAt: 9 }),
    row('ended', { active: false, createdAt: 7 }),
    row('ended_with_history', { active: false, createdAt: 6, recentRuns: [{ plannedAt: 1, handledAt: 1, status: 'wake-queued' }] }),
    row('toms', { ownerId: 'ag_tom', nextAt: 50 }),
  ];
  assert.equal(AGENT_SCHEDULES_SHOWN, 3);
  const { next, more } = agentSchedules(list, 'ag_konrad');
  assert.deepEqual(next.map((item) => item.id), ['soon', 'late', 'later']);
  assert.deepEqual(more.map((item) => item.id), ['none', 'paused_new', 'paused_old', 'ended_with_history']);
  assert.deepEqual(agentSchedules([row('ended', { active: false })], 'ag_konrad'), { next: [], more: [] }, 'nothing to show: the section goes');
  assert.deepEqual([row('b', { createdAt: 2 }), row('a', { createdAt: 1 })].sort(byNextRun).map((item) => item.id), ['a', 'b'], 'ties by creation');
});

test('both lists draw the one rule; the agent page folds the rest under one More toggle and edits with the schedule editor', () => {
  const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
  const details = readFileSync(path.join(ui, 'team/AgentDetails.tsx'), 'utf8');
  assert.match(details, /const \{ next, more \} = agentSchedules\(schedules\.value, props\.agentId\);/);
  assert.match(details, /<span>More \(\{more\.length\}\)<\/span>/);
  assert.match(details, /\{open && more\.map\(/, 'opening only adds rows below the toggle');
  assert.match(details, /<ScheduleDialog target=\{editing\}/, 'the same editor as Settings › Scheduled');
  const settings = readFileSync(path.join(ui, 'settings/ScheduledPage.tsx'), 'utf8');
  assert.match(settings, /schedules\.value\.filter\(\(schedule\) => schedule\.ownerId === HUMAN_ID\)/, 'Settings › Scheduled: the person\'s own');
  assert.doesNotMatch(settings, /Set up by agents/, 'an agent\'s own stand on its page');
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
