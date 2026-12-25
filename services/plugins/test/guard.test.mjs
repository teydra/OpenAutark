// Many plugins gone from the list at once: they stay as they stood, everything else goes through, and whoever comes back
// goes on where they were. Also what is stopped while a plugin of theirs is out as harmful.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { barredBy } from '../rules.mjs';
import { note } from '../versions.mjs';
import { listing, PAGE, world } from './fake-github.mjs';

const worlds = [];
const fresh = () => { const w = world(); worlds.push(w); return w; };
test.after(() => { for (const w of worlds) w.clean(); });
const jan = (day) => `2027-01-${String(day).padStart(2, '0')}`;
const LETTERS = 'abcdefghjkmn';
const ID = 'usera.tool';
const FILE = `plugins/${ID}.json`;
const ids = (w) => w.read('plugins.json').plugins.map(({ id }) => id).sort();
const hide = (w, letters, isPrivate = true) => { for (const repo of w.repos.values()) if ([...letters].some((letter) => repo.name === `user${letter}/tool`)) repo.isPrivate = isPrivate; };
const outJson = (...out) => ({ 'out.json': JSON.stringify({ v: 1, out: out.map(([id, why]) => ({ id, why, since: jan(2) })) }) });

/** Twelve accounts with one plugin each, in the store since 1 January. */
async function twelve() {
  const w = fresh();
  for (const letter of LETTERS) w.listed(`user${letter}`, 'tool', PAGE(`Tool ${letter}`), 20 + LETTERS.indexOf(letter));
  await w.run(jan(1));
  return w;
}
const FIRST_SIX = [...'abcdef'].map((letter) => `user${letter}.tool`);

test('two accounts cannot stop the run: what we took out goes, what is new comes in, the vanished one stays', async () => {
  const w = fresh();
  w.listed('eve', 'helper', PAGE('Helper'), 1);
  w.listed('carl', 'bad', PAGE('Bad'), 2);
  await w.run(jan(1));
  const eve = w.entry('eve.helper');
  w.toMain(outJson(['carl.bad', 'harmful']));
  [...w.repos.values()].find(({ name }) => name === 'eve/helper').isPrivate = true;
  w.listed('bob', 'notes', PAGE('Notes'), 3);
  // with a new listing the store does not lose everything it offers, but everything that it had
  const { held, summary, log } = await w.run(jan(2));
  assert.deepEqual(ids(w), ['bob.notes', 'eve.helper']);
  assert.deepEqual(w.entry('eve.helper'), eve, 'to the letter');
  assert.deepEqual(held, ['eve.helper']);
  assert.match(summary, /^run 2: 2 plugins, .*, 1 held from the last list$/);
  assert.ok(log.some((text) => text.includes('stay as they stood') && text.endsWith(': eve.helper')));
});

test('six of twelve gone at once stay, and with them everything else goes on', async () => {
  const w = await twelve();
  const before = Object.fromEntries(FIRST_SIX.map((id) => [id, w.entry(id)]));
  w.push('userg/tool', PAGE('Tool g', 'two'));
  await w.run(jan(2));
  hide(w, 'abcdef');
  w.toMain({ ...outJson(['userh.tool', 'broken']), 'plugins/userj.tool.json': undefined });
  w.listed('zoe', 'day', PAGE('Day'));
  for (let day = 3; day <= 9; day++) {
    const { held } = await w.run(jan(day));
    assert.deepEqual(held, FIRST_SIX);
    assert.deepEqual(ids(w), [...FIRST_SIX, 'userg.tool', 'userk.tool', 'userm.tool', 'usern.tool', 'zoe.day']);
  }
  for (const id of FIRST_SIX) {
    assert.deepEqual(w.entry(id), before[id]);
    assert.ok(existsSync(path.join(w.index, 'files', `${before[id].hash}.txt`)));
  }
  assert.deepEqual([w.entry('userg.tool').commit, w.entry('userg.tool').since], [w.head('userg/tool'), jan(2)], 'another one still gets its new version out');
  // what we take out and what its author deletes goes also when it is one of the held ones
  w.toMain({ ...outJson(['userh.tool', 'broken'], ['usera.tool', 'broken']), 'plugins/userb.tool.json': undefined });
  await w.run(jan(10));
  assert.ok(!ids(w).includes('usera.tool') && !ids(w).includes('userb.tool'));
});

test('a person lets them go; five gone at once go without one, and so do authors who leave', async () => {
  const w = await twelve();
  hide(w, 'abcde'); // what one account at most can do
  assert.deepEqual((await w.run(jan(2))).held, []);
  assert.equal(ids(w).length, 7);
  hide(w, 'abcde', false);
  await w.run(jan(3));
  hide(w, 'abcdef');
  assert.equal((await w.run(jan(4))).held.length, 6);
  const { held } = await w.run(jan(5), { allowSmaller: true });
  assert.deepEqual([held, ids(w).length], [[], 6]);
  w.toMain(Object.fromEntries([...'ghjkmn'].map((letter) => [`plugins/user${letter}.tool.json`, undefined])));
  assert.deepEqual((await w.run(jan(6))).held, []);
  assert.deepEqual(ids(w), []);
});

test('the last plugin of a small store does not go in silence', async () => {
  const w = fresh();
  w.listed('usera', 'tool', PAGE('Tool'));
  await w.run(jan(1));
  hide(w, 'a');
  assert.deepEqual((await w.run(jan(2))).held, [ID]);
  assert.deepEqual(ids(w), [ID]);
});

test('a held one that comes back has its old version, and the days of its new one begin that day', async () => {
  const w = await twelve();
  const first = w.head('usera/tool');
  w.push('usera/tool', PAGE('Tool a', 'two'));
  await w.run(jan(2));
  assert.equal(w.entry(ID).next, jan(9));
  hide(w, 'abcdef');
  await w.run(jan(3));
  assert.ok(FIRST_SIX.every((id) => !('next' in w.entry(id))), 'the list promises nothing of a held one');
  const third = w.push('usera/tool', PAGE('Tool a', 'three'));
  hide(w, 'abcdef', false);
  await w.run(jan(4));
  assert.deepEqual([w.entry(ID).commit, w.entry(ID).listed, w.entry(ID).since], [first, jan(1), jan(1)]);
  for (let day = 5; day <= 10; day++) {
    await w.run(jan(day));
    assert.equal(w.entry(ID).commit, first, jan(day));
  }
  await w.run(jan(11));
  assert.deepEqual([w.entry(ID).commit, w.entry(ID).since], [third, jan(4)]);
});

// A version waits so that people can look at it. Each way hides it on the days between, and shows it again on its day.
const HIDDEN = {
  'its repository is private': [(w) => hide(w, 'a'), (w) => hide(w, 'a', false)],
  'its listing is gone': [(w) => w.toMain({ [FILE]: undefined }), (w) => w.toMain({ [FILE]: listing('usera/tool') }, 90)],
  'its listing points to a private repository': [(w) => { w.repo('usera/other', PAGE('Tool a'), { isPrivate: true }); hide(w, 'a'); w.toMain({ [FILE]: listing('usera/other') }); }, (w) => { hide(w, 'a', false); w.toMain({ [FILE]: listing('usera/tool') }, 90); }],
  'its listing points to the repository of somebody else': [(w) => { hide(w, 'a'); w.toMain({ [FILE]: listing('userb/tool') }); }, (w) => { hide(w, 'a', false); w.toMain({ [FILE]: listing('usera/tool') }, 90); }],
  'its listing points to an empty repository': [(w) => { w.repo('usera/other'); hide(w, 'a'); w.toMain({ [FILE]: listing('usera/other') }); }, (w) => { hide(w, 'a', false); w.toMain({ [FILE]: listing('usera/tool') }, 90); }],
  'its repository belongs to somebody else': [(w) => { [...w.repos.values()].find(({ name }) => name === 'usera/tool').owner = w.account('zoe'); }, (w) => { [...w.repos.values()].find(({ name }) => name === 'usera/tool').owner = w.account('usera'); }],
};
for (const [way, [away, back]] of Object.entries(HIDDEN)) {
  test(`a version does not wait while ${way}`, async () => {
    const w = await twelve();
    const old = w.entry(ID).commit;
    const bad = w.push('usera/tool', PAGE('Tool a', 'bad'));
    await w.run(jan(2));
    await away(w);
    for (let day = 3; day <= 8; day++) await w.run(jan(day));
    await back(w);
    for (let day = 9; day <= 15; day++) {
      await w.run(jan(day));
      assert.equal(w.entry(ID).commit, old, jan(day));
    }
    await w.run(jan(16));
    assert.deepEqual([w.entry(ID).commit, w.entry(ID).since], [bad, jan(9)]);
  });
}

test('what waits in the repository before goes when the listing moves to another one', async () => {
  const w = await twelve();
  const old = w.entry(ID).commit;
  w.push('usera/tool', PAGE('Tool a', 'bad'));
  await w.run(jan(2));
  w.repo('usera/other', PAGE('Tool a', 'good'));
  w.toMain({ [FILE]: listing('usera/other') }, 90);
  await w.run(jan(3));
  for (let day = 4; day <= 9; day++) {
    await w.run(jan(day));
    assert.equal(w.entry(ID).commit, old, jan(day));
  }
  await w.run(jan(10));
  assert.deepEqual([w.entry(ID).commit, w.entry(ID).since], [w.head('usera/other'), jan(3)]);
});

test('a listing that moves within its repository loses no day, and GitHub in trouble costs none', async () => {
  const w = await twelve();
  const files = { ...PAGE('Tool a', 'two'), 'new/index.html': PAGE('Tool a', 'two')['index.html'] };
  w.push('usera/tool', files);
  w.toMain({ [FILE]: listing('usera/tool', 'new') }, 90);
  await w.run(jan(2));
  assert.equal(w.entry(ID).next, jan(9));
  w.push('usera/tool', { 'app/index.html': files['new/index.html'] });
  w.toMain({ [FILE]: listing('usera/tool', 'app') }, 90);
  await w.run(jan(3));
  w.fault = (address, body) => (body?.includes?.('...R }') ? new Response('', { status: 502 }) : undefined);
  await w.run(jan(4)).catch(() => {});
  w.fault = undefined;
  await w.run(jan(9));
  assert.deepEqual([w.entry(ID).commit, w.entry(ID).since, w.entry(ID).path], [w.head('usera/tool'), jan(2), 'app']);
});

test('one version a day waits, the newest, and each keeps its own day', () => {
  const version = (hash) => ({ hash, title: hash, commit: hash, repo: 'usera/tool', repoId: 1, path: '' });
  let row = note({}, version('first'), jan(1));
  for (const [hash, day] of [['a', 2], ['b', 2], ['c', 3], ['d', 3], ['e', 3]]) row = note(row, version(hash), jan(day));
  assert.deepEqual(row.noted.map(({ hash, seen }) => [hash, seen]), [['b', jan(2)], ['e', jan(3)]]);
  assert.deepEqual(note(row, version('b'), jan(4)).noted.map(({ hash, seen }) => [hash, seen]), [['b', jan(2)]], 'the folder put back');
});

// Each way back brings a version that nobody has seen. None of them may put it out at once.
const WAYS = {
  'to another repository of theirs': (w) => { w.repo('usera/other', PAGE('Tool a', 'new')); w.toMain({ [FILE]: listing('usera/other') }, 90); return 'usera/other'; },
  'with its repository made anew': (w) => { [...w.repos.values()].find(({ name }) => name === 'usera/tool').gone = true; w.repo('usera/tool', PAGE('Tool a', 'new')); return 'usera/tool'; },
  'with the listing deleted and added again between two runs': (w) => { w.push('usera/tool', PAGE('Tool a', 'new')); w.toMain({ [FILE]: undefined }); w.toMain({ [FILE]: listing('usera/tool') }, 90); return 'usera/tool'; },
  'with the listing gone for a day': async (w) => { w.push('usera/tool', PAGE('Tool a', 'new')); w.toMain({ [FILE]: undefined }); await w.run(jan(4)); assert.ok(!ids(w).includes(ID)); w.toMain({ [FILE]: listing('usera/tool') }, 90); return 'usera/tool'; },
};
for (const [way, back] of Object.entries(WAYS)) {
  test(`a held one that comes back ${way} waits like everybody`, async () => {
    const w = await twelve();
    const old = w.entry(ID);
    hide(w, 'abcdef');
    await w.run(jan(3));
    const name = await back(w);
    hide(w, 'a', false);
    for (let day = 5; day <= 11; day++) {
      await w.run(jan(day));
      assert.deepEqual([w.entry(ID).hash, w.entry(ID).listed, w.entry(ID).since], [old.hash, jan(1), jan(1)], jan(day));
    }
    await w.run(jan(12));
    assert.deepEqual([w.entry(ID).commit, w.entry(ID).since], [w.head(name), jan(5)]);
  });
}

test('a file that was away and is refused when it comes back stays out, whatever the last list held', async () => {
  const w = await twelve();
  w.toMain({ [FILE]: undefined });
  await w.run(jan(2));
  w.push('usera/tool', PAGE('Tool b')); // the title of somebody else
  w.toMain({ [FILE]: listing('usera/tool') }, 90);
  await w.run(jan(3));
  assert.ok(!ids(w).includes(ID));
});

test('a file that was away comes back without a title that was taken meanwhile', async () => {
  const w = await twelve();
  w.toMain({ [FILE]: undefined });
  await w.run(jan(2));
  w.listed('zoe', 'day', PAGE('Tool a'));
  await w.run(jan(3));
  w.push('usera/tool', PAGE('Something else'));
  w.toMain({ [FILE]: listing('usera/tool') }, 90);
  for (let day = 4; day <= 10; day++) {
    await w.run(jan(day));
    assert.ok(!ids(w).includes(ID), 'its old version has the title of zoe.day now, and the new one waits');
  }
  await w.run(jan(11));
  assert.deepEqual([w.entry(ID).title, w.entry(ID).since], ['Something else', jan(4)]);
});

test('a title that waits is taken: nobody else gets it, neither with a new listing nor with a new version', async () => {
  const w = await twelve();
  w.push('usera/tool', PAGE('Garden'));
  await w.run(jan(2));
  w.push('userb/tool', PAGE('Garden'));
  w.listed('zoe', 'day', PAGE('Garden'), 91);
  const { notes } = await w.run(jan(3));
  assert.deepEqual(notes.map(({ id }) => id), ['userb.tool', 'zoe.day']);
  await w.run(jan(9));
  assert.deepEqual([w.entry(ID).title, w.entry('userb.tool').title, w.entry('zoe.day')], ['Garden', 'Tool b', undefined]);
  w.push('usera/tool', PAGE('Kitchen'));
  await w.run(jan(10));
  w.repo('yan/two', PAGE('Kitchen'));
  assert.equal(await w.answer(w.request('yan', { 'plugins/yan.two.json': listing('yan/two') })), 'refused');
  assert.match(w.said(w.pulls.size), /already/);
});

test('while a plugin is out as harmful, nothing new comes from its account or its repository, and then it does', async () => {
  const w = fresh();
  w.repo('eve/all', { 'one/index.html': '<title>One</title>', 'two/index.html': '<title>Two</title>', 'three/index.html': '<title>Three</title>' });
  w.repo('eve/more', PAGE('More'));
  w.toMain({ 'plugins/eve.one.json': listing('eve/all', 'one') }, 1);
  w.toMain({ 'plugins/eve.two.json': listing('eve/all', 'two') }, 2);
  w.listed('bob', 'notes', PAGE('Notes'), 3);
  await w.run(jan(1));
  const two = w.entry('eve.two').commit;
  w.push('eve/all', { 'one/index.html': '<title>One</title>', 'two/index.html': '<title>Two</title>!', 'three/index.html': '<title>Three</title>' });
  w.push('bob/notes', PAGE('Notes', 'two'));
  w.toMain(outJson(['eve.one', 'harmful']));
  w.toMain({ 'plugins/eve.more.json': listing('eve/more') }, 4); // past the request, so the run has to say it as well
  const { notes } = await w.run(jan(2));
  assert.deepEqual(ids(w), ['bob.notes', 'eve.two']);
  assert.deepEqual(notes.map(({ request, id }) => [request, id]), [[2, 'eve.two'], [4, 'eve.more']]);
  for (const { sentences } of notes) assert.match(sentences.join(), /taken out of the store as harmful/);
  assert.deepEqual([w.entry('eve.two').commit, w.entry('eve.two').next, w.entry('bob.notes').next], [two, undefined, jan(9)]);
  await w.run(jan(12));
  assert.equal(w.entry('eve.two').commit, two);

  w.toMain({ 'plugins/eve.more.json': undefined });
  const more = () => w.request('eve', { 'plugins/eve.more.json': listing('eve/more') });
  const moved = () => w.request('eve', { 'plugins/eve.two.json': listing('eve/all', 'three') });
  for (const request of [more(), moved()]) {
    assert.equal(await w.answer(request), 'refused');
    assert.match(w.said(request), /taken out of the store as harmful/);
  }
  assert.equal(await w.answer(w.request('eve', { 'plugins/eve.two.json': undefined })), 'merged', 'to leave is always free');
  w.toMain({ 'plugins/eve.two.json': listing('eve/all', 'two') }, 2);

  // another reason bars nobody, and neither does the line once it is gone
  w.toMain(outJson(['eve.one', 'broken']));
  assert.equal(await w.answer(more()), 'merged');
  await w.run(jan(13));
  assert.ok(ids(w).includes('eve.more'));
  assert.equal(w.entry('eve.two').next, jan(20), 'its wait begins when it may come in');
});

test('who is barred: the account by its number, the repository by its own, also one of a version from before', () => {
  const rows = { 'eve.one': { owner: 7, repoId: 70, pin: { repoId: 71 }, noted: [{ repoId: 72 }] }, 'bob.new': { noted: [] } };
  const repo = (owner, id) => ({ id, owner: { id: owner } });
  const barred = barredBy(new Map([['eve.one', 'harmful'], ['bob.new', 'harmful'], ['no.row', 'harmful']]), rows);
  for (const [owner, id] of [[7, 1], [1, 70], [1, 71], [1, 72]]) assert.notEqual(barred(repo(owner, id)), '');
  assert.equal(barred(repo(1, 1)), '');
  assert.equal(barred({ id: undefined, owner: {} }), '', 'a row without an owner bars nobody by accident');
  assert.equal(barredBy(new Map([['eve.one', 'name']]), rows)(repo(7, 70)), '');
});

test('the comment goes under the request that listed the plugin, not under one that changed the file later', async () => {
  const w = await twelve();
  w.repo('usera/other', PAGE('Tool b'));
  w.toMain({ [FILE]: listing('usera/other') }, 90);
  const { notes } = await w.run(jan(2));
  assert.deepEqual(notes.map(({ request, id }) => [request, id]), [[20, ID]]);
  assert.equal(JSON.parse(readFileSync(path.join(w.index, 'state/plugins.json'), 'utf8')).plugins[ID].request, 20);
});
