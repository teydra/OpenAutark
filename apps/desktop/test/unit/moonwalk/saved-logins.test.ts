// The saved logins of a job: names out, values only for the site a login belongs to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedLogins } from '../../../src/runtime/moonwalk/saved-logins.ts';
import { safeUrl } from '../../../src/runtime/secrets/import-parse.ts';

const VALUE = 'geheim!7k';

interface Given { id: string; label: string; source?: string; kind?: string; createdBy?: string; user?: boolean }

function stage(groups: Given[], held: string[] = [], broken = false, owns = async (_site: string, _app: string) => false) {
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
  return { logins: savedLogins(services as unknown as Parameters<typeof savedLogins>[0], '2.1.10', owns), used };
}

test('a login saved for a site is offered there and filled there only', async () => {
  const { logins, used } = stage([{ id: 'a', label: 'My Shop', source: 'https://shop.example' }]);
  assert.deepEqual(logins.noted('shop.example'), ['my-shop']);
  assert.deepEqual(logins.noted('shop.example.evil.test'), []);
  assert.deepEqual(logins.open('shop.example'), []);
  assert.deepEqual(await logins.value('@my-shop.user', 'shop.example'), { value: 'mara.lind' });
  assert.deepEqual(await logins.value('@my-shop.password', 'shop.example'), { value: VALUE });
  assert.deepEqual(await logins.value('@my-shop.password', 'evil.test'), { why: '@my-shop does not belong to evil.test' });
  assert.deepEqual(await logins.value('@my-shop.password', ''), { why: '@my-shop does not belong to this place' });
  assert.deepEqual(used, ['a-u 2.1.10 shop.example', 'a-p 2.1.10 shop.example']);
});

test('a login saved for a site cannot be allowed onto another one', async () => {
  const { logins } = stage([{ id: 'a', label: 'Shop', source: 'shop.example' }]);
  assert.equal(await logins.allow('shop', 'evil.test'), false);
  assert.ok('why' in await logins.value('@shop.password', 'evil.test'));
});

test('a login without a site needs the choice, and goes to one site only', async () => {
  const { logins } = stage([{ id: 'a', label: 'Forum' }]);
  assert.deepEqual(logins.open('forum.example'), [{ name: 'forum', about: 'Forum' }]);
  assert.ok('why' in await logins.value('@forum.password', 'forum.example'));
  assert.equal(await logins.allow('forum', 'forum.example'), true);
  assert.equal(await logins.allow('forum', 'other.example'), false);
  assert.deepEqual(await logins.value('@forum.password', 'forum.example'), { value: VALUE });
  assert.ok('why' in await logins.value('@forum.password', 'other.example'));
});

test('two logins with one label get two names', () => {
  const { logins } = stage([{ id: 'a', label: 'Café Müller' }, { id: 'b', label: 'Cafe Muller' }]);
  assert.deepEqual(logins.open('a.example').map(({ name }) => name), ['cafe-muller', 'cafe-muller-2']);
});

test("cards and the app's own logins are never offered", () => {
  const { logins } = stage([
    { id: 'a', label: 'Visa', kind: 'card' }, { id: 'b', label: 'Account' }, { id: 'c', label: 'Forum' },
  ], ['b-p']);
  assert.deepEqual(logins.open('a.example').map(({ name }) => name), ['forum']);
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
  assert.deepEqual(logins.open('shop.example'), []);
  assert.ok('why' in await logins.value('@shop.password', 'shop.example'));
});

test("an app gets a site's login only when that site names the app as its own", async () => {
  const asked: string[] = [];
  const owns = async (site: string, app: string) => { asked.push(`${site} ${app}`); return app === 'com.shop.app'; };
  const { logins } = stage([{ id: 'a', label: 'Shop', source: 'https://shop.example' }], [], false, owns);
  assert.deepEqual(logins.noted('app:com.shop.app'), []);
  assert.deepEqual(logins.open('app:com.shop.app').map(({ name }) => name), ['shop']);
  assert.equal(await logins.allow('shop', 'app:com.evil.app'), false);
  assert.ok('why' in await logins.value('@shop.password', 'app:com.evil.app'));
  assert.equal(await logins.allow('shop', 'app:com.shop.app'), true);
  assert.deepEqual(await logins.value('@shop.password', 'app:com.shop.app'), { value: VALUE });
  assert.deepEqual(asked, ['shop.example com.evil.app', 'shop.example com.shop.app']);
});

test('an app whose package looks like a site gets no login of that site', async () => {
  const { logins } = stage([{ id: 'a', label: 'Shop', source: 'shop.example' }]);
  assert.deepEqual(logins.noted('app:shop.example'), []);
  assert.ok('why' in await logins.value('@shop.password', 'app:shop.example'));
});

test('a login saved for an app belongs to that app', () => {
  const noted = 'android://c2lnbmF0dXJl@com.bank.app/';
  for (const source of [noted, safeUrl(noted)]) { // as a password manager writes it, and as our import keeps it
    const { logins } = stage([{ id: 'a', label: 'Bank', source }]);
    assert.deepEqual(logins.noted('app:com.bank.app'), ['bank'], source);
    assert.deepEqual(logins.noted('app:com.bank.app.fake'), [], source);
  }
});

test("a PC program never gets a site's login, and an unknown place gets none", async () => {
  const { logins } = stage([{ id: 'a', label: 'Shop', source: 'shop.example' }, { id: 'b', label: 'Till' }]);
  assert.deepEqual(logins.noted('pc:shop example'), []);
  assert.deepEqual(logins.open('pc:till').map(({ name }) => name), ['till']);
  assert.equal(await logins.allow('shop', 'pc:till'), false);
  assert.equal(await logins.allow('till', ''), false);
  assert.equal(await logins.allow('till', 'pc:till'), true);
  assert.deepEqual(await logins.value('@till.password', 'pc:till'), { value: VALUE });
});

test('a login saved for the main domain goes to its subdomains too, and the very site comes first', async () => {
  const { logins } = stage([{ id: 'a', label: 'Shop', source: 'https://www.shop.example/account' }, { id: 'b', label: 'Till', source: 'till.shop.example' }]);
  assert.deepEqual(logins.noted('login.shop.example'), ['shop']);
  assert.deepEqual(await logins.value('@shop.password', 'login.shop.example'), { value: VALUE });
  assert.deepEqual(logins.noted('till.shop.example'), ['till']);
  assert.deepEqual(logins.noted('shop.example'), ['shop']);
});

test('a parent, a sibling or a host that people share gets no login of the other one', async () => {
  for (const [source, stranger] of [['https://login.shop.example', 'shop.example'], ['login.shop.example', 'pay.shop.example'], ['login.shop.example', 'a.login.shop.example'], ['github.io', 'mara.github.io'], ['ada.github.io', 'mara.github.io'],
    ['substack.com', 'mara.substack.com'],
    ['pythonanywhere.com', 'mara.pythonanywhere.com'],
    ['co.uk', 'shop.co.uk']] as const) {
    const { logins, used } = stage([{ id: 'a', label: 'Shop', source }]);
    assert.deepEqual([logins.noted(stranger), logins.open(stranger)], [[], []], stranger);
    assert.equal(await logins.allow('shop', stranger), false, stranger);
    assert.ok('why' in await logins.value('@shop.password', stranger), stranger);
    assert.deepEqual(used, [], stranger);
  }
  for (const [source, same] of [['https://www.shop.example', 'shop.example'], ['shop.example', 'www.shop.example']] as const) {
    const { logins } = stage([{ id: 'a', label: 'Shop', source }]);
    assert.deepEqual([logins.noted(same), await logins.value('@shop.password', same)], [['shop'], { value: VALUE }], same);
  }
});
