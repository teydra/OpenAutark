// The pictures the small helper may choose for the work view (runtime/chat/glance-answer.ts): steps that keep their names, an estimate
// that only moves forward, a chart only from one note that holds all of it, parts only as this PC knows them, and each answer at its
// job. Nothing it returns can be more than words and checked numbers.
// Owns: these assertions only. Never: when the helper is asked (glance.test.ts), a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accepted, answersFor, GLANCE_SCHEMA, type GlanceJob } from '../../../src/runtime/chat/glance-answer.ts';

const job = (patch: Partial<GlanceJob> = {}): GlanceJob => ({ notes: [], ...patch });
const stage = 'Testing the new version';

test('steps show under short, different names, with the current one inside them; a count needs somebody who named it', () => {
  const release = job({ notes: ['31 of 48 checks are through'] });
  const steps = { show: 'steps', stage, names: ['Build', 'Test', 'Sign', 'Publish'], at: 2 };
  assert.deepEqual(accepted(steps, release), { stage, steps: { names: steps.names, at: 1 } });
  assert.deepEqual(accepted({ ...steps, done: 31, total: 48, unit: 'checks' }, release), { stage, steps: { names: steps.names, at: 1 }, done: 31, total: 48, unit: 'checks' });
  assert.deepEqual(accepted({ ...steps, done: 40, total: 48 }, release), { stage, steps: { names: steps.names, at: 1 } }, 'a count nobody named is left out');
  assert.equal(accepted({ ...steps, at: 9 }, release)!.steps!.at, 3, 'past the end is the last one');
  for (const wrong of [{ at: 0 }, { at: null }, { names: ['Build'] }, { names: ['Build', 'Build'] }, { names: ['Build', 'Test 2'] }, { names: null }]) {
    assert.deepEqual(accepted({ ...steps, ...wrong }, release), { stage }, JSON.stringify(wrong));
  }
});

test('for the same goal the steps so far keep their names and nothing goes back; an estimate fits its step and never says it is over', () => {
  const steps = { show: 'steps', stage, names: ['Plan', 'Build', 'Test', 'Publish'], at: 3, percent: 60 };
  const names = steps.names;
  assert.deepEqual(accepted(steps, job()), { stage, steps: { names, at: 2 }, estimate: 60 });
  assert.equal(accepted({ ...steps, percent: 20 }, job())!.estimate, 50, 'the third of four steps begins at half');
  const last = { names, at: 2, estimate: 60 };
  assert.deepEqual(accepted({ ...steps, names: ['Read', 'Write'], at: 1, percent: 10 }, job({ last })), { stage, steps: { names, at: 2 }, estimate: 60 });
  assert.deepEqual(accepted({ ...steps, at: 4, percent: 100 }, job({ last })), { stage, steps: { names, at: 3 }, estimate: 95 });
  assert.deepEqual(accepted({ ...steps, percent: null }, job({ last })), { stage, steps: { names, at: 2 }, estimate: 60 });
  assert.deepEqual(accepted({ show: 'percent', stage, percent: 70 }, job({ notes: ['70 % copied'], last })), { stage, percent: 70 }, 'what a worker wrote is no estimate');
});

test('steps still ahead follow the work: renamed, added or left out, and the bar never falls behind what it showed', () => {
  const last = { names: ['Write audio', 'Connect bubble', 'Build phone', 'Add panel'], at: 2, estimate: 60 };
  const next = (names: string[], at: number, percent: number) => accepted({ show: 'steps', stage, names, at, percent }, job({ last }));
  assert.deepEqual(next(['Write audio', 'Connect bubble', 'Build phone', 'Merge'], 4, 80), { stage, steps: { names: ['Write audio', 'Connect bubble', 'Build phone', 'Merge'], at: 3 }, estimate: 80 });
  assert.deepEqual(next(['Something else', 'Build phone', 'Add panel', 'Test', 'Merge'], 3, 70),
    { stage, steps: { names: ['Write audio', 'Connect bubble', 'Build phone', 'Add panel', 'Test', 'Merge'], at: 3 }, estimate: 67 }, 'half the pieces are filled as before, and the estimate still rises');
  assert.deepEqual(next(['Build phone', 'Add panel', 'Test', 'Merge', 'Publish'], 1, 60)!.steps, { names: ['Write audio', 'Connect bubble', 'Build phone', 'Publish'], at: 2 }, 'no longer list while the step is the same');
  assert.deepEqual(accepted({ show: 'steps', stage, names: ['Test', 'Merge'], at: 1, percent: 65 }, job({ last: { ...last, stood: true } }))!.steps,
    { names: ['Write audio', 'Connect bubble', 'Build phone', 'Test', 'Merge'], at: 3 }, 'after a long stand the new steps follow the old ones even when the current one is not repeated');
});

test('a chat job that has just begun and names no end shows that it runs, not a made-up number', () => {
  const steps = { show: 'steps', stage, names: ['Read', 'Answer'], at: 2, percent: 85 };
  assert.deepEqual(accepted(steps, job({ open: true })), { stage, flow: true });
  assert.equal(accepted({ ...steps, show: 'percent', percent: 70 }, job({ open: true, notes: ['70 % copied'] }))!.percent, 70, 'what its worker wrote counts at once');
});

test('a chart needs one note that names every amount and what it is', () => {
  const chart = { show: 'chart', stage: 'Sorting the replies', names: ['Mail', 'Website', 'Phone'], values: [12, 7, 3] };
  const shown = { stage: 'Sorting the replies', chart: [{ label: 'Mail', value: 12 }, { label: 'Website', value: 7 }, { label: 'Phone', value: 3 }] };
  assert.deepEqual(accepted(chart, job({ notes: ['12 replies by mail, 7 from the website and 3 by phone.'] })), shown);
  for (const notes of [['12 by mail, 7 from the website', '3 by phone'], ['120 by mail, 7 from the website, 3 by phone'], ['1.12 by mail, 7 website, 3 phone'], []]) {
    assert.deepEqual(accepted(chart, job({ notes })), { stage: 'Sorting the replies' }, JSON.stringify(notes));
  }
  assert.deepEqual(accepted({ ...chart, values: [12, 7] }, job({ notes: ['12 mail 7 website 3 phone'] })), { stage: 'Sorting the replies' });
});

test('parts come from this PC, the helper only chooses to show them', () => {
  const parts = [{ name: 'Prices', state: 'done' as const }, { name: 'Support', state: 'now' as const }];
  assert.deepEqual(accepted({ show: 'parts', stage, names: ['Made up'] }, job({ parts })), { stage, parts });
  assert.deepEqual(accepted({ show: 'parts', stage }, job()), { stage });
});

test('about two words name a graphic; a sentence is no label, and a label without a graphic is the line itself', () => {
  const photos = job();
  assert.deepEqual(accepted({ show: 'flow', stage: null, label: 'Photo backup' }, photos), { label: 'Photo backup', flow: true });
  assert.deepEqual(accepted({ show: 'flow', stage, label: 'Photo backup' }, photos), { stage, label: 'Photo backup', flow: true });
  for (const label of ['Saving all of the photos', 'Datensicherungsvorbereitungen heute', '<b>Photos</b>', null]) assert.deepEqual(accepted({ show: 'flow', stage, label }, photos), { stage, flow: true }, String(label));
  assert.deepEqual(accepted({ show: 'stage', stage: null, label: 'Photo backup' }, photos), { stage: 'Photo backup' });
});

test('each answer finds its job: by its id, else by its title; a single job takes the only one there is', () => {
  const jobs = [{ title: 'New login page' }, { title: 'Sort the mails' }];
  const a = { job: 'J1' }, b = { job: 'j2' }, mails = { job: 'the mails' };
  assert.deepEqual(answersFor(jobs, [b, a]), [a, b]);
  assert.deepEqual(answersFor(jobs, [mails, null, 'x']), [undefined, mails]);
  assert.deepEqual(answersFor([jobs[0]!], [{ job: 'login' }]), [{ job: 'login' }]);
  assert.deepEqual(answersFor(jobs, 'all fine'), [undefined, undefined]);
});

test('text from outside stays text: no markup, link or address reaches a sentence, a name or a label', () => {
  for (const bad of ['<img src=x>', 'javascript:`x`', 'see www.a.example', '{test}', 'a@b.example']) {
    assert.equal(accepted({ show: 'stage', stage: bad }, job()), undefined, bad);
    assert.deepEqual(accepted({ show: 'steps', stage, names: ['Build', bad], at: 1 }, job()), { stage }, bad);
  }
  assert.equal(accepted({ show: 'html', stage }, job()), undefined);
  assert.equal(GLANCE_SCHEMA.additionalProperties, false);
  assert.equal(GLANCE_SCHEMA.properties.jobs.items.additionalProperties, false);
});
