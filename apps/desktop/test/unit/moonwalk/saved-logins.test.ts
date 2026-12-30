// The saved logins of a job: names out, values only for the site a login belongs to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedLogins } from '../../../src/runtime/moonwalk/saved-logins.ts';

const VALUE = 'geheim!7k';

interface Given { id: string; label: string; source?: string; kind?: string; createdBy?: string; user?: boolean }

function stage(groups: Given[], held: string[] = [], broken = false) {
  const used: string[] = [];
  const ref = (g: Given) => ({ id: g.id, label: g.label, kind: g.kind ?? 'login' });
  const services = {
    db: { all: (sql: string) => (sql.includes('FROM accounts') ? held.map((id) => ({ id })) : []) },
    settings: { get: () => ({}) },
    secrets: {
      groups: () => groups.map((g) => ({ ...ref(g), source: g.source, createdBy: g.createdBy, createdAt: 1 })),
      list: () => groups.flatMap((g) => [
        ...(g.user === false ? [] : [{ id: `${g.id}-u`, label: 'u', kind: 'text', field: 'username', group: ref(g), createdAt: 1 }]),
        { id: `${g.id}-p`, label: 'p', kind: 'password', field: 'password', group: ref(g), createdAt: 1 },
      ]),
      use: async (id: string, agent: string, host?: string) => {
        if (broken) throw new Error(`cannot open ${VALUE}`);
        used.push(`${id} ${agent} ${host}`);
        return id.endsWith('-u') ? 'mara.lind' : VALUE;
      },
    },
  };
  return { logins: savedLogins(services as unknown as Parameters<typeof savedLogins>[0], '2.1.10'), used };
}

test('a login saved for a site is offered there and filled there only', async () => {
  const { logins, used } = stage([{ id: 'a', label: 'My Shop', source: 'https://shop.example' }]);
  assert.deepEqual(logins.noted('shop.example'), ['my-shop']);
  assert.deepEqual(logins.noted('shop.example.evil.test'), []);
  assert.deepEqual(logins.open(), []);
  assert.deepEqual(await logins.value('@my-shop.user', 'shop.example'), { value: 'mara.lind' });
  assert.deepEqual(await logins.value('@my-shop.password', 'shop.example'), { value: VALUE });
  assert.deepEqual(await logins.value('@my-shop.password', 'evil.test'), { why: '@my-shop does not belong to evil.test' });
  assert.deepEqual(await logins.value('@my-shop.password', ''), { why: '@my-shop does not belong to this place' });
  assert.deepEqual(used, ['a-u 2.1.10 shop.example', 'a-p 2.1.10 shop.example']);
});

test('a login saved for a site cannot be allowed onto another one', async () => {
  const { logins } = stage([{ id: 'a', label: 'Shop', source: 'shop.example' }]);
  logins.allow('shop', 'evil.test');
  assert.ok('why' in await logins.value('@shop.password', 'evil.test'));
});

test('a login without a site needs the choice, and goes to one site only', async () => {
  const { logins } = stage([{ id: 'a', label: 'Forum' }]);
  assert.deepEqual(logins.open(), [{ name: 'forum', about: 'Forum' }]);
  assert.ok('why' in await logins.value('@forum.password', 'forum.example'));
  logins.allow('forum', 'forum.example');
  logins.allow('forum', 'other.example');
  assert.deepEqual(await logins.value('@forum.password', 'forum.example'), { value: VALUE });
  assert.ok('why' in await logins.value('@forum.password', 'other.example'));
});

test('two logins with one label get two names', () => {
  const { logins } = stage([{ id: 'a', label: 'Café Müller' }, { id: 'b', label: 'Cafe Muller' }]);
  assert.deepEqual(logins.open().map(({ name }) => name), ['cafe-muller', 'cafe-muller-2']);
});

test("cards and the app's own logins are never offered", () => {
  const { logins } = stage([
    { id: 'a', label: 'Visa', kind: 'card' }, { id: 'b', label: 'Account' }, { id: 'c', label: 'Forum' },
  ], ['b-p']);
  assert.deepEqual(logins.open().map(({ name }) => name), ['forum']);
});

test('what is missing or unreadable is told without a value', async () => {
  const none = stage([{ id: 'a', label: 'Shop', source: 'shop.example', user: false }]).logins;
  assert.deepEqual(await none.value('@shop.user', 'shop.example'), { why: '@shop has no user name saved' });
  assert.deepEqual(await none.value('@nobody.password', 'shop.example'), { why: 'there is no login @nobody.password' });
  const broken = stage([{ id: 'a', label: 'Shop', source: 'shop.example' }], [], true).logins;
  const answer = await broken.value('@shop.password', 'shop.example');
  assert.ok('why' in answer && !answer.why.includes(VALUE));
});

test('a store that cannot be read gives no logins and breaks no job', async () => {
  const services = { db: { all: () => { throw new Error('locked'); } }, secrets: {}, settings: {} };
  const logins = savedLogins(services as unknown as Parameters<typeof savedLogins>[0], '2.1.10');
  assert.deepEqual(logins.noted('shop.example'), []);
  assert.deepEqual(logins.open(), []);
  assert.ok('why' in await logins.value('@shop.password', 'shop.example'));
});
