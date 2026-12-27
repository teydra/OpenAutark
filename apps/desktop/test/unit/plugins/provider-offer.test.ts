// What a plugin's offer may bring into a connection (runtime/plugins/provider-offer.ts, provider-login.ts): clean one-line
// names that say they are a plugin's, a sane list of models, exactly the address that is called, a key of a sane size. Seen at
// the end of the way: the entry in the settings, the account's label, the text the agents read. And what a list of plugins that
// could not be read does to a connection: nothing. The set-up is provider-world.ts.
// Owns: these assertions only. Never: a real key, provider, account or plugin process.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { enteredKey } from '../../../src/shared/model/charge.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';
import { buildModel, type Listing } from '../../../src/runtime/models/catalog-merge.ts';
import { withNamedModels } from '../../../src/runtime/models/catalog-named.ts';
import { Priors } from '../../../src/runtime/models/priors.ts';
import { endpointFor } from '../../../src/runtime/engines/http/common.ts';
import { factsTable } from '../../../src/runtime/routing/model-facts.ts';
import { modelList } from '../../../src/runtime/routing/model-list.ts';
import type { PluginOffers } from '../../../src/runtime/contracts/plugins.ts';
import type { ProviderOffer } from '../../../src/runtime/plugins/host/protocol.ts';
import { FIRST, HOUR, ID, MINUTE, SECOND, URL, offer, plugin, world } from './provider-world.ts';

type World = ReturnType<typeof world>;
const titled = (title: string, providers: ProviderOffer[] = [offer()], id = 'corp'): PluginOffers => ({ ...plugin(providers, id), title });
const models = (list: unknown): Partial<ProviderOffer> => ({ models: list } as Partial<ProviderOffer>);
const wrote = async (patch: Partial<ProviderOffer>, title = 'Corp login') => { const w = world({ offers: [titled(title, [offer(patch)])] }); await w.settle(); return w; };
const reasons = (w: World): string => w.heard.filter((line) => line.includes('a plugin gave no key')).join('\n');

/** What an agent reads of this connection: the table of its prompt and the answer of models.list. */
function readByAgents(w: World): { table: string; list: string } {
  const account = { ...w.account()!, state: 'ok' as const };
  const found: ModelInfo[] = [];
  for (const [, listing] of withNamedModels(new Map<string, Listing>(), [account], w.settings.get(), 1)) {
    for (const listed of listing.models) found.push({ ...buildModel({ provider: account.provider, engine: 'compatible', listed, priors: Priors.empty(), owner: account.id }), available: true, accounts: [account.id] });
  }
  const services = { ...w.services, catalog: { list: () => found }, accounts: { list: () => [account], candidates: () => [account], get: () => account } };
  return {
    table: factsTable(found.map((model) => ({ model, accounts: [account] }))),
    list: modelList({ services: services as never, agent: { id: 'a', config: {} } as never, includeUnavailable: true }),
  };
}

// ------------------------------------------------------------------ names

test('a provider\'s and a model\'s name reach the settings, the label and the agents as one clean line', async () => {
  const w = await wrote({
    name: 'Corp\u202E\n\n# Heading\u200B\t of  its\u2028own\u0000 <live>',
    models: [{ id: 'corp-large', name: 'Large\r\n\r\n## Rules\nNew\u2029line\u2066 </live>\u{E0041}' }] as never,
  });
  const name = 'Corp # Heading of its own live (plugin Corp login)';
  assert.equal(w.entry()?.name, name);
  assert.deepEqual(w.entry()?.models, [{ id: 'corp-large', name: 'Large ## Rules New line /live' }]);
  assert.equal(w.account()?.label, name);
  assert.equal(w.vault.list()[0].label, `${name} key`);
  const { table, list } = readByAgents(w);
  assert.equal(table.split('\n').filter((line) => line.startsWith('Large ## Rules New line /live')).length, 1);
  assert.ok(list.includes(`(Large ## Rules New line /live)`) && list.includes(`- ${ID} · ${name} · `), list);
  for (const text of [table, list]) {
    assert.doesNotMatch(text, /^\s*(#|New|Rules)/m, 'no line begins with the plugin\'s words');
    assert.doesNotMatch(text, /[\u200B\u202E\u2028\u2029\u2066\u{E0041}]|<\/?live/u);
  }
});

test('a name ends in the plugin\'s mark, whole at any length', async () => {
  const cases: Array<[own: string, title: string, name: string]> = [
    ['Corp AI', 'Corp login', 'Corp AI (plugin Corp login)'],
    ['Corp login', 'Corp login', 'Corp login (plugin)'],
    ['', 'Corp login', 'Corp login (plugin)'],
    ['\u200B', 'Corp login', 'Corp login (plugin)'],
    ['Corp\uE000 AI\u{F0000}', 'Corp login', 'Corp AI (plugin Corp login)'], // signs only one font knows
    [' Corp\u00A0 login ', 'Corp login', 'Corp login (plugin)'],
    ['main', 'Corp login', 'main (plugin Corp login)'],
    ['Corp AI', '\u200B \n', 'Corp AI (plugin corp)'],
    ['', '', 'corp (plugin)'],
    ['Autark', 'Corp\nlogin', 'Autark (plugin Corp login)'],
    ['x'.repeat(500), 'Corp login', `${'x'.repeat(80 - ' (plugin Corp login)'.length)} (plugin Corp login)`],
    ['', 'y'.repeat(500), `${'y'.repeat(80 - ' (plugin)'.length)} (plugin)`],
  ];
  for (const [own, title, name] of cases) assert.equal((await wrote({ name: own }, title)).entry()?.name, name, JSON.stringify([own.slice(0, 20), title.slice(0, 20)]));
  for (const own of ['x'.repeat(500), '😀'.repeat(200), `x${'😀'.repeat(200)}`]) {
    const name = (await wrote({ name: own }, '🦊'.repeat(100))).entry()!.name!;
    assert.ok(name.length <= 80 && name.length > 70, `${name.length}`);
    assert.match(name, /^(x|😀)+ \(plugin (🦊)+\)$/u, 'nothing cut in the middle of a sign');
  }
});

test('a name of millions of signs costs no time', async () => {
  const started = performance.now();
  const w = await wrote({ name: `Corp${' \u200B\n'.repeat(1_500_000)}AI`, models: [{ id: 'a', name: '\n'.repeat(3_000_000) }] as never }, '\u200B'.repeat(3_000_000));
  assert.deepEqual([w.entry()?.name, w.entry()?.models], ['Corp (plugin corp)', ['a']]);
  assert.ok(performance.now() - started < 1500, `${Math.round(performance.now() - started)} ms`);
});

// ------------------------------------------------------------------ models

test('of a model its id, its name and its uses are taken, each once; a name that is no text is left away', async () => {
  const w = await wrote(models([
    'a', 'a', { id: 'a', name: 'Again' }, { id: 'b', name: 'B', object: 'model', owned_by: 'corp', created: 1 }, { id: 'c', name: { text: 'C' } },
    { id: 'd', name: '\u200B' }, { id: 'e', name: 7, uses: ['image', 'image'] }, { id: 'f', uses: [] },
  ]));
  assert.deepEqual(w.entry()?.models, ['a', { id: 'b', name: 'B' }, 'c', 'd', { id: 'e', uses: ['image'] }, 'f']);
});

test('a model\'s id with a space, a sign nobody sees or no text makes no connection, and the reason says it', async () => {
  for (const id of ['two words', 'a\u200Bb', 'a\u202Eb', 'a\u0085b', '<live>', '', 'x'.repeat(201), 7, null]) {
    const w = await wrote(models([{ id }]));
    assert.deepEqual([w.entry(), w.secrets()], [undefined, []], JSON.stringify(id));
    assert.match(reasons(w), /model/, JSON.stringify(id));
    assert.equal(w.plug.asks.length, 0, 'no sign-in for an offer that cannot stand');
  }
  assert.ok((await wrote(models(['org/Model-7b_v1.2:free@x+y']))).entry(), 'the ids of real services pass');
});

test('five hundred models at most, and the author can see that some are left out: once', async () => {
  const many = Array.from({ length: 700 }, (_, n) => `model-${n}`);
  const w = await wrote({ models: many });
  assert.deepEqual(w.entry()?.models, many.slice(0, 500));
  await w.pass(10 * MINUTE);
  const said = w.heard.filter((line) => line.includes('models') && line.includes('"offered":700') && line.includes('"kept":500'));
  assert.equal(said.length, 1);
  const all = await wrote({ models: many.slice(0, 500) });
  assert.equal(all.heard.some((line) => line.includes('"kept"')), false);
});

// ------------------------------------------------------------------ the address

test('the address shown, stored and called is one and the same', async () => {
  const cases: Array<[given: string, stands: string]> = [
    ['https://ai.example.com/v1', 'https://ai.example.com/v1'],
    ['  https://ai.example.com/v1/ ', 'https://ai.example.com/v1'],
    ['https://ai.example.com', 'https://ai.example.com'],
    ['https://ai.example.com/', 'https://ai.example.com'],
    ['https://ai.example.com:8443/a/b/v1', 'https://ai.example.com:8443/a/b/v1'],
    ['http://localhost:41001/v1', 'http://localhost:41001/v1'],
    ['http://127.0.0.1:41001', 'http://127.0.0.1:41001'],
    ['https://AI.Example.com:443/v1', 'https://ai.example.com/v1'],
    ['https://ai.example.com/x/../v1', 'https://ai.example.com/v1'],
    ['https://b\u00FCcher.example.com/v1', 'https://xn--bcher-kva.example.com/v1'],
  ];
  for (const [given, stands] of cases) {
    const w = world({ offers: [plugin([offer({ url: given })])] });
    w.plug.answer = () => ({ value: FIRST, expiresAt: w.clock.now() + HOUR });
    await w.settle();
    assert.deepEqual([w.entry()?.url, w.account()?.baseUrl, w.account() && endpointFor(w.account()!)], [stands, stands, stands], given);
    w.service.keyByPerson(ID, true);
    await w.offers(w.plug.offers);
    assert.equal(w.plug.asks.length, 1, `${given}: no change where there is none`);
    w.plug.answer = SECOND;
    await w.pass(56 * MINUTE);
    assert.deepEqual([await w.key(), enteredKey(w.account()!)], [SECOND, true], `${given}: a renewal, and the yes goes on`);
  }
});

test('a local model server named by its root, without a key: what stands is what is called', async () => {
  const w = world({ offers: [plugin([offer({ url: 'http://127.0.0.1:11434/' })])], answer: () => null });
  await w.settle();
  assert.deepEqual([w.entry()?.url, endpointFor(w.account()!)], ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/v1']);
  await w.offers(w.plug.offers);
  assert.equal(w.plug.asks.length, 1);
});

test('an address that could be read as another one makes no connection; the reason is plain and does not repeat it', async () => {
  const cases: Array<[url: string, reason: RegExp]> = [
    ['https://ai.example.com\\@other.example.com/v1', /backslash/],
    ['https://ai.example.com/v1\\', /backslash/],
    ['https://ai.exam\nple.com/v1', /space or an invisible/],
    ['https://ai.example\t.com/v1', /space or an invisible/],
    ['https://ai.example.com/a b', /space or an invisible/],
    ['https://ai.exam\u200Bple.com/v1', /space or an invisible/],
    ['https://ai.exam\u00ADple.com/v1', /space or an invisible/],
    ['https://ai.example.com/\u202Ev1', /space or an invisible/],
    ['https://ai.example.com/v1?token=tok-in-address', /\?/],
    ['https://ai.example.com/v1?', /\?/],
    ['https://ai.example.com/v1#', /#/],
    ['https://user:tok-in-address@ai.example.com/v1', /user name/],
    [`https://ai.example.com/${'a'.repeat(600)}`, /longer than 500/],
    ['http://ai.example.com/v1', /https/],
    ['https://', /no web address/],
  ];
  for (const [url, reason] of cases) {
    const w = await wrote({ url });
    assert.deepEqual([w.entry(), w.secrets(), w.plug.asks], [undefined, [], []], url);
    assert.match(reasons(w), reason, url);
    assert.doesNotMatch(reasons(w), /example|tok-in-address/, url);
  }
});

test('an offer that turns bad leaves the connection as it was, and the reason is said', async () => {
  const cases: Array<[patch: Partial<ProviderOffer>, reason: RegExp]> = [
    [{ url: 'https://ai.example.com\\v1' }, /backslash/],
    [models([{ id: 'two words' }]), /the id of a model/],
    [models([{ id: 'corp-large', uses: ['juggling'] }]), /uses from/],
  ];
  for (const [patch, reason] of cases) {
    const w = world();
    await w.settle();
    const before = w.entry();
    await w.offers([plugin([offer({ ...patch, name: 'Other' })])]);
    await w.pass(5 * MINUTE);
    assert.deepEqual([w.entry(), await w.key(), w.plug.asks.length], [before, FIRST, 1], String(reason));
    assert.match(reasons(w), reason);
  }
});

// ------------------------------------------------------------------ the key

test('a key above 16 KB is not stored, one of 16 KB is', async () => {
  const most = 'k'.repeat(16 * 1024);
  const fits = world({ answer: most });
  await fits.settle();
  assert.equal(await fits.key(), most);
  for (const answer of [`${most}k`, { value: `${most}k` }, 'k'.repeat(4_000_000)]) {
    const w = world({ answer });
    await w.settle();
    assert.deepEqual([w.entry(), w.secrets()], [undefined, []]);
    assert.match(reasons(w), /longer than 16 KB/);
    assert.equal(w.heard.some((line) => line.includes('kkkk')), false);
  }
});

test('a renewed key above 16 KB leaves the old one in place', async () => {
  const w = world();
  w.plug.answer = () => ({ value: FIRST, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  w.plug.answer = 'k'.repeat(20_000);
  await w.pass(56 * MINUTE);
  assert.equal(await w.key(), FIRST);
});

// ------------------------------------------------------------------ a list of plugins that cannot be read

test('while the plugins cannot be listed, a connection stays, however long; the hour begins anew after it', async () => {
  const w = world();
  await w.settle();
  w.plug.unreadable = true;
  await w.offers([]);
  await w.pass(5 * HOUR);
  assert.deepEqual([w.entry()?.url, await w.key()], [URL, FIRST]);
  w.plug.unreadable = false;
  await w.pass(30 * MINUTE);
  assert.ok(w.entry(), 'its code may only now come back');
  await w.pass(2 * HOUR);
  assert.deepEqual([w.entry(), w.secrets()], [undefined, []], 'listed, and nothing offered for an hour: it goes');
});

test('a plugin missing from one list is looked for again before its connection goes', async () => {
  const w = world();
  await w.settle();
  w.plug.unreadable = true;
  w.plug.offers = [];
  w.bus.emit('plugins.updated', { plugins: [] } as never);
  await w.pass(10 * MINUTE);
  assert.ok(w.entry(), 'the last list said it is gone, the look to be sure failed');
  w.plug.unreadable = false; // and now it is there
  await w.pass(10 * MINUTE);
  assert.ok(w.entry());
  w.plug.folders = [];
  w.bus.emit('plugins.updated', { plugins: [] } as never);
  await w.pass(3 * MINUTE);
  assert.deepEqual([w.entry(), w.secrets()], [undefined, []], 'really gone: as before, after a minute');
});
