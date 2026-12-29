// What the work view says and draws for one job, and the looking that asks for it (src/ui/chat/glance.ts, WorkPicture.tsx): words, an
// amount and at most one picture, never over a job that waits for the person; and that a window nobody sits at asks for nothing
// while one somebody comes back to asks at once.
// Owns: these assertions only. Never: a DOM, a store or a PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { besideWords, glanceLine, liveSet, LOOK_MS, pictureWords, WATCH_MS, watchChat } from '../../../src/ui/chat/glance.ts';
import { WAITS_FOR_YOU } from '../../../src/ui/tasks/asks.ts';
import type { AgentActivity, RunGlance } from '../../../src/shared/model/runs.ts';

const HERE = 'chat_here';
const run = (glance: Omit<RunGlance, 'chatId'>, patch: Partial<AgentActivity> = {}): AgentActivity =>
  ({ agentId: 'ag_mia', runId: 'run_1', note: '', step: 'Reading form.tsx', startedAt: 1, chats: [HERE], glances: [{ chatId: HERE, ...glance }], ...patch });

test('words, a count and a percentage each read as they are, and only numbers draw a bar', () => {
  assert.deepEqual(glanceLine(run({ stage: 'testing the mobile form' }), HERE), { stage: 'Testing the mobile form' });
  assert.deepEqual(glanceLine(run({ stage: 'Writing the pages', done: 3, total: 5, unit: 'pages' }), HERE), { stage: 'Writing the pages', amount: '3 of 5 pages', picture: { kind: 'bar', part: 0.6, count: { done: 3, total: 5 } } });
  assert.deepEqual(glanceLine(run({ done: 0, total: 3 }), HERE), { amount: '0 of 3', picture: { kind: 'bar', part: 0, count: { done: 0, total: 3 } } });
  assert.deepEqual(glanceLine(run({ done: 120, total: 480, unit: 'files' }), HERE), { amount: '120 of 480 files', picture: { kind: 'bar', part: 0.25, count: { done: 120, total: 480 } } });
  assert.deepEqual(glanceLine(run({ percent: 60 }), HERE), { amount: '60%', picture: { kind: 'bar', part: 0.6 } });
  assert.equal(glanceLine(run({ done: 3, total: 5 }), HERE)!.amount!.includes('%'), false, 'three of five is not called 60 %');
});

test('a group count is scoped to the group, not presented as the part’s own progress', () => {
  const split = { id: 'spl_2', groupId: 'sgr_1', idx: 2, of: 5, parentRunId: 'run_0', title: 'Prices page' };
  const counted = { scope: 'group', stage: 'Checking the table', done: 3, total: 5, unit: 'parts' } as const;
  const picture = { kind: 'bar', part: 0.6, count: { done: 3, total: 5 }, group: true } as const;
  assert.deepEqual(glanceLine(run(counted, { split }), HERE), { stage: 'Checking the table', amount: 'Group: 3 of 5 parts', picture });
  assert.deepEqual(glanceLine(run(counted, { split, waiting: true, plain: 'Waiting for the tests' }), HERE), { stage: 'Waiting for the tests', amount: 'Group: 3 of 5 parts', picture });
  assert.equal(glanceLine(run(counted, { split, step: WAITS_FOR_YOU }), HERE), undefined);
});

test('milestones, parts and values are the picture before a bar; the amount stays in words', () => {
  const steps = { names: ['Collect photos', 'Lay out pages'], at: 1 };
  assert.deepEqual(glanceLine(run({ stage: 'Building it', steps, done: 14, total: 56 }), HERE)!.picture, { kind: 'steps', ...steps, part: 0.25 });
  assert.deepEqual(glanceLine(run({ stage: 'Building it', steps }), HERE)!.picture, { kind: 'steps', ...steps }, 'no number, none invented');
  const parts = [{ name: 'Deadlines', state: 'done' as const }, { name: 'Ways out', state: 'now' as const }];
  assert.deepEqual(glanceLine(run({ parts }), HERE), { picture: { kind: 'parts', parts } });
  const chart = [{ label: 'Nordholz', value: 1240 }, { label: 'Lindqvist', value: 980 }];
  assert.deepEqual(glanceLine(run({ stage: 'Comparing prices', chart }), HERE)!.picture, { kind: 'chart', values: chart });
});

test('a label stands with a graphic only; a graphic that claims no amount needs no number', () => {
  assert.deepEqual(glanceLine(run({ label: 'photo backup', flow: true }), HERE), { label: 'Photo backup', picture: { kind: 'flow' } });
  assert.deepEqual(glanceLine(run({ stage: 'Comparing the offers', label: 'Offers' }), HERE), { stage: 'Comparing the offers' });
  const split = { id: 'spl_2', groupId: 'sgr_1', idx: 2, of: 5, parentRunId: 'run_0', title: 'Prices page' };
  assert.equal(glanceLine(run({ label: 'Prices', scope: 'group', done: 3, total: 5 }, { split, waiting: true }), HERE)!.label, undefined, 'a job that waits says for what');
});

test('behind a small graphic stands only what it cannot show itself', () => {
  assert.equal(besideWords({ kind: 'bar', part: 0.6, count: { done: 3, total: 5 } }), undefined, 'five dots can be counted');
  assert.equal(besideWords({ kind: 'bar', part: 0.6, count: { done: 3, total: 5 }, group: true }), 'all parts');
  assert.equal(besideWords({ kind: 'bar', part: 0.25, count: { done: 12, total: 48 } }), '12 / 48');
  assert.equal(besideWords({ kind: 'bar', part: 0.64 }), '64%');
  assert.equal(besideWords({ kind: 'steps', names: ['Plan', 'Print'], at: 1 }), 'Print');
  assert.equal(besideWords({ kind: 'flow' }), undefined);
});

test('a picture is one sentence for a screen reader', () => {
  assert.equal(pictureWords({ kind: 'bar', part: 0.6 }, '3 of 5 pages'), '3 of 5 pages');
  assert.equal(pictureWords({ kind: 'bar', part: 0.604 }), '60%');
  assert.equal(pictureWords({ kind: 'steps', names: ['Plan', 'Photos', 'Print'], at: 1 }, '4 of 9'), 'Photos, step 2 of 3, 4 of 9');
  assert.equal(pictureWords({ kind: 'parts', parts: [{ name: 'Deadlines', state: 'done' }, { name: 'Ways out', state: 'open' }] }), 'Deadlines: done, Ways out: not started');
  assert.equal(pictureWords({ kind: 'chart', values: [{ label: 'North', value: 12 }] }), 'North: 12');
});

test('no line of another chat, none over a wait or a held step', () => {
  assert.equal(glanceLine(run({ stage: 'Testing' }), 'chat_other'), undefined);
  assert.equal(glanceLine({ ...run({}), glances: undefined }, HERE), undefined);
  assert.equal(glanceLine(run({}), HERE), undefined, 'nothing chosen');
  assert.equal(glanceLine(run({ stage: 'Testing' }, { waiting: true }), HERE), undefined);
  assert.equal(glanceLine(run({ stage: 'Testing' }, { step: WAITS_FOR_YOU }), HERE), undefined);
});

function page() {
  const p = { at: 0, sits: true, shown: true, looks: 0, fails: undefined as unknown, back: () => {}, tick: () => {}, off: 0 };
  const changes: { current?: (() => void) | undefined } = {};
  const stop = watchChat({
    now: () => p.at, here: () => p.sits, visible: () => p.shown,
    whenHere: (fn) => { p.back = fn; if (p.sits) fn(); return () => { p.off++; }; },
    every: (ms, fn) => { assert.equal(ms, LOOK_MS); p.tick = fn; return () => { p.off++; }; },
    look: async () => { p.looks++; if (p.fails) throw p.fails; },
  }, changes);
  const pass = (ms: number) => { for (let gone = 0; gone < ms; gone += LOOK_MS) { p.at += LOOK_MS; p.tick(); } };
  return { p, stop, pass, changes };
}

test('a different part gets the tally without waiting for a tick; reordering or the tally itself cannot trigger a loop', () => {
  const part = run({ done: 1, total: 3 }), next = run({}, { runId: 'run_2' });
  assert.equal(liveSet([part, next]), liveSet([next, { ...part, glances: undefined }]));
  assert.notEqual(liveSet([part]), liveSet([next]));
  const { p, stop, pass, changes } = page();
  p.sits = false;
  changes.current?.();
  assert.equal(p.looks, 2, 'still reading');
  pass(WATCH_MS);
  const before = p.looks;
  changes.current?.();
  assert.equal(p.looks, before, 'a new part does not bring a reader back');
  stop();
  assert.equal(changes.current, undefined);
});

test('somebody at the window: asked now and then; gone: a few minutes on, then never, however long it works; back: at once', () => {
  const { p, stop, pass } = page();
  assert.equal(p.looks, 1, 'at once');
  pass(10 * LOOK_MS);
  assert.equal(p.looks, 11);
  p.sits = false;
  pass(WATCH_MS);
  const after = p.looks;
  assert.ok(after < 11 + WATCH_MS / LOOK_MS + 1);
  pass(3 * 60 * 60_000);
  assert.equal(p.looks, after, 'three hours of autonomous work cost no call');
  p.sits = true;
  p.back();
  assert.equal(p.looks, after + 1);
  p.shown = false;
  pass(5 * LOOK_MS);
  assert.equal(p.looks, after + 1, 'a hidden window asks for nothing');
  stop();
  assert.equal(p.off, 2);
});

test('a PC that does not know the call, or a chat that is not theirs, is asked once; a lost line is tried again', async () => {
  for (const code of ['not_found', 'forbidden', 'bad_request']) {
    const { p, pass } = page();
    p.fails = { code };
    pass(LOOK_MS);
    await new Promise(setImmediate);
    const after = p.looks;
    pass(5 * LOOK_MS);
    assert.equal(p.looks, after, code);
  }
  const { p, pass } = page();
  p.fails = { code: 'unavailable' };
  pass(3 * LOOK_MS);
  await new Promise(setImmediate);
  pass(LOOK_MS);
  assert.equal(p.looks, 5);
});

test('the view draws what it was told without a word of need, as text, and has the plain words without the helper', () => {
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  const row = read('chat/WorkRow.tsx');
  assert.match(row, /const said = need \? undefined : glanceLine\(run, chatId\);/, 'a job that needs the person never wears one');
  assert.match(row, /said\?\.stage \?\? label \?\? plain/, 'without the helper the job has its name or the plain words');
  assert.match(row, /const full = \[[^\n]*lineText\(run\)/, 'the exact step is in the title');
  for (const file of ['WorkView.tsx', 'WorkRow.tsx', 'WorkMore.tsx']) assert.doesNotMatch(read(`chat/${file}`), /dangerouslySetInnerHTML|innerHTML/, `${file}: the helper's words are text`);
  assert.doesNotMatch(read('chat/WorkPicture.tsx'), /dangerouslySetInnerHTML|innerHTML|href|src=/, 'a picture is drawn from numbers and text alone');
  assert.match(read('chat/WorkView.tsx'), /prefers-reduced-motion: reduce/, 'its height does not glide for whoever asked for less motion');
});
