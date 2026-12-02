// The cookie merge hook of the root browser:<agent> (devices/files/cookies.ts; the kind that uses it:
// devices/sync/kinds/browser.ts): a state on top of another, what went since the last shared state as removals carried on
// until the cookie or key is there again, and with a base only what is unchanged here takes the incoming state.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeStates, putIn, removals, without } from '../../../src/runtime/devices/files/index.ts';
import { digestOf } from '../../../src/runtime/devices/sync/kinds/browser.ts';

const cookie = (name: string, value: string, domain = 'example.com') => ({ name, value, domain, path: '/' });
const site = (origin: string, ...items: Array<[string, string]>) => ({ origin, localStorage: items.map(([name, value]) => ({ name, value })) });

test('a state on top of another: a cookie or a site both hold is the newer one, what only the profile has stays', () => {
  const mine = { cookies: [cookie('sid', 'old'), cookie('only-here', 'x', 'b.example')], origins: [{ origin: 'https://a.example', localStorage: [{ name: 'k', value: 'old' }] }, { origin: 'https://b.example', localStorage: [] }] };
  const theirs = { cookies: [cookie('sid', 'new'), cookie('sid', 'other-site', 'c.example')], origins: [{ origin: 'https://a.example', localStorage: [{ name: 'k', value: 'new' }] }] };
  const merged = mergeStates(mine, theirs);
  assert.deepEqual(merged.cookies, [cookie('sid', 'new'), cookie('only-here', 'x', 'b.example'), cookie('sid', 'other-site', 'c.example')]);
  assert.deepEqual(merged.origins.map((origin) => origin.origin), ['https://a.example', 'https://b.example']);
  assert.deepEqual((merged.origins[0] as { localStorage: unknown }).localStorage, [{ name: 'k', value: 'new' }]);
});

test('what went since the last shared state is a removal – a cookie, and a storage key of a site that was open; it is carried on until it is there again', () => {
  const shared = { cookies: [cookie('sid', 'v1'), cookie('keep', 'k')], origins: [site('https://a.example', ['token', 't1'], ['theme', 'dark']), site('https://closed.example', ['token', 'c1'])] };
  const now = { cookies: [cookie('keep', 'k')], origins: [site('https://a.example', ['theme', 'dark'])] };
  const first = removals(shared, now);
  assert.deepEqual(first.cookies.map((entry) => entry.k), ['sid\nexample.com\n/']);
  assert.deepEqual(first.keys.map((entry) => `${entry.o} ${entry.n}`), ['https://a.example token'], 'a site that was not open says nothing about its keys');
  assert.ok(!JSON.stringify(first).includes('v1') && !JSON.stringify(first).includes('t1'), 'a removal names no value');
  assert.deepEqual(removals({ ...now, removed: first }, now), first, 'carried on with the next state');
  const back = removals({ ...now, removed: first }, { cookies: [cookie('keep', 'k'), cookie('sid', 'v2')], origins: [site('https://a.example', ['token', 't2'])] });
  assert.deepEqual(back.cookies, [], 'signed in again: no removal any more');
  assert.deepEqual(back.keys.map((entry) => entry.n), ['theme']);
  assert.deepEqual(removals(undefined, now), { cookies: [], keys: [] });
  const mine = { cookies: [cookie('sid', 'v1'), cookie('other', 'x')], origins: [site('https://a.example', ['token', 't1'], ['own', 'o'])] };
  assert.deepEqual(without(mine, first), { cookies: [cookie('other', 'x')], origins: [site('https://a.example', ['own', 'o'])] });
  const later = { cookies: [cookie('sid', 'set here later')], origins: [site('https://a.example', ['token', 'set here later'])] };
  assert.deepEqual(without(later, first), later, 'a copy with another value was set here later: it stays');
  assert.deepEqual(without(mine, { cookies: 'x', keys: [{ o: 1 }] } as never), mine, 'a malformed list removes nothing');
});

test('with a base, only what is unchanged here takes the incoming state; a sign-out here does not come back; partitioned cookies stay apart', () => {
  const base = { cookies: [cookie('a', '1'), cookie('b', '1')], origins: [site('https://s.example', ['k', '1']), site('https://t.example', ['k', '1'])], removed: { cookies: [{ k: 'gone\nexample.com\n/', h: '' }], keys: [] } };
  const mine = { cookies: [cookie('a', '1'), cookie('b', 'changed here')], origins: [site('https://s.example', ['k', '1']), site('https://t.example', ['k', 'changed here'])] };
  const incoming = { cookies: [cookie('a', '2'), cookie('b', '2'), cookie('new', 'n')], origins: [site('https://s.example', ['k', '2']), site('https://t.example', ['k', '2']), site('https://closed.example', ['k', '2'])] };
  const out = putIn(mine, incoming, base);
  assert.deepEqual(out.cookies, [cookie('a', '2'), cookie('b', 'changed here'), cookie('new', 'n')]);
  assert.deepEqual(out.origins, [site('https://s.example', ['k', '2']), site('https://t.example', ['k', 'changed here']), site('https://closed.example', ['k', '2'])]);
  assert.deepEqual(putIn(mine, incoming).cookies, [cookie('a', '2'), cookie('b', '2'), cookie('new', 'n')], 'no base yet: the incoming state goes on top');
  const signedOut = removals({ cookies: [cookie('sid', 'v1')], origins: [] }, { cookies: [], origins: [] });
  assert.deepEqual(putIn({ cookies: [], origins: [] }, { cookies: [cookie('sid', 'v1')], origins: [] }, { cookies: [], origins: [], removed: signedOut }).cookies, [], 'the value I signed out of');
  assert.deepEqual(putIn({ cookies: [], origins: [] }, { cookies: [cookie('sid', 'v2')], origins: [] }, { cookies: [], origins: [], removed: signedOut }).cookies, [cookie('sid', 'v2')], 'a new sign-in there');
  const parted = (top: string) => ({ ...cookie('p', top, 'cdn.example'), partitionKey: top });
  assert.equal(mergeStates({ cookies: [parted('https://one.example')], origins: [] }, { cookies: [parted('https://two.example')], origins: [] }).cookies.length, 2);
});

test('a state\'s content is the same whatever its order and its removals; another value is another content', () => {
  const one = { cookies: [cookie('a', '1'), cookie('b', '2')], origins: [site('https://s.example', ['x', '1'], ['y', '2']), site('https://t.example')] };
  const shuffled = { cookies: [cookie('b', '2'), cookie('a', '1')], origins: [site('https://t.example'), site('https://s.example', ['y', '2'], ['x', '1'])], removed: { cookies: [{ k: 'c', h: 'h' }], keys: [] } };
  assert.equal(digestOf(one), digestOf(shuffled));
  assert.notEqual(digestOf(one), digestOf({ ...one, cookies: [cookie('a', '1'), cookie('b', '3')] }));
});
