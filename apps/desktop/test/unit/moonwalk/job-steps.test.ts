// What a person sees while Moonwalk works, and what it tells them at the end (job-steps.ts, `plain` in job-result.ts).
// Owns: the order of the steps, that no written text or login stands in them, and the ends in a person's words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openingStep, readingStep, stepOf } from '../../../src/runtime/moonwalk/job-steps.ts';
import type { MoonLine } from '../../../src/runtime/moonwalk/words.ts';
import { A, B, F, P, play, shop, type Answer, type Play, type Site } from './job-stage.ts';

const SEEN = '= "Eva Graz has +43 660 1." "Eva Graz, +43 660 1"';

async function watched(site: Site, answers: readonly Answer[], o: Play = {}) {
  const steps: string[] = [];
  const r = await play(site, answers, { ...o, onStep: (step) => steps.push(step) });
  return { r, steps };
}

test('each step is told just before it happens, by the name on the page and without the words that go in', async () => {
  const site = A([F('Name'), B('Search')], { onPress: (s, i) => { if (i === 1) s.same({ text: ['Eva Graz, +43 660 1'] }); } });
  const { r, steps } = await watched(site, ['t 100 "Private Person"\n101', SEEN], { job: 'Find the number of Private Person.' });
  assert.equal(r.end, 'answer');
  assert.equal(steps[0], 'opening shop.example');
  assert.equal(steps[1], 'choosing the next step');
  const write = steps.indexOf('writing into "Name"');
  const press = steps.indexOf('pressing "Search"');
  assert.ok(write > 1 && press > write, steps.join(' | '));
  assert.equal(steps.at(-1), 'choosing the next step');
  assert.doesNotMatch(steps.join(' | '), /Private Person/);
  assert.ok(steps.every((step, i) => step !== steps[i - 1]), 'the same step is told once');
});

test('a stored login is told as such: neither its name, its user nor its password', async () => {
  const { r, steps } = await watched(A([F('User'), P(), B('Sign in')], { title: 'Sign in' }), ['p 100 @shop.user\np 101 @shop.password', '= "Signed in."'], { logins: shop() });
  assert.ok(r.done.some((x) => x.includes('geheim')), 'the login did reach the page');
  assert.match(steps.join(' | '), /signing in on shop\.example|filling in the stored login/);
  assert.doesNotMatch(steps.join(' | '), /geheim|mara|@shop/);
});

test('a watcher that fails does not stop the job', async () => {
  const r = await play(A([B('Search')], { text: ['Eva Graz, +43 660 1'] }), [SEEN], { onStep: () => { throw new Error('window closed'); } });
  assert.equal(r.end, 'answer');
});

test('every kind of step has words, long names are cut, and an address shows its site alone', () => {
  const line = (c: Partial<MoonLine>): MoonLine => c as MoonLine;
  const long = 'A very long button name that goes on and on until nobody reads it any more';
  for (const [c, name, want] of [
    [{ do: 'press' }, 'Search', 'pressing "Search"'], [{ do: 'press' }, ' ', 'pressing a button'], [{ do: 'double' }, 'Row', 'double-clicking "Row"'],
    [{ do: 'right' }, 'Row', 'right-clicking "Row"'], [{ do: 'hover' }, 'Menu', 'pointing at "Menu"'], [{ do: 'type', text: 'secret words' }, 'To', 'writing into "To"'],
    [{ do: 'add', text: 'secret words' }, '', 'writing into a field'], [{ do: 'write', text: 'secret words' }, '', 'writing'],
    [{ do: 'secret', text: '@shop.password' }, 'Password', 'filling in the stored login at "Password"'], [{ do: 'upload', text: 'cv' }, 'Attach', 'adding a file to "Attach"'],
    [{ do: 'touch' }, '', 'drawing'], [{ do: 'scroll' }, '', 'scrolling'], [{ do: 'back' }, '', 'going back'], [{ do: 'key', keys: 'Enter' }, '', 'pressing Enter'],
    [{ do: 'key', keys: 'ctrl+s' }, '', 'pressing ctrl+s'], [{ do: 'key', keys: 'private123' }, '', 'pressing a key'], [{ do: 'key', keys: 'x' }, '', 'pressing a key'],
    [{ do: 'key', keys: 'shift+X' }, '', 'pressing a key'], [{ do: 'key', keys: 'ctrl+private' }, '', 'pressing a key'],
    [{ do: 'address', whole: 'https://www.shop.example/reset?token=abc123' }, '', 'opening shop.example'],
  ] as Array<[Partial<MoonLine>, string, string]>) assert.equal(stepOf(line(c), name), want);
  assert.equal(stepOf(line({ do: 'drag' }), 'Card', 'Done'), 'dragging "Card" to "Done"');
  assert.equal(stepOf(line({ do: 'drag' }), 'Card'), 'dragging "Card"');
  assert.ok(stepOf(line({ do: 'press' }), long).length < 62);
  assert.match(stepOf(line({ do: 'press' }), long), /…"$/);
  assert.equal(readingStep(''), 'reading the page');
  assert.equal(openingStep('nonsense'), 'opening the page');
});

test('what it hands back is said to a person in their words; the agent keeps the longer report', async () => {
  const limit = await play(A([B('More')]), Array<string>(4).fill('k Tab'), { limits: { calls: 2 } });
  assert.equal(limit.end, 'limit');
  assert.match(limit.plain!, /took longer than one job may/);
  assert.match(limit.answer, /Not finished within 2 steps/);

  const stop = new AbortController();
  const stopped = await play(A([B('More')]), ['k Tab', 'k Tab'], { signal: stop.signal, onStep: (step) => { if (step.startsWith('pressing')) stop.abort(); } });
  assert.equal(stopped.end, 'stopped');
  assert.equal(stopped.plain, 'You stopped it.');

  const answer = await play(A([B('More')], { text: ['Eva Graz, +43 660 1'] }), [SEEN]);
  assert.equal(answer.end, 'answer');
  assert.equal(answer.plain, undefined, 'the answer itself is already meant for them');
});

test('a person hears why the worker stopped, and that an answer no page shows is not confirmed', async () => {
  const why = 'Two shops are called Berg. Which one do you mean?';
  const stop = await play(A([B('More')]), [`x "${why}"`]);
  assert.equal(stop.end, 'stopped');
  assert.equal(stop.plain, why);
  assert.doesNotMatch(stop.answer, /Which one/, 'the program does not say the worker\'s words as its own');
  assert.equal(stop.claim, why);

  const wrong = '= "Eva Graz has +43 660 9." "Eva Graz, +43 660 9"';
  const unproven = await play(A([B('More')], { text: ['Eva Graz, +43 660 1'] }), [wrong, wrong]);
  assert.equal(unproven.end, 'stopped');
  assert.equal(unproven.plain, 'No page I saw shows this, so it is not confirmed: Eva Graz has +43 660 9.');
});

test('what was done without leaving words on the page can be told without them; a mere reader is not offered that', async () => {
  const offer = /answer again without words of the page/;
  const site = A([B('Play')], { text: ['Beats'], onPress: (s) => s.same({ text: ['Beats', 'Stop'] }) });
  const beat = await play(site, ['100', '= "The beat plays." "Now playing"', '= "I pressed Play, and it shows Stop now."'], { job: 'Play the beat.' });
  assert.equal(beat.end, 'answer', beat.answer);
  assert.match(JSON.stringify(beat.messages), offer);

  const wrong = '= "Eva Graz has +43 660 9." "Eva Graz, +43 660 9"';
  const read = await play(A([B('More')], { text: ['Eva Graz, +43 660 1'] }), [wrong, wrong]);
  assert.equal(read.end, 'stopped');
  assert.doesNotMatch(JSON.stringify(read.messages), offer);
});
