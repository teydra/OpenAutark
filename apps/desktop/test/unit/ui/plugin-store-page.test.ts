// The store in Settings › Plugins, drawn for real (ui/settings/PluginStore.tsx, PluginFromStore.tsx, store-question.tsx,
// plugin-entry.ts over the stand-ins of test/helpers/plugins-page.ts): what is one's own and what came from the store stand
// apart, the search asks once the typing rests and never shows an older answer, nothing is installed before the person read
// what it can access and ticked it, and an address opens the page at one plugin and does nothing more.
// Owns: these assertions. Never: talks to a runtime or a store.

import assert from 'node:assert/strict';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import type { PluginStoreInfo, StoreLook, StorePlugin } from '../../../src/shared/api/methods-plugin-store.ts';
import { accessOf } from '../../../src/shared/model/plugin-access.ts';
import { test } from '../../helpers/esbuild-gate.ts';
import { page, plugin, settle } from '../../helpers/plugins-page.ts';

const REPO = 'https://github.com/maria-k/tides/tree/abc';
const offered = (name: string, more: Partial<StorePlugin> = {}): StorePlugin => ({
  id: `maria-k.${name}`, title: name[0]!.toUpperCase() + name.slice(1), owner: 'maria-k', url: REPO, dashboard: true, program: false, internet: false,
  listed: '2027-01-05', since: '2027-01-05', ...more,
});
const today = () => new Date().toISOString().slice(0, 10);
const answer = (plugins: StorePlugin[], more: { at?: string; total?: number } = {}) => ({ at: today(), total: plugins.length, plugins, ...more });
const look = (more: Partial<StoreLook> = {}): StoreLook => ({
  step: 'look', id: 'maria-k.tides', shown: 'first', title: 'Tides', owner: 'maria-k', url: REPO, dashboard: true, program: false, internet: false,
  access: [], ask: false, files: 3, bytes: 900, since: '2027-01-05', ...more,
});
const fromStore = (more: Partial<PluginStoreInfo> = {}, info: Partial<PluginInfo> = {}): PluginInfo =>
  plugin('tides', { store: { id: 'maria-k.tides', owner: 'maria-k', url: REPO, since: '2027-01-05', ...more }, ...info });
const code = { file: 'plugin.ts', status: 'running', mark: 'one' } as const;
const done = { step: 'done', plugin: 'tides' } as const;
const until = async (true_: () => boolean) => { for (let tries = 0; !true_() && tries < 60; tries += 1) await settle(); };

test('one\'s own, those from the store and the search stand apart; without one from the store there is no empty list', async () => {
  const at = await page({ list: [plugin('garden'), fromStore()], store: () => answer([offered('clouds')]) });
  assert.match(at.group('settings-plugins'), /Garden/);
  assert.doesNotMatch(at.group('settings-plugins'), /Tides|Clouds/);
  assert.match(at.group('settings-plugins-store'), /From the storeIf a plugin is taken out of the store, Autark switches it off here\. Autark looks for this once a day while it runs\. It cannot undo what a plugin did before\.Tidesby maria-k on GitHub/);
  assert.deepEqual(at.sent('plugins.find'), []);
  await at.tab('Discover');
  await until(() => !!at.group('settings-plugin-search'));
  assert.match(at.text(), /In the store.*Build one with AI/);
  assert.match(at.group('settings-plugin-search'), /no person reads their code\. What you install goes onto the PC this company runs on\. Each install and each star rating is added to a public list, without your name.*Clouds/);
  const none = await page({ list: [], store: () => answer([]) });
  assert.equal(none.group('settings-plugins-store'), '');
  assert.match(none.group('settings-plugins'), /No plugins installed/);
  await none.click('Discover');
  await until(() => !!none.group('settings-plugin-search'));
  assert.match(none.group('settings-plugin-search'), /The store is still empty/);
});

test('an entry says whose it is, its own words as its own, what it is made of, since when, and counts nobody checked', async () => {
  const at = await page({ discover: true, list: [], store: () => answer([
    offered('tides', { about: 'High and low water', internet: true, installs: 12, stars: 4, votes: 3, next: '2027-01-12' }),
    offered('dice', { dashboard: false, program: true, installs: 1, stars: 1, votes: 1 }), offered('plain'),
  ]) });
  const text = at.group('settings-plugin-search');
  assert.match(text, /3 plugins, newest first/);
  assert.match(text, /Tidesby maria-k on GitHubIt says about itself: “High and low water”Has a dashboard that uses the internetIn the store since Jan 5, 2027 · 12 installs, 4 of 5 stars from 3 people, not checkedA newer version comes out on Jan 12, 2027/);
  assert.match(text, /Dice.*?Has a program that can do everything on this PC that you canIn the store since Jan 5, 2027 · 1 install, 1 of 5 stars from 1 person, not checked/);
  assert.match(text, /Plainby maria-k on GitHubHas a dashboardIn the store since Jan 5, 2027Install$/, 'no counts, no empty words');
  assert.doesNotMatch(at.text(), /verified|\bsafe\b|trusted by/i);
  assert.deepEqual(at.links()[0], ['Tides by maria-k on GitHub', REPO]);
  await at.follow('Tides by maria-k on GitHub');
  assert.deepEqual(at.sent('openExternal'), [REPO], 'opened outside the app');
});

test('the search asks once when the typing rests, and an answer that comes late never replaces a newer one', async () => {
  const waiting: Record<string, (found: ReturnType<typeof answer>) => void> = {};
  const at = await page({ discover: true, list: [], restsByHand: true, store: (query) => (query ? new Promise((resolve) => { waiting[query] = resolve; }) : answer([offered('newest')])) });
  assert.deepEqual(at.sent('plugins.find'), [{}]);
  for (const text of ['w', 'wa', 'wat', 'water']) { at.type(text); await settle(20); } // each letter is drawn, as when a person types
  assert.deepEqual(at.sent('plugins.find'), [{}], 'nothing while the typing goes on');
  at.rest();
  await until(() => 'water' in waiting);
  assert.deepEqual(at.sent('plugins.find'), [{}, { query: 'water' }], 'not once per letter');
  assert.match(at.text(), /Looking….*Newest/, 'what was found stays until the answer is here');
  at.type('water plants');
  await settle();
  at.rest();
  await until(() => 'water plants' in waiting);
  waiting['water plants']!(answer([offered('garden')]));
  await settle();
  waiting['water']!(answer([offered('old')]));
  await settle();
  assert.match(at.group('settings-plugin-search'), /1 found.*Garden/);
  assert.doesNotMatch(at.text(), /Old|Newest|Looking/);
});

test('nothing found, more than is shown, and a list older than three days are said', async () => {
  const at = await page({ discover: true, list: [], store: (query) => (query ? answer(query === 'many' ? [offered('one')] : [], { total: query === 'many' ? 70 : 0 }) : answer([offered('one')], { total: 70, at: '2026-12-01' })) });
  assert.match(at.text(), /The 1 newest of 70/);
  assert.match(at.text(), /This list is from Dec 1, 2026, so newer plugins may be missing/);
  at.type('xyz');
  await until(() => at.text().includes('Nothing found'));
  assert.match(at.text(), /Nothing found\. Try other words\./);
  assert.doesNotMatch(at.text(), /This list is from/, 'a list of today needs no day');
  at.type('many');
  await until(() => at.text().includes('best'));
  assert.match(at.text(), /The best 1 of 70 found/);
});

test('a store that does not answer says what to do, keeps the rest of the page and can be asked again', async () => {
  const fails: Record<string, { code: string; message: string; details?: Record<string, unknown> }> = { 'plugins.find': { code: 'unavailable', message: 'fetch failed' } };
  const first = await page({ discover: true, list: [plugin('garden')], store: () => answer([]), fails });
  assert.doesNotMatch(first.text(), /store|Looking/i, 'offline on first use: there might not even be a store yet');
  const link = await page({ list: [], store: () => answer([]), entry: 'maria-k.tides', fails });
  assert.deepEqual(link.sent('plugins.find'), [{ query: 'maria-k.tides' }]);
  assert.doesNotMatch(link.text(), /store|Looking/i, 'nor does a link mean that the store has opened');
  const at = await page({ discover: true, list: [plugin('garden'), fromStore()], store: () => answer([offered('clouds')]), fails });
  assert.match(at.text(), /The store could not be openedThe store can't be reached\. Check that this PC is online, then try again\./);
  assert.match(at.text(), /Build one with AI/);
  assert.doesNotMatch(at.text(), /fetch failed|still empty/);
  fails['plugins.find'] = { code: 'rate_limited', message: '429' };
  await at.click('Try the store again');
  assert.match(at.text(), /GitHub is limiting downloads from this network\. Try again in an hour\./);
  fails['plugins.find'] = { code: 'unavailable', message: '503', details: { answered: 503 } };
  await at.click('Try the store again');
  assert.match(at.text(), /GitHub has a problem just now, so the store can't be read\. Try again in a few minutes\./);
  assert.doesNotMatch(at.text(), /is online/, 'the PC is not at fault');
  delete fails['plugins.find'];
  await at.click('Try the store again');
  assert.match(at.text(), /Clouds/);
  assert.doesNotMatch(at.text(), /could not be opened/);
});

test('a store that is not open yet shows nothing of itself until one searches, then what is installed and that it is not open; it stands there once it has opened', async () => {
  const closed = { at: '', total: 0, plugins: [], notYet: true as const };
  let found: ReturnType<typeof answer> | typeof closed = closed;
  const at = await page({ discover: true, list: [plugin('garden')], store: () => found });
  assert.deepEqual(at.sent('plugins.find'), [{}]);
  assert.match(at.text(), /Build one with AI/);
  assert.ok(at.search(), 'the search is there all the same');
  assert.equal(at.group('settings-plugin-search'), '');
  assert.equal(at.group('settings-plugin-hits'), '');
  assert.doesNotMatch(at.text(), /store|Looking/i);
  await at.filter('gard');
  assert.match(at.group('settings-plugin-hits'), /The public plugin store is not open yet\. 1 installed plugin matches\.GardenInstalledShow/);
  assert.equal(at.group('settings-plugin-search'), '', 'no store results, no error');
  await at.filter('zebra');
  assert.match(at.group('settings-plugin-hits'), /not open yet\. None of your installed plugins matches\./);
  await at.filter('gard');
  await at.click('Show Garden');
  assert.deepEqual(at.went().at(-1), { view: 'settings', section: 'plugins', entry: 'garden' });
  assert.equal(at.group('settings-plugin-hits'), '');
  assert.equal(at.search()!.value ?? at.search()!.attributes.value, '', 'the words are done with');
  assert.match(at.group('settings-plugins'), /Garden/);
  const link = await page({ list: [], store: () => closed, entry: 'maria-k.tides' });
  await until(() => link.sent('plugins.find').length > 0);
  assert.deepEqual(link.sent('plugins.find'), [{ query: 'maria-k.tides' }]);
  assert.equal(link.group('settings-plugin-search'), '', 'nor through an address');
  assert.match(link.group('settings-plugin-hits'), /not open yet\. None of your installed plugins matches\./);
  assert.equal((await page({ discover: true, list: [], store: () => new Promise(() => {}) })).group('settings-plugin-search'), '', 'and nothing before the first answer, which could be this one');
  found = answer([offered('tides')]);
  assert.match((await page({ discover: true, list: [], store: () => found })).group('settings-plugin-search'), /Tides/);
});

test('Install first shows what it can access; with a program nothing goes on before the tick, and the yes sends what was shown', async () => {
  const setup = { discover: true, list: [] as PluginInfo[], store: () => answer([offered('tides', { program: true })]), install: [look({ program: true, ask: true }), () => { setup.list = [fromStore({}, { code })]; return done; }] };
  const at = await page(setup);
  await at.click('Install Tides');
  assert.deepEqual(at.sent('plugins.install'), [{ id: 'maria-k.tides' }], 'the first step only asks');
  assert.match(at.text(), /Install Tides by maria-k\?/);
  for (const sentence of accessOf({ dashboard: true, program: true, internet: false }, 'this PC')) assert.ok(at.text().includes(sentence), sentence);
  assert.match(at.text(), /Its program starts as soon as it is installed\..*I trust maria-k with this/);
  assert.match(at.text().slice(at.text().indexOf('Install Tides by')), /No person read its code\..*Each new install is added to a public list, without your name: the plugin, the time and a key that is the same for everything this Autark adds there\./, 'also where a search put the explanation under the matches');
  assert.equal(at.off('Install'), true, 'not before the tick');
  await at.tick();
  assert.equal(at.off('Install'), false);
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[1], { id: 'maria-k.tides', shown: 'first', agreed: true });
  assert.match(at.group('settings-plugin-search'), /Installed$/);
  await at.tab('Installed');
  assert.match(at.group('settings-plugins-store'), /Tides/);
  assert.doesNotMatch(at.text(), /Install Tides by/);
});

test('what it asks to be filled in stands in the question, with what happens to a key; an update says what is new', async () => {
  const asks = [{ words: 'your town' }, { words: 'from your account at example.com', key: true as const }];
  const at = await page({ discover: true, list: [], store: () => answer([offered('tides', { program: true })]), install: [look({ program: true, ask: true, asks })] });
  await at.click('Install Tides');
  assert.match(at.text(), /Its program waits until the required fields are filled in\./);
  assert.match(at.text(), /It asks you for: "your town", a key "from your account at example\.com"\.Autark keeps the key encrypted, .*The program can use it and send it anywhere\./);
  const update = { grew: [], changes: REPO, changedHere: 0 };
  const newer = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([]), install: [look({ update, asks: asks.slice(0, 1) })] });
  await newer.click('New version of Tides');
  assert.match(newer.text(), /It now also asks you for: "your town"\./);
  assert.doesNotMatch(newer.text(), /public list|No person read/, 'an update is not added');
  assert.doesNotMatch(newer.text(), /keeps the key/);
});

test('installed in another window while the question stands here: the question goes, and does not come back once it is removed', async () => {
  const at = await page({ discover: true, list: [], store: () => answer([offered('tides')]), install: [look()] });
  await at.click('Install Tides');
  assert.match(at.text(), /Install Tides by maria-k\?/);
  await at.hear([fromStore()]);
  assert.doesNotMatch(at.text(), /Install Tides by/);
  assert.match(at.group('settings-plugin-search'), /Installed$/);
  await at.hear([]);
  assert.doesNotMatch(at.text(), /Install Tides by/);
  assert.equal(at.sent('plugins.install').length, 1);
});

test('the only dashboard was taken out: none can stand in the bar, and the line there says why instead of "none yet"', async () => {
  const at = await page({ list: [fromStore({ out: 'broken' })], store: () => answer([]) });
  assert.doesNotMatch(at.text(), /Tides in the bar|You have none yet/);
  assert.match(at.text(), /It is switched off here/);
});

test('without a program and internet there is no box, Cancel installs nothing, and in Secure mode the tick is said to be the yes', async () => {
  const at = await page({ discover: true, list: [], store: () => answer([offered('tides')]), install: [look(), look(), done] });
  await at.click('Install Tides');
  assert.doesNotMatch(at.text(), /I trust|Its program/);
  await at.click('Cancel');
  assert.equal(at.sent('plugins.install').length, 1);
  assert.doesNotMatch(at.text(), /Install Tides by/);
  await at.click('Install Tides');
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[2], { id: 'maria-k.tides', shown: 'first' });
  const secure = await page({ discover: true, list: [], secure: true, store: () => answer([offered('tides')]), install: [look({ program: true, ask: true })] });
  await secure.click('Install Tides');
  assert.match(secure.text(), /Its program starts as soon as it is installed\. Your tick is also the yes Secure mode asks for\./);
});

test('a version that moved between the two steps: nothing was installed, the new one is shown and asks for its own tick', async () => {
  const at = await page({ discover: true, list: [], store: () => answer([offered('tides')]), install: [look({ internet: true, ask: true }), look({ program: true, ask: true, shown: 'second' }), done] });
  await at.click('Install Tides');
  assert.doesNotMatch(at.text(), /meantime/);
  await at.tick();
  await at.click('Install');
  assert.match(at.text(), /A new version came out in the meantime, so nothing was installed\. Here is the new one\..*It has a program of its own/);
  assert.equal(at.off('Install'), true, 'the old tick does not count for it');
  await at.tick();
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[2], { id: 'maria-k.tides', shown: 'second', agreed: true });
});

test('an install that fails says why in its row, in plain words, and can be tried again', async () => {
  const fails: Record<string, { code: string; message: string }> = { 'plugins.install': { code: 'rate_limited', message: '429' } };
  const at = await page({ discover: true, list: [], store: () => answer([offered('tides')]), fails });
  await at.click('Install Tides');
  assert.match(at.group('settings-plugin-search'), /Tidesby maria-k on GitHub.*GitHub is limiting downloads from this network\. Try again in an hour\./);
  fails['plugins.install'] = { code: 'conflict', message: 'Its files on GitHub are not the ones in the store.' };
  await at.click('Install Tides');
  assert.match(at.text(), /Its files on GitHub are not the ones in the store\./, 'what the runtime knows better is said as it says it');
});

test('a new version: what grew, the changes, the files changed here, new code; nothing updates without the person', async () => {
  const update = { grew: ['program' as const], changes: 'https://github.com/maria-k/tides/compare/a...b', changedHere: 2 };
  const at = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([offered('tides')]), install: [look({ program: true, ask: true, update }), done] });
  assert.deepEqual(at.sent('plugins.install'), []);
  await at.click('New version of Tides');
  assert.match(at.text(), /Update Tides by maria-k\? New in this version: a program of its own\..*It has a program of its own.*2 of its files were changed here\. They go to the Recycle Bin, with the old folder\. Files added here stay\./);
  assert.doesNotMatch(at.text().split('Update Tides by')[1]!, /A dashboard can read|A new version is new code/, 'neither what it could do before nor the new program a second time');
  await at.follow('What changed, on GitHub');
  assert.deepEqual(at.sent('openExternal'), [update.changes]);
  assert.equal(at.off('Update'), true);
  await at.tick();
  await at.click('Update');
  assert.deepEqual(at.sent('plugins.install')[1], { id: 'maria-k.tides', shown: 'first', agreed: true });

  const small = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([]), install: [look({ update: { grew: [], changes: update.changes, changedHere: 0 } })] });
  await small.click('New version of Tides');
  assert.doesNotMatch(small.text(), /New in this version|new code|changed here|I trust/);
  assert.equal(small.off('Update'), false);
  const had = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([]), install: [look({ program: true, ask: true, update: { grew: [], changes: update.changes, changedHere: 0 } })] });
  await had.click('New version of Tides');
  assert.match(had.text(), /Update Tides by maria-k\? ?A new version is new code\. It can do everything on this PC that your own programs can\./, 'a program it had before is new code too');
  const online = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([]), install: [look({ internet: true, ask: true, update: { grew: [], changes: update.changes, changedHere: 0 } })] });
  await online.click('New version of Tides');
  assert.match(online.text(), /Update Tides by maria-k\?[^?]*internet[^?]*I trust maria-k with this/, 'the box says what it is for, also when nothing grew');
});

test('taken out of the store: why, nothing but the way back on and Remove, and the way back asks first', async () => {
  const at = await page({ list: [fromStore({ out: 'harmful', update: { since: '2027-01-12' }, stars: 3 }, { code: { ...code, status: 'off' }, problem: 'It is off' })], store: () => answer([]) });
  assert.match(at.group('settings-plugins-store'), /Taken out of the store because it does harm\. It is switched off here, and its folder is still there\./);
  assert.doesNotMatch(at.group('settings-plugins-store'), /Ask an agent|It is off|Its program|Your stars/);
  assert.deepEqual(at.buttons().filter((name) => name.endsWith('Tides')), ['Switch on again Tides', 'Open folder Tides', 'Remove Tides']);
  await at.click('Switch on again Tides');
  assert.match(at.text(), /Switch on Tides again\? Taken out of the store because it does harm\. It can then do what it could before\./);
  assert.deepEqual(at.sent('plugins.again'), []);
  await at.click('Switch on');
  assert.deepEqual(at.sent('plugins.again'), [{ id: 'maria-k.tides' }]);
  for (const [out, words] of [['broken', 'because it does not work'], ['name', 'because of its name'], ['other', 'Taken out of the store.']] as const) {
    assert.ok((await page({ list: [fromStore({ out })] })).text().includes(words), out);
  }
});

test('no longer in the store: it keeps working, gets no updates and takes no stars', async () => {
  const at = await page({ list: [fromStore({ ended: true })], store: () => answer([]) });
  assert.match(at.text(), /Its dashboard is in the barNo longer in the store\. It keeps working here and gets no updates\./);
  assert.ok(at.buttons().includes('Pause Tides'));
  assert.ok(!at.buttons().includes('5 stars'));
});

test('stars: each has a name, the given ones are marked, and a click sends them', async () => {
  const at = await page({ list: [fromStore({ stars: 2 })], store: () => answer([]) });
  assert.deepEqual(at.buttons().filter((name) => /^\d stars?$/.test(name)), ['1 star', '2 stars', '3 stars', '4 stars', '5 stars']);
  assert.deepEqual(at.pressed(), ['2 stars']);
  assert.match(at.text(), /Your stars★★☆☆☆/);
  await at.click('4 stars');
  assert.deepEqual(at.sent('plugins.rate'), [{ id: 'maria-k.tides', stars: 4 }]);
});

test('Discover is a tab even when a plugin is called discover; its escaped address reaches the plugin instead', async () => {
  const list = [plugin('discover')];
  const store = () => answer([offered('clouds')]);
  const tab = await page({ list, store, entry: 'discover' });
  assert.match(tab.text(), /Clouds/);
  assert.deepEqual(tab.sent('plugins.find'), [{}]);
  const one = await page({ list, store, entry: '/discover' });
  assert.deepEqual(one.landed, ['scroll Discover', 'focus Discover']);
  assert.deepEqual(one.sent('plugins.find'), []);
});

test('an address opens the page at one plugin, installed or not, takes the focus there once and does nothing more', async () => {
  const store = (query: string) => answer(query === 'maria-k.tides' ? [offered('tides')] : [offered('clouds')]);
  const there = await page({ list: [plugin('garden')], store, entry: 'maria-k.tides' });
  await until(() => there.landed.length > 0);
  assert.equal(there.search()!.value ?? there.search()!.attributes.value, 'maria-k.tides');
  assert.deepEqual(there.sent('plugins.find'), [{ query: 'maria-k.tides' }], 'asked for this one alone');
  assert.deepEqual(there.landed, ['scroll Tides', 'focus Tides']);
  assert.deepEqual(there.sent('plugins.install'), []);
  assert.doesNotMatch(there.text(), /Install Tides by/);
  await there.hear([plugin('garden')]);
  assert.equal(there.landed.length, 2, 'only once');
  await there.hear([fromStore()]);
  await until(() => there.landed.length >= 4);
  assert.deepEqual(there.landed.slice(2), ['scroll Tides', 'focus Tides'], 'follow it to Installed');
  await there.hear([fromStore()]);
  assert.equal(there.landed.length, 4, 'only once on Installed');

  for (const entry of ['tides', 'maria-k.tides']) {
    const installed = await page({ list: [plugin('garden'), fromStore()], store, entry });
    await until(() => installed.landed.length > 0);
    assert.deepEqual(installed.landed, ['scroll Tides', 'focus Tides'], entry);
    assert.deepEqual(installed.sent('plugins.find'), [], 'an installed link never asks the store');
  }
  const wrong = await page({ list: [], store: () => answer([offered('other')]), entry: 'maria-k.gone' });
  await until(() => wrong.text().includes('This plugin'));
  assert.match(wrong.text(), /This plugin is not in the store\. It was taken out, or the link has a mistake\./);
});

test('who may not change plugins sees what there is and no button that ends in a refusal', async () => {
  const not = ['settings.update', 'plugins.remove', 'plugins.add', 'plugins.install', 'plugins.rate', 'plugins.again', 'files.listPath', 'chats.direct'];
  const at = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([offered('clouds')]), not });
  assert.deepEqual(at.buttons(), []);
  assert.match(at.text(), /A new version came out on Jan 12, 2027/);
  await at.tab('Discover');
  await until(() => at.text().includes('Clouds'));
  assert.match(at.text(), /Clouds/);
  assert.deepEqual(at.buttons(), []);
  assert.deepEqual((await page({ list: [fromStore({ out: 'broken' })], store: () => answer([]), not })).buttons(), []);
});

test('on a phone the same page says that it goes onto the PC', async () => {
  const at = await page({ discover: true, list: [], picks: false, store: () => answer([offered('tides', { program: true })]), install: [look({ program: true, ask: true })] });
  assert.match(at.text(), /What you install goes onto the PC this company runs on\./);
  assert.match(at.text(), /Has a program that can do everything on your PC that you can/);
  await at.click('Install Tides');
  assert.match(at.text(), /can do everything on your PC that you can: open/);
});
