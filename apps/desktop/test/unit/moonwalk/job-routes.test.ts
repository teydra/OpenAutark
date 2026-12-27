// An address must be checked as the destination it actually opens, even on a single-page site.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayOpen } from '../../../src/runtime/moonwalk/guard.ts';
import { weigh } from '../../../src/runtime/moonwalk/job-press.ts';
import { JobState } from '../../../src/runtime/moonwalk/job-state.ts';
import { A, B, F, StagePage, models, play } from './job-stage.ts';

const shop = 'https://shop.example/';
const orders = `${shop}#/orders`;
const send = `${shop}#/send`;
const link = (name: string, to: string) => B(name, '', '', { how: 'soft', to });
const job = 'Open orders at shop.example and tell me the last total.';
const end = 'x "end"';

test('a link names only its exact route, and a hash route is not the front page', () => {
  const links = [orders];
  assert.equal(mayOpen({ address: orders, links }), 'go');
  assert.equal(mayOpen({ address: shop, links }), 'go');
  for (const address of [send, `${orders}/`, `${orders}?id=1`]) assert.equal(mayOpen({ address, links }), 'ask');
  assert.equal(mayOpen({ address: send, seen: [shop] }), 'ask');
});

test('from a blank tab even a named site needs a press check for a hash route', async () => {
  const r = await play(A([], { url: 'about:blank' }), [`u "${send}"`, end], { job, url: null, check: 'final no' });
  assert.equal(r.looked.length, 1);
  assert.match(r.looked[0], /#\/send/);
  assert.deepEqual(r.done, []);
});

test('opening Send by address cannot take the verdict for the first link, Orders', async () => {
  const site = A([link('Orders', orders), link('Send', send)]);
  const r = await play(site, ['u "/#/send"', end], {
    job, url: null, check: (see) => (see.includes('"button":"Send"') ? 'final no' : 'harmless'),
  });
  assert.match(r.looked[0], /"button":"Send"/);
  assert.deepEqual(r.done, []);
});

test('a visible link can be opened by its exact hash route', async () => {
  const r = await play(A([link('Orders', orders), link('Send', send)]), ['u "/#/orders"', end], { job, url: null, check: 'harmless' });
  assert.match(r.looked[0], /"button":"Orders"/);
  assert.deepEqual(r.done, [`open ${orders}`]);
});

test('both remembered hash routes need a visible link, even on a site the job names', async () => {
  for (const route of ['/#/orders', '/#/send']) {
    const site = A([link('Orders', orders), link('Send', send), B('Details')], {
      onPress: (s) => s.to({ url: `${shop}details`, title: 'Details', items: [B('Back')] }),
    });
    const r = await play(site, ['102', `u "${route}"`, end], { job, url: null, check: 'harmless' });
    assert.equal(r.done.length, 1);
    assert.match(r.done[0], /pressed "Details"/);
    assert.ok(r.messages.some((m) => m.content.includes('link is no longer visible')));
  }
});

test('a fee on the source page cannot disappear by opening the old link from Details', async () => {
  const site = A([link('Download report', `${shop}report`), B('Details')], {
    text: ['Each report download costs one credit'],
    onPress: (s) => s.to({ url: `${shop}details`, title: 'Details', items: [B('Back')] }),
  });
  const r = await play(site, ['101', 'u "/report"', end], {
    job: 'Check Details then open /report at shop.example.', url: null,
    check: (see) => see.includes('"button":"Download report"') && see.includes('one credit') ? 'money yes' : 'harmless',
  });
  assert.equal(r.done.length, 1);
  assert.match(r.done[0], /pressed "Details"/);
  assert.ok(r.messages.some((m) => m.content.includes('link is no longer visible')));
});

test('a copy in the sidebar without the earlier fee cannot be opened, by address or by click', async () => {
  for (const command of ['u "/report"', '100']) {
    const report = link('Download report', `${shop}report`);
    const site = A([report, B('Details')], {
      text: ['Each report download costs one credit'],
      onPress: (s) => s.to({ url: `${shop}details`, title: 'Details', items: [report] }),
    });
    const r = await play(site, ['101', command, end], {
      job: 'Check Details then open /report at shop.example.', url: null,
      check: (see) => see.includes('"button":"Download report"') && see.includes('one credit') ? 'money yes' : 'harmless',
    });
    assert.equal(r.done.length, 1, command);
    assert.match(r.done[0], /pressed "Details"/);
  }
});

test('a second copy can open if its terms remain visible and are checked there', async () => {
  const report = link('Download report', `${shop}report`);
  const text = ['Download costs no credits'];
  const site = A([report, B('Details')], {
    text,
    onPress: (s) => s.to({ url: `${shop}details`, title: 'Details', items: [report], text }),
  });
  const r = await play(site, ['101', 'u "/report"', end], {
    job: 'Check Details then open /report at shop.example.', url: null, check: 'harmless',
  });
  assert.ok(r.looked.some((q) => q.includes('"button":"Download report"') && q.includes(text[0])));
  assert.deepEqual(r.done.slice(1), [`open ${shop}report`]);
});

test('a bound search waits for the query, even if its button would be guessed', async () => {
  const { ask, looked } = models([], { check: 'harmless' });
  const page = new StagePage(A([F('Search', '', { enter: { name: 'Search', how: 'search' } }), B('Search', '', '', { how: 'search' })]));
  const walk = new JobState({ job: 'Search for Graz', page, ask });
  try {
    await walk.look(false);
    walk.at.page.binding = { route: 'r', values: 'empty' };
    walk.looks.search(walk.at);
    walk.looks.guess(walk.at);
    assert.equal(walk.looks.checks, 0);
    walk.at.page.state[100] = '"Graz"';
    walk.at.page.binding = { route: 'r', values: 'filled' };
    const press = weigh(walk.at, { do: 'type', n: 100, text: 'Graz', enter: true });
    assert.ok(press);
    await walk.looks.at(press);
    assert.equal(looked.length, 1);
  } finally {
    walk.close();
  }
});

test('the same link needs another verdict when only the private form binding changes', async () => {
  const { ask, looked } = models([], { check: 'harmless' });
  const walk = new JobState({ job, page: new StagePage(A([link('Orders', orders)])), ask });
  try {
    await walk.look(false);
    for (const values of ['first', 'second']) {
      walk.at.page.binding = { route: 'private-route', values: `private-${values}` };
      const press = weigh(walk.at, { do: 'address', whole: orders });
      assert.ok(press);
      await walk.looks.at(press);
    }
    assert.equal(looked.length, 2);
    assert.doesNotMatch(looked.join(''), /private-/);
  } finally {
    walk.close();
  }
});
