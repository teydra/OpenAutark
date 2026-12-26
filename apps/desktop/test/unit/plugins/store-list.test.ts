// The list of the plugin store as the app reads and keeps it: the last good one stays, a bad entry falls out alone, nothing is
// followed or asked for without a reason, and the search.
// Owns: these assertions only. Never: reaches the internet.

import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchRaw, fileUrl, filesUrl, listUrl, outUrl } from '../../../src/runtime/plugins/store/fetch.ts';
import { isStoreId, readEntry, readList, readOut } from '../../../src/runtime/plugins/store/list.ts';
import { foundText } from '../../../src/runtime/plugins/store/words.ts';
import type { World } from './code-helpers.ts';
import { CLICK, install, LIST, look, market, OUT, shop } from './store-helpers.ts';
import { refused } from './plugin-rig.ts';

const FILES = { 'index.html': 'hi' };
const ids = async (w: World, query?: string): Promise<string[]> => (await w.store.find(query)).plugins.map((plugin) => plugin.id);
const later = (w: World): void => { w.state.ahead += 6 * 60_000; };

test('a newer list takes the place of the old one; a lower run, an empty, a broken and an unknown one do not', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.one', FILES);
  assert.deepEqual(await ids(w), ['ada.one']);
  s.put('ada.two', FILES);
  assert.deepEqual(await ids(w), ['ada.one'], 'it is asked again after five minutes, not at every letter');
  later(w);
  assert.equal((await ids(w)).length, 2);
  const good = s.entries;
  for (const [why, body] of [
    ['a lower run', JSON.stringify({ v: 1, run: 3, at: '2026-12-25', plugins: good.slice(0, 1) })],
    ['no plugins', JSON.stringify({ v: 1, run: 999, at: '2026-12-25', plugins: [] })],
    ['none that is right', JSON.stringify({ v: 1, run: 999, at: '2026-12-25', plugins: [{ id: 'x' }] })],
    ['an unknown format', JSON.stringify({ v: 2, run: 999, at: '2026-12-25', plugins: good.slice(0, 1) })],
    ['half of one', JSON.stringify({ v: 1, run: 999, at: '2026-12-25', plugins: good }).slice(0, -20)],
    ['a page', '<html>'], ['nothing', ''], ['an answer without one', 500], ['none there', 404], ['too many questions', 429], ['another address', 302],
  ] as const) {
    s.served.set(LIST, body);
    if (body === 302) s.served.set(`/moved${LIST}`, JSON.stringify({ v: 1, run: 999, at: '2026-12-25', plugins: good.slice(0, 1) }));
    later(w);
    assert.equal((await ids(w)).length, 2, why);
  }
  await w.quit();
  assert.equal((await ids(w.next())).length, 2, 'the last good one is still there after a restart');
});

test('without any list the reason is said', async (t) => {
  for (const [body, code] of [[500, 'unavailable'], [429, 'rate_limited'], ['<html>', 'unavailable'], [302, 'unavailable']] as const) {
    const { s, w } = await market(t);
    s.served.set(LIST, body);
    await assert.rejects(w.store.find(), refused(code), String(body));
  }
  const { s, w } = await market(t);
  s.served.set(LIST, 503);
  await assert.rejects(w.store.find(), { code: 'unavailable', details: { answered: 503 } }, 'the window can say that it is GitHub');
});

test('as long as there never was a list the store is not open yet: no error, also offline and after a restart, and it opens by itself', async (t) => {
  const { s, w } = await market(t);
  const closed = { at: '', total: 0, plugins: [], notYet: true };
  for (const body of [404, JSON.stringify({ v: 1, run: 1, at: '2026-12-25', plugins: [] })]) {
    s.served.set(LIST, body);
    assert.deepEqual(await w.store.find(), closed, String(body));
    assert.match(foundText(await w.store.find('water'), 'water'), /^The plugin store is not open yet: /, 'an agent hears it too, not that nothing was found');
    await assert.rejects(w.store.install('ada.one', CLICK), { code: 'unavailable', message: 'The plugin store is not open yet.' });
  }
  s.served.set(LIST, 500);
  assert.deepEqual(await w.store.find('water'), closed, 'a failure after that changes nothing');
  await w.quit();
  const next = w.next();
  assert.deepEqual(await next.store.find(), closed, 'nor does a restart');
  s.put('ada.one', FILES);
  assert.deepEqual((await next.store.find()).plugins.map(({ id }) => id), ['ada.one'], 'the first list opens it at once');
  s.served.set(LIST, 404);
  later(next);
  assert.deepEqual(await ids(next), ['ada.one'], 'from then on a missing list is a failure, and the last good one stays');
});

test('a list that did not change is not sent again', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.one', FILES);
  await ids(w);
  const etag = (await fetchRaw(listUrl(), 1e6)) as { etag?: string };
  assert.deepEqual(await fetchRaw(listUrl(), 1e6, { etag: etag.etag }), { status: 'same' });
  later(w);
  assert.deepEqual(await ids(w), ['ada.one']);
});

test('an entry that breaks a rule falls out alone', () => {
  const good = { id: 'ada.one', repo: 'ada/plugins', path: 'one', commit: 'a'.repeat(40), hash: 'b'.repeat(64), files: 1, bytes: 2, title: 'One', dashboard: true, program: false, internet: false, listed: '2026-12-20', since: '2026-12-21', installs: 3, stars: 4.5, votes: 2 };
  assert.deepEqual(readEntry(good), good);
  const bad: Array<Record<string, unknown>> = [
    { id: 'one' }, { id: 'Ada.one' }, { id: 'ada.one.two' }, { id: 'ada.nul' }, { id: '../x.y' }, { id: 7 }, { repo: 'ada' }, { repo: 'ada/..' }, { repo: 'ada/x/y' }, { repo: 'ada/x.git' }, { path: '../x' }, { path: '/x' }, { path: undefined },
    { commit: 'main' }, { commit: 'A'.repeat(40) }, { hash: 'b'.repeat(63) }, { files: 0 }, { files: 1.5 }, { files: 100_000 }, { bytes: -1 }, { bytes: 1e12 }, { title: '' }, { title: '\u200b' }, { title: 5 },
    { dashboard: 'yes' }, { program: undefined }, { internet: 1 }, { listed: 'today' }, { since: undefined },
  ];
  for (const patch of bad) assert.equal(readEntry({ ...good, ...patch }), undefined, JSON.stringify(patch));
  const list = readList(JSON.stringify({ v: 1, run: 1, at: '2026-12-25', plugins: [{ ...good, commit: 'main' }, { ...good, id: 'ada.two' }, null, 'x', { ...good, id: 'ada.two', title: 'Twice' }] }));
  assert.deepEqual(list?.plugins.map((entry) => [entry.id, entry.title]), [['ada.two', 'One']]);
  assert.equal(readEntry({ ...good, title: 'A\u202eB\nC' })?.title.includes('\u202e'), false, 'no sign that turns the letters round');
  // The numbers nobody can check do no harm when they are wrong.
  assert.deepEqual([readEntry({ ...good, installs: 'many', stars: 9, votes: -1 })].map((entry) => [entry?.installs, entry?.stars, entry?.votes]), [[0, undefined, 0]]);
  for (const id of ['ada.one', 'a-1.b-2', '7.7']) assert.equal(isStoreId(id), true, id);
});

test('what was taken out: an empty list is a good one, and an unknown reason still takes out', () => {
  assert.equal(readOut('{"v":1,"out":[]}')?.size, 0);
  assert.equal(readOut('{"v":2,"out":[]}'), undefined);
  assert.equal(readOut('{"v":1}'), undefined);
  assert.deepEqual([...readOut(JSON.stringify({ v: 1, out: [{ id: 'ada.one', why: 'harmful', since: '2026-12-25' }, { id: 'ada.two', why: 'new word', since: 5 }, { id: 'x' }] }))!], [
    ['ada.one', { why: 'harmful', since: '2026-12-25' }], ['ada.two', { why: 'other', since: '' }],
  ]);
});

test('a whole id comes first, then titles; at most 50; what was taken out is not found', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.day', FILES, { title: 'Weather' });
  s.put('bob.day', FILES, { title: 'My Day', about: 'All about ada.day and more' });
  s.put('cy.sun', FILES, { title: 'Day', listed: '2026-12-01' });
  assert.deepEqual(await ids(w, 'ada.day'), ['ada.day', 'bob.day']);
  assert.deepEqual(await ids(w, ' DAY '), ['cy.sun', 'bob.day', 'ada.day']);
  assert.deepEqual(await ids(w, 'bob my'), ['bob.day']);
  assert.deepEqual(await ids(w, 'nothing like it'), []);
  s.out([{ id: 'ada.day', why: 'broken', since: '2026-12-25' }]);
  later(w);
  assert.deepEqual(await ids(w, 'ada.day'), ['bob.day']);
  s.entries = Array.from({ length: 60 }, (_, number) => ({ ...s.entries[0], id: `ada.x${number}` }));
  s.list();
  later(w);
  const many = await w.store.find();
  assert.deepEqual([many.total, many.plugins.length], [60, 50]);
});

test('nothing is asked for without a reason: not at the start, not by the list of plugins, and once a day only while one is here', async (t) => {
  const { s, w } = await market(t, { files: { 'mine/index.html': 'mine' } });
  s.put('ada.one', FILES);
  await w.plugins.list();
  await w.store.tick();
  assert.equal(s.asked.length, 0, 'without a plugin of the store there is no daily look');
  await install(w, 'ada.one');
  w.state.ahead += 25 * 3_600_000;
  s.asked.length = 0;
  await w.plugins.list();
  assert.equal(s.asked.length, 0);
  await w.store.tick();
  assert.deepEqual([...s.asked].sort(), [LIST, OUT].sort());
  await w.store.tick();
  assert.equal(s.asked.length, 2, 'once a day');
  s.served.set(OUT, 500);
  w.state.ahead += 25 * 3_600_000;
  await w.store.tick();
  s.asked.length = 0;
  w.state.ahead += 3_600_000;
  await w.store.tick();
  assert.ok(s.asked.includes(OUT), 'one that failed is tried again');
});

test('the addresses: only raw.githubusercontent.com, and another one only in a test run', async (t) => {
  await shop(t);
  assert.match(listUrl(), /^http:\/\/127\.0\.0\.1:/);
  const data = process.env.WORKFORCE_TEST_DATA;
  delete process.env.WORKFORCE_TEST_DATA;
  try {
    const raw = 'https://raw.githubusercontent.com/';
    assert.deepEqual([listUrl(), outUrl(), filesUrl('ab')], [`${raw}teydra/autark-plugins/index/plugins.json`, `${raw}teydra/autark-plugins/main/out.json`, `${raw}teydra/autark-plugins/index/files/ab.txt`]);
    assert.equal(fileUrl({ repo: 'ada/plugins', commit: 'c0', path: 'My Day' }, 'art/a b#?.png'), `${raw}ada/plugins/c0/My%20Day/art/a%20b%23%3F.png`);
    assert.equal(fileUrl({ repo: 'ada/day', commit: 'c0', path: '' }, 'index.html'), `${raw}ada/day/c0/index.html`);
  } finally { process.env.WORKFORCE_TEST_DATA = data; }
});

test('a download stops at the size it was given', async (t) => {
  const s = await shop(t);
  s.served.set('/long', 'x'.repeat(300_000));
  assert.deepEqual(await fetchRaw(`${s.base}long`, 1000), { status: 'over' });
  assert.equal(((await fetchRaw(`${s.base}long`, 300_000)) as { bytes: Uint8Array }).bytes.length, 300_000);
});

test('a plugin that left the store keeps working and says so', async (t) => {
  const { s, w } = await market(t);
  s.put('ada.one', FILES);
  s.put('ada.two', FILES);
  await install(w, 'ada.one');
  s.entries = s.entries.filter((entry) => entry.id !== 'ada.one');
  s.list();
  later(w);
  await w.store.find();
  const store = (await w.plugins.list())[0].store;
  assert.deepEqual([store?.ended, store?.out, store?.update], [true, undefined, undefined]);
  assert.match((await w.plugins.open('one')).html, /hi/, 'and it opens');
  await assert.rejects(look(w, 'ada.one'), refused('not_found', /no longer in the store/));
  await assert.rejects(w.store.install('ada.none', CLICK), refused('not_found', /no plugin with this name/));
});
