// What a person sees while Moonwalk works, and what it tells them at the end (job-steps.ts, `plain` in job-result.ts).
// Owns: the order of the steps, that no written text or login stands in them, and the ends in a person's words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkingStep, openingStep, readingStep, stepOf } from '../../../src/runtime/moonwalk/job-steps.ts';
import type { MoonLine } from '../../../src/runtime/moonwalk/words.ts';
import { A, B, F, P, permit, play, shop, type Answer, type Play, type Site } from './job-stage.ts';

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
  assert.equal(steps[1], 'reading shop.example');
  const write = steps.indexOf('writing into "Name"');
  const press = steps.indexOf('pressing "Search"');
  assert.ok(write > 1 && press > write, steps.join(' | '));
  assert.equal(steps.at(-1), 'reading shop.example');
  assert.doesNotMatch(steps.join(' | '), /Private Person/);
  assert.ok(steps.every((step, i) => step !== steps[i - 1]), 'the same step is told once');
});

test('a second look is told by the place where something goes in, never by the entry, the file or the keys', async () => {
  for (const [item, line, want] of [
    [B('Project', '', 'choice', { state: '"Home" of Home / Private garden' }), 't 100 "Private garden"', 'checking "Project" first'],
    [B('Attach', '', 'upload'), 'f 100 "private-letter.pdf"', 'checking "Attach" first'],
    [B('More'), 'w "private words"', 'checking this step first'],
    [B('More'), 'k private123', 'checking this step first'],
    [B('More'), 'k F5', 'checking "the key F5" first'],
    [B('More'), '100', 'checking "More" first'],
  ] as const) {
    const { steps } = await watched(A([item]), [line, SEEN]);
    assert.ok(steps.includes(want), `${want}: ${steps.join(' | ')}`);
    assert.doesNotMatch(steps.join(' | '), /private/i);
  }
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
    [{ do: 'path' }, 'Canvas', 'drawing in "Canvas"'], [{ do: 'scroll' }, '', 'scrolling'], [{ do: 'back' }, '', 'going back'], [{ do: 'key', keys: 'Enter' }, '', 'pressing Enter'],
    [{ do: 'key', keys: 'ctrl+s' }, '', 'pressing ctrl+s'], [{ do: 'key', keys: 'private123' }, '', 'pressing a key'], [{ do: 'key', keys: 'x' }, '', 'pressing a key'],
    [{ do: 'key', keys: 'shift+X' }, '', 'pressing a key'], [{ do: 'key', keys: 'ctrl+private' }, '', 'pressing a key'],
    [{ do: 'address', whole: 'https://www.shop.example/reset?token=abc123' }, '', 'opening shop.example'],
  ] as Array<[Partial<MoonLine>, string, string]>) assert.equal(stepOf(line(c), name), want);
  assert.equal(stepOf(line({ do: 'drag' }), 'Card', 'Done'), 'dragging "Card" to "Done"');
  assert.equal(stepOf(line({ do: 'drag' }), 'Card'), 'dragging "Card"');
  assert.ok(stepOf(line({ do: 'press' }), long).length < 62);
  assert.match(stepOf(line({ do: 'press' }), long), /…"$/);
  assert.equal(checkingStep(line({ do: 'press' }), 'Send'), 'checking "Send" first');
  assert.equal(checkingStep(line({ do: 'address', whole: 'https://shop.example/x?token=abc123' }), 'x?token=abc123'), 'checking shop.example first');
  assert.equal(readingStep(''), 'reading the page');
  assert.equal(openingStep('nonsense'), 'opening the page');
});

test('what it hands back is said to a person in their words; the agent keeps the longer report', async () => {
  const ready = await play(A([F('Message'), B('Send')]), ['t 100 "Hello"\n101', '= "Sent."'], { job: 'Send Hello.', check: 'final yes' });
  assert.equal(ready.end, 'ready');
  assert.match(ready.plain!, /^Everything is ready up to "Send"\. It can't be taken back, so I left it to you\.$/);
  assert.notEqual(ready.plain, ready.answer);

  const buy = await play(A([F('Name'), B('Buy now')], { text: ['Total 129 EUR'] }), ['$ 101 "The lamp, 129 EUR."'], { job: 'Buy the desk lamp for 129 EUR.', check: 'money yes' });
  assert.equal(buy.end, 'ready');
  assert.match(buy.plain!, /^Everything is ready\. Press "Buy now" yourself: /);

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

test('the one allowed press is told by its button before it goes, and none is told when it does not go', async () => {
  const lines = ['t 100 "Hi"\n101', '= "Done."'];
  const o = { job: 'Send Ben Hi.', check: 'final yes', send: permit('Send') };
  const went = await watched(A([F('Message'), B('Send')]), lines, o);
  assert.equal(went.r.end, 'pressed');
  const check = went.steps.indexOf('checking "Send" first');
  assert.ok(check > 0 && went.steps.indexOf('pressing "Send"') > check, went.steps.join(' | '));
  assert.equal(went.r.done.filter((d) => d.startsWith('pressed')).length, 1);

  const left = await watched(A([F('Message'), B('Send')]), lines, { ...o, send: null });
  assert.equal(left.r.end, 'ready');
  assert.ok(!left.steps.includes('pressing "Send"'), left.steps.join(' | '));

  const stop = new AbortController();
  const steps: string[] = [];
  const stopped = await play(A([F('Message'), B('Send')]), lines, { ...o, signal: stop.signal, onStep: (step) => { steps.push(step); if (step === 'pressing "Send"') stop.abort(); } });
  assert.ok(steps.includes('pressing "Send"'));
  assert.equal(stopped.end, 'stopped');
  assert.equal(stopped.done.filter((d) => d.startsWith('pressed')).length, 0, 'Stop at the last moment still holds the press');
});
