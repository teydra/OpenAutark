// The author id of a plugin (shared/model/external-contacts.ts): plain for one of this device's own person, with the person in
// it for one of somebody else, rebuilt whenever it arrives, and the same again at home.
// Owns: these assertions on the ids alone. Never: the sync that calls it (devices/sync-plugin-author.test.ts), the window
// (ui/plugin-author.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorFrom, externalMemberLabel, externalName, isPluginAuthor, pluginAuthor, pluginKey, pluginLimitKey, pluginOf, pluginOwner } from '../../../src/shared/model/external-contacts.ts';

const LENA = 'per_lena000001';
const TOM = 'per_tom0000001';
const LONGEST = `per_${'z'.repeat(40)}`;

test('a plugin of another person names them, and is no plugin of this PC', () => {
  const theirs = authorFrom(pluginAuthor('focus', 'Focus'), LENA, 'human');
  assert.equal(theirs, `ext:plugin:focus@${LENA}:Focus`);
  assert.deepEqual([pluginOf(theirs), pluginOwner(theirs), isPluginAuthor(theirs)], [undefined, LENA, true]);
  assert.deepEqual([externalName(theirs), externalMemberLabel(theirs)], ['Focus', 'Focus (plugin on another PC)']);
  assert.equal(externalMemberLabel(pluginAuthor('focus', 'Focus')), 'Focus (plugin)');
});

test('a folder name with an @ in it is still a plugin of this PC', () => {
  const own = pluginAuthor(`focus@${LENA}`, 'Focus');
  assert.deepEqual([pluginOf(own), pluginOwner(own)], [`focus@${LENA}`, undefined]);
  assert.equal(pluginOf(authorFrom(own, LENA, 'human')), undefined);
});

test('back at home it is the same to the letter, over one device or two, with the longest title, name and person', () => {
  for (const [id, title] of [['focus', 'Focus'], ['focus', 'W'.repeat(200)], ['focus', '\u{1F33B}'.repeat(80)], ['Über @2 '.repeat(12), 'Garten und Haus, jeden Tag ein wenig mehr als gestern'], ['x'.repeat(255), 'Long name'], ['garden', '']] as const) {
    const own = pluginAuthor(id, title);
    for (const home of [LENA, LONGEST, 'human']) {
      const at = home === 'human' ? LENA : 'human';
      const there = authorFrom(own, home, at);
      assert.equal(pluginOwner(there), home);
      assert.equal(authorFrom(there, at, home), own, 'straight back');
      assert.equal(authorFrom(authorFrom(there, at, TOM), TOM, home), own, 'over a third person');
    }
  }
});

test('what arrives is written anew: a plain title, a readable id or none, a person there can be', () => {
  const from = (id: string) => authorFrom(id, LENA, 'human');
  assert.equal(from(`ext:plugin:focus:${'y'.repeat(5000)}`), `ext:plugin:focus@${LENA}:${'y'.repeat(60)}`);
  assert.equal(from(`ext:plugin:${'x'.repeat(5000)}:Long`), `ext:plugin:@${LENA}:Long`);
  assert.equal(from('ext:plugin:%E0%A4%A:Broken'), `ext:plugin:@${LENA}:Broken`);
  assert.equal(from('ext:plugin:'), `ext:plugin:@${LENA}:Plugin`);
  assert.equal(from('ext:plugin:a:b:Focus (CEO)\n"Boss"'), `ext:plugin:a@${LENA}:Focus CEO Boss`);
  for (const nobody of ['', 'nobody', 'owner', 'system', `${TOM}@human`, 'per_x']) assert.equal(from(`ext:plugin:focus@${nobody}:Focus`), `ext:plugin:focus@${LENA}:Focus`, nobody);
  assert.equal(from(`ext:plugin:focus@${TOM}:Focus`), `ext:plugin:focus@${TOM}:Focus`, 'somebody else\'s stays theirs');
});

test('who is not believed about others names only their own', () => {
  for (const person of ['human', TOM, LENA]) assert.equal(authorFrom(`ext:plugin:focus@${person}:Focus`, LENA), `ext:plugin:focus@${LENA}:Focus`);
});

test('a plugin counts as one under every title, and another person\'s as another one', () => {
  const theirs = (title: string, person = LENA) => authorFrom(pluginAuthor('focus', title), person, 'human');
  assert.equal(pluginKey(theirs('Focus')), pluginKey(theirs('Focus 2')));
  assert.equal(pluginKey(pluginAuthor('focus', 'Focus')), pluginKey(pluginAuthor('focus', 'Focus 2')));
  const all = [theirs('Focus'), theirs('Focus', TOM), pluginAuthor('focus', 'Focus'), pluginAuthor(`focus@${LENA}`, 'Focus'), authorFrom(pluginAuthor('tides', 'Focus'), LENA, 'human')];
  assert.equal(new Set(all.map(pluginKey)).size, all.length);
  assert.equal(pluginKey(authorFrom('ext:plugin:%E0%A4%A:One', LENA)), pluginKey(authorFrom('ext:plugin:%E0%A4%A:Two', LENA)), 'nor does an id nobody can read get around it');
});

test('over all chats another person\'s plugins count together, and each of this PC alone', () => {
  const theirs = (id: string, person = LENA) => authorFrom(pluginAuthor(id, 'Focus'), person, 'human');
  assert.equal(pluginLimitKey(theirs('focus')), pluginLimitKey(theirs('tides')));
  const all = [theirs('focus'), theirs('focus', TOM), pluginAuthor('focus', 'Focus'), pluginAuthor('tides', 'Tides'), pluginAuthor(`@${LENA}`, 'Focus')];
  assert.equal(new Set(all.map(pluginLimitKey)).size, all.length);
});

test('every other author passes as it is', () => {
  for (const id of ['human', LENA, 'ag_mira', 'system', 'ext:tg:42:Ana (Telegram)', '']) assert.deepEqual([authorFrom(id, LENA, 'human'), pluginKey(id)], [id, id]);
});
