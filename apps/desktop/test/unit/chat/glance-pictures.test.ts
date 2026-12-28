// The pictures and places the small helper may choose for the work view (runtime/chat/glance.ts): milestones only under names
// the job's own texts use, a chart only from one note that holds all of it, parts only as this PC knows them, one lead, and one
// sentence for the small jobs only when there are many. Nothing it returns can be more than words and checked numbers.
// Owns: these assertions only. Never: when the helper is asked (glance.test.ts), a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accepted, GLANCE_SCHEMA, placed, type GlanceJob } from '../../../src/runtime/chat/glance.ts';

const job = (patch: Partial<GlanceJob> = {}): GlanceJob => ({ notes: [], ...patch });
const stage = 'Testing the new version';

test('milestones show only under names the job itself uses, with the current one inside them', () => {
  const release = job({ given: 'Done when: built, tested, signed and published\nNewest note: 31 of 48 checks are through', notes: ['31 of 48 checks are through'] });
  const steps = { show: 'steps', stage, names: ['Build', 'Test', 'Sign', 'Publish'], at: 2 };
  assert.deepEqual(accepted(steps, release), { stage, steps: { names: steps.names, at: 1 } });
  assert.deepEqual(accepted({ ...steps, done: 31, total: 48, unit: 'checks' }, release), { stage, steps: { names: steps.names, at: 1 }, done: 31, total: 48, unit: 'checks' });
  assert.deepEqual(accepted({ ...steps, done: 40, total: 48 }, release), { stage, steps: { names: steps.names, at: 1 } }, 'a count nobody named is left out');
  for (const wrong of [{ at: 0 }, { at: 5 }, { at: null }, { names: ['Build'] }, { names: ['Build', 'Dance'] }, { names: ['Build', 'Build'] }, { names: ['Build', 'Test 2'] }, { names: null }]) {
    assert.deepEqual(accepted({ ...steps, ...wrong }, release), { stage }, JSON.stringify(wrong));
  }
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
  const photos = job({ given: 'Back up the photos' });
  assert.deepEqual(accepted({ show: 'flow', stage: null, label: 'Photo backup' }, photos), { label: 'Photo backup', flow: true });
  assert.deepEqual(accepted({ show: 'flow', stage, label: 'Photo backup' }, photos), { stage, label: 'Photo backup', flow: true });
  for (const label of ['Saving all of the photos', 'Datensicherungsvorbereitungen heute', '<b>Photos</b>', null]) assert.deepEqual(accepted({ show: 'flow', stage, label }, photos), { stage, flow: true }, String(label));
  assert.deepEqual(accepted({ show: 'stage', stage: null, label: 'Photo backup' }, photos), { stage: 'Photo backup' });
});

test('one job leads; small ones are told together only when there are many and the sentence may be shown', () => {
  const at = (...places: string[]) => places.map((place) => ({ place }));
  assert.deepEqual(placed(at('lead'), null), [{}], 'a single job needs no place');
  assert.deepEqual(placed(at('line', 'lead', 'lead'), null), [{}, { place: 'lead' }, {}]);
  assert.deepEqual(placed(at('lead', 'line', 'sum', 'sum'), 'Clara cuts the clips'), [{ place: 'lead' }, {}, {}, {}], 'four jobs each have a line');
  const sum = 'Clara cuts the clips, Max answers the mail';
  const many = at('lead', 'line', 'line', 'sum', 'sum');
  assert.deepEqual(placed(many, sum), [{ place: 'lead' }, {}, {}, { place: 'sum', sum, of: 2 }, { place: 'sum', sum, of: 2 }]);
  for (const bad of [null, '', 'You must answer Clara', 'See https://example.com', '<b>Clara</b>', 'All 9 are ready']) assert.deepEqual(placed(many, bad).at(-1), {}, String(bad));
  assert.deepEqual(placed([undefined, null, 'x', {}, { place: 'huge' }], sum), [{}, {}, {}, {}, {}]);
});

test('text from outside stays text: no markup, link or address reaches a sentence, a name or a label', () => {
  const given = 'build test <img src=x> https://a.example';
  for (const bad of ['<img src=x>', 'javascript:`x`', 'see www.a.example', '{test}', 'a@b.example']) {
    assert.equal(accepted({ show: 'stage', stage: bad }, job({ given })), undefined, bad);
    assert.deepEqual(accepted({ show: 'steps', stage, names: ['Build', bad], at: 1 }, job({ given })), { stage }, bad);
  }
  assert.equal(accepted({ show: 'html', stage }, job()), undefined);
  assert.equal(GLANCE_SCHEMA.additionalProperties, false);
  assert.equal(GLANCE_SCHEMA.properties.jobs.items.additionalProperties, false);
});
