// The store in Settings › Plugins, drawn for real (ui/settings/PluginStore.tsx, PluginFromStore.tsx, store-question.tsx,
// plugin-entry.ts over the stand-ins of test/helpers/plugins-page.ts): what is installed stands in one list, wherever it
// came from, and what the store offers under it, the search asks once the typing rests and never shows an older answer, nothing is installed before the person read
// what it can access and ticked it, and an address opens the page at one plugin and does nothing more.
// Owns: these assertions. Never: talks to a runtime or a store.

import assert from 'node:assert/strict';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import type { PluginStoreInfo, StoreLook, StorePlugin } from '../../../src/shared/api/methods-plugin-store.ts';
import { accessOf } from '../../../src/shared/model/plugin-access.ts';
import { test } from 'node:test';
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

test('the search asks once when the typing rests, and an answer that comes late never replaces a newer one', async () => {
  const waiting: Record<string, (found: ReturnType<typeof answer>) => void> = {};
  const at = await page({ list: [], restsByHand: true, store: (query) => (query ? new Promise((resolve) => { waiting[query] = resolve; }) : answer([offered('newest')])) });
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

test('a store that does not answer says what to do, keeps the rest of the page and can be asked again', async () => {
  const fails: Record<string, { code: string; message: string; details?: Record<string, unknown> }> = { 'plugins.find': { code: 'unavailable', message: 'fetch failed' } };
  const first = await page({ list: [plugin('garden')], store: () => answer([]), fails });
  assert.doesNotMatch(first.text(), /store|Looking/i, 'offline on first use: there might not even be a store yet');
  const link = await page({ list: [], store: () => answer([]), entry: 'maria-k.tides', fails });
  assert.deepEqual(link.sent('plugins.find'), [{ query: 'maria-k.tides' }]);
  assert.doesNotMatch(link.text(), /store|Looking/i, 'nor does a link mean that the store has opened');
  const at = await page({ list: [plugin('garden'), fromStore()], store: () => answer([offered('clouds')]), fails });
  assert.doesNotMatch(at.text(), /could not be opened/, 'who only looks at the page searched nothing that could be missing');
  await at.filter('clouds');
  await until(() => at.text().includes('could not be opened'));
  assert.match(at.text(), /The store could not be openedThe store can't be reached\. Check that this PC is online, then try again\./);
  assert.match(at.text(), /Build with AI/);
  assert.doesNotMatch(at.text(), /fetch failed|still empty/);
  fails['plugins.find'] = { code: 'rate_limited', message: '429' };
  await at.click('Try the store again');
  await until(() => at.text().includes('is limiting'));
  assert.match(at.text(), /GitHub is limiting downloads from this network\. Try again in an hour\./);
  fails['plugins.find'] = { code: 'unavailable', message: '503', details: { answered: 503 } };
  await at.click('Try the store again');
  await until(() => at.text().includes('has a problem'));
  assert.match(at.text(), /GitHub has a problem just now, so the store can't be read\. Try again in a few minutes\./);
  assert.doesNotMatch(at.text(), /is online/, 'the PC is not at fault');
  delete fails['plugins.find'];
  await at.click('Try the store again');
  await until(() => at.text().includes('Clouds'));
  assert.match(at.text(), /Clouds/);
  assert.doesNotMatch(at.text(), /could not be opened/);
});

test('Install first shows what it can access; with a program nothing goes on before the tick, and the yes sends what was shown', async () => {
  const setup = { list: [] as PluginInfo[], store: () => answer([offered('tides', { program: true })]), install: [look({ program: true, ask: true }), () => { setup.list = [fromStore({}, { code })]; return done; }] };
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
  assert.match(at.group('settings-plugins'), /Tides/);
  assert.doesNotMatch(at.text(), /Install Tides by/);
});

test('a version that moved between the two steps: nothing was installed, the new one is shown and asks for its own tick', async () => {
  const at = await page({ list: [], store: () => answer([offered('tides')]), install: [look({ internet: true, ask: true }), look({ program: true, ask: true, shown: 'second' }), done] });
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
  const at = await page({ list: [], store: () => answer([offered('tides')]), fails });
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
  assert.match(at.group('settings-plugins'), /Taken out of the store because it does harm\. It is switched off here, and its folder is still there\./);
  assert.doesNotMatch(at.group('settings-plugins'), /Ask an agent|It is off|Its program|Your stars/);
  assert.deepEqual(at.buttons('settings-plugins'), ['Switch on again Tides']);
  assert.deepEqual(at.menu('Tides'), ['Switch on again', 'Open folder', 'Remove']);
  await at.click('Switch on again Tides');
  assert.match(at.text(), /Switch on Tides again\? Taken out of the store because it does harm\. It can then do what it could before\./);
  assert.deepEqual(at.sent('plugins.again'), []);
  await at.click('Switch on');
  assert.deepEqual(at.sent('plugins.again'), [{ id: 'maria-k.tides' }]);
  for (const [out, words] of [['broken', 'because it does not work'], ['name', 'because of its name'], ['other', 'Taken out of the store.']] as const) {
    assert.ok((await page({ list: [fromStore({ out })] })).text().includes(words), out);
  }
});

test('who may not change plugins sees what there is and no button that ends in a refusal', async () => {
  const not = ['settings.update', 'plugins.remove', 'plugins.add', 'plugins.install', 'plugins.rate', 'plugins.again', 'files.listPath', 'chats.direct'];
  const at = await page({ list: [fromStore({ update: { since: '2027-01-12' } })], store: () => answer([offered('clouds')]), not });
  assert.match(at.text(), /A new version came out on Jan 12, 2027/);
  await until(() => at.text().includes('Clouds'));
  assert.match(at.text(), /Clouds/);
  assert.deepEqual(at.buttons(), ['Open Tides'], 'to look at it is no change');
  assert.deepEqual(at.menu('Tides'), []);
  assert.deepEqual((await page({ list: [fromStore({ out: 'broken' })], store: () => answer([]), not })).buttons(), []);
});
