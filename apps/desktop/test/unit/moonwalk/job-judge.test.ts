// The working model judges its own steps: a press goes at once, what the job leaves open is asked, and the person's words win
// over a step not yet pressed. No other model is asked before a press.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import type { MoonCommand } from '../../../src/runtime/moonwalk/types.ts';
import { A, B, F, StagePage, count, models, play, press } from './job-stage.ts';

const mail = () => A([F('To', 'Ben'), B('Send')], { onPress: (site, i) => { if (i === 1) site.same({ text: ['Message sent'] }); } });

test('a press the job asks for goes at once: one answer of one model, nothing asked in between', async () => {
  const site = mail();
  const { ask, questions } = models(['101\n= "Sent to Ben." "Message sent"']);
  const r = await moonwalk({ job: 'Send Ben the mail.', page: new StagePage(site), ask });
  assert.equal(r.end, 'answer');
  assert.deepEqual(site.done, ['pressed "Send" on shop.example']);
  assert.deepEqual(questions.map((q) => q.role), ['work']);
});

test('closing what lay in front proves nothing: "done" in the same breath waits for the page behind it', async () => {
  const site = A([B('Add tea')], { onKey: (now) => now.same({ text: ['Basket: 0'] }) });
  const r = await play(site, ['k esc\n= "Tea is in the basket." "Add tea"', 'x "The basket is empty."'], { job: 'Put tea in the basket.', url: null });
  assert.equal(r.end, 'stopped');
  assert.match(r.messages[2]?.content ?? '', /read first what lies behind it/);
});

test('Enter after typing is a step of its own, told to the app\'s gate as sending the field off', async () => {
  const page = new StagePage(A([F('City'), B('Go')]));
  const done: MoonCommand[] = [];
  const perform = page.do.bind(page);
  page.do = async (command) => { done.push(command); return perform(command); };
  await moonwalk({ page, job: 'Look what Graz shows.', ask: models(['s 100 "Graz"', 'x "end"']).ask });
  assert.deepEqual(done.map(({ do: action, n, keys, submit }) => [action, n, keys, submit]), [
    ['type', 100, undefined, undefined], ['key', 100, 'enter', true],
  ]);
});

test('a question waits for the person, and the answer comes with the page as it is by then', async () => {
  const site = A([B('Delete', 'Report May'), B('Delete', 'Report June')]);
  let say = (_: string): void => {};
  const shown: (string | null)[] = [];
  const r = await play(site, ['? "Which report, May or June?"\n100', '101\nx "end"'], {
    job: 'Delete the report.', url: null, listen: (take) => { say = take ?? say; },
    onAsk: (text) => {
      shown.push(text);
      if (text === null) return;
      assert.deepEqual(site.done, [], 'nothing after the question was pressed');
      site.same({ text: ['June is new'] });
      setTimeout(() => say('the second one'), 5);
    },
  });
  assert.deepEqual(shown, ['Which report, May or June?', null]);
  const next = r.messages.at(-2)?.content ?? '';
  assert.match(next, /THE PERSON ADDS TO THE JOB: the second one/);
  assert.match(next, /June is new/);
  assert.equal(r.messages.at(-3)?.content.includes('? "Which report'), true, 'the worker sees its own question before the answer');
  assert.deepEqual(site.done, ['pressed "Delete" of Report June on shop.example']);
});

test('a job without a person ends with the question, and nothing after it is done', async () => {
  const r = await play(mail(), ['? "Send it to Ben as well?"\n101'], { job: 'Write the mail.' });
  assert.equal(r.end, 'stopped');
  assert.equal(r.claim, 'Send it to Ben as well?');
  assert.equal(count(r, press), 0);
});

test('a job ordered in a call is told that nobody can answer; any other is not', async () => {
  const head = (r: Awaited<ReturnType<typeof play>>) => r.messages.map((m) => m.content).join('\n');
  const call = await play(mail(), ['? "Which Ben?"'], { alone: true, listen: () => {} });
  assert.match(head(call), /NOBODY CAN ANSWER YOU/);
  assert.equal(call.question, 'Which Ben?');
  assert.equal(call.plain, 'I still needed to know: Which Ben?');
  assert.doesNotMatch(head(await play(mail(), ['? "Which Ben?"'], { listen: () => {} })), /NOBODY CAN ANSWER YOU/);
});

test('nobody answers for five minutes: the job ends and says what it still needed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = await play(mail(), ['? "Which Ben?"'], { listen: () => {}, onAsk: (text) => { if (text) setImmediate(() => t.mock.timers.tick(5 * 60_000)); } });
  assert.equal(r.end, 'stopped');
  assert.match(r.plain ?? '', /I still needed to know: Which Ben\?/);
});

test('new words of the person hold every step of the answer that is not pressed yet', async () => {
  let say = (_: string): void => {};
  const site = A([B('Red'), B('Blue')], { onPress: (_, i) => { if (i === 0) say('no, only red'); } });
  const r = await play(site, ['100\n101', 'x "end"'], { job: 'Press Red and Blue.', url: null, listen: (take) => { say = take ?? say; } });
  assert.deepEqual(site.done, ['pressed "Red" on shop.example']);
  assert.match(r.messages.at(-2)?.content ?? '', /no, only red/);
});

test('a stop wins over a step not yet pressed', async () => {
  const stop = new AbortController();
  const site = A([B('Red'), B('Blue')], { onPress: () => stop.abort() });
  const r = await play(site, ['100\n101'], { url: null, signal: stop.signal });
  assert.equal(r.end, 'stopped');
  assert.deepEqual(site.done, ['pressed "Red" on shop.example']);
});
