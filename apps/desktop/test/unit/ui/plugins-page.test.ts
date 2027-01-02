// Settings › Plugins (ui/settings/PluginsPage.tsx, PluginAdd.tsx), drawn for real: one page with a search, what is installed and
// the row to build one; what few people need is behind a ⋯. What the page says is what holds – what is paused, what may use the
// internet, what needs a fix, that the connection is gone –, each action sends exactly its one call, and a device without the
// rights sees the list and nothing that changes it. The real
// page, its controls and plugins/plugins.ts run here (bundled with esbuild, in node:vm over a small DOM stand-in); the
// connection, the session and the settings are stand-ins that record each call.
// Owns: these assertions. Never: talks to a runtime.

import assert from 'node:assert/strict';
import type { PluginField } from '../../../src/shared/api/methods-plugin-settings.ts';
import type { PluginCodeInfo, PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { PAGES_MAY } from '../../../src/runtime/security/page-calls.ts';
import { test } from 'node:test';
import { page, plugin } from '../../helpers/plugins-page.ts';

test('the menu of a row takes its dashboard out of this device\'s bar and nothing else, and brings it back', async () => {
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 })] });
  assert.deepEqual(at.menu('Garden'), ['Take out of the bar', 'Pause', 'Open folder', 'Remove']);
  await at.fromMenu('Garden', 'Take out of the bar');
  assert.match(at.text(), /GardenNot in the barOpenWeatherOpen/, 'its row stays, at its place, and says so');
  assert.deepEqual(at.menu('Garden'), ['Show in the bar', 'Pause', 'Open folder', 'Remove'], 'the plugin goes on working');
  await at.fromMenu('Weather', 'Take out of the bar');
  await at.fromMenu('Garden', 'Show in the bar');
  assert.doesNotMatch(at.text(), /GardenNot in the bar/);
  assert.deepEqual(at.calls(), [['garden'], ['garden', 'weather'], ['weather']].map((off) => ['settings.update', { plugins: { bars: { self: { off } } } }]));

  const paused = await page({ list: [plugin('garden', { paused: true })], saved: { paused: ['garden'] } });
  assert.deepEqual(paused.menu('Garden'), ['Resume', 'Open folder', 'Remove'], 'nothing that could stand in the bar');
  assert.match(paused.text(), /GardenPaused on this PC/);
});

test('Pause, Resume and Open folder each send their one call; Resume is in sight, as a paused plugin waits for it', async () => {
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 }), plugin('old', { paused: true, createdAt: 3 })], saved: { paused: ['old'] } });
  await at.fromMenu('Garden', 'Pause');
  await at.click('Resume Old');
  await at.fromMenu('Garden', 'Open folder');
  assert.deepEqual(at.calls(), [
    ['settings.update', { plugins: { paused: ['old', 'garden'] } }],
    ['settings.update', { plugins: { paused: ['garden'] } }],
    ['open', 'C:\\Autark\\plugins\\garden'],
  ]);
});

test('Remove asks in the row and says what goes and what stays; a refusal stands in the row', async () => {
  const at = await page({ list: [plugin('garden')], fails: { 'plugins.remove': 'A file in it is open in another app' } });
  await at.fromMenu('Garden', 'Remove');
  assert.match(at.text(), /Remove Garden\?/);
  assert.match(at.text(), /Its folder goes to the Recycle Bin, and what it saved is deleted\. What it wrote in chats and tasks stays, and so does everything it put or started elsewhere on this PC\./);
  assert.deepEqual(at.calls(), [], 'nothing before the answer');
  await at.click('Remove');
  assert.deepEqual(at.calls(), [['plugins.remove', { id: 'garden' }]]);
  assert.match(at.text(), /A file in it is open in another app/);
  const browser = await page({ list: [plugin('garden')], picks: false });
  await browser.fromMenu('Garden', 'Remove');
  assert.match(browser.text(), /Recycle Bin, or to plugins\/\.removed on a computer without one, and what it saved is deleted\..* elsewhere on your PC\./);
  const mac = await page({ list: [plugin('garden')], os: 'mac' });
  await mac.fromMenu('Garden', 'Remove');
  assert.match(mac.text(), /Its folder goes to the Trash, and/);
});

test('Add a folder: the window\'s own dialog, then one call, then the row of what was added; a closed dialog adds nothing', async () => {
  const at = await page({ list: [plugin('garden')], picks: 'D:\\garden' });
  await at.folder();
  assert.deepEqual(at.calls(), [], 'first the row says what it does');
  assert.match(at.group('settings-plugins-add'), /Add a folderChoose the folder with its files, and Autark copies it\./);
  await at.click('Choose a folder');
  assert.deepEqual(at.calls(), [['pickFolder', 'plugin'], ['plugins.add', { path: 'D:\\garden' }]]);
  assert.deepEqual(at.went(), [{ view: 'settings', section: 'plugins', entry: 'garden' }]);
  assert.equal(at.group('settings-plugins-add'), '', 'its row is done with');
  const closed = await page({ list: [plugin('garden')], picks: null });
  await closed.folder();
  await closed.click('Choose a folder');
  assert.deepEqual(closed.calls(), [['pickFolder', 'plugin']]);
  assert.deepEqual(closed.went(), []);
  await closed.click('Cancel adding a folder');
  assert.equal(closed.group('settings-plugins-add'), '');
});

test('Add a folder with a program: what it can do is read first, and only the second click copies it', async () => {
  const [asked, yes] = [['plugins.add', { path: 'D:\\dice' }], ['plugins.add', { path: 'D:\\dice', program: true }]];
  const at = await page({ list: [], picks: 'D:\\dice', program: true });
  await at.folder();
  await at.click('Choose a folder');
  assert.deepEqual(at.calls(), [['pickFolder', 'plugin'], asked], 'the runtime copied nothing');
  assert.match(at.text(), /Add dice\? It has a program of its own, and that can do everything on this PC that you can: .* It starts as soon as you add it\./);
  await at.click('Cancel');
  assert.doesNotMatch(at.text(), /Add dice\?/);
  assert.equal(at.calls().length, 2);
  assert.deepEqual(at.went(), [], 'still here');
  await at.click('Choose a folder');
  await at.click('Add and start it');
  assert.deepEqual(at.calls().slice(2), [['pickFolder', 'plugin'], asked, yes]);
  assert.deepEqual(at.went(), [{ view: 'settings', section: 'plugins' }]);
  const secure = await page({ list: [], picks: 'D:\\dice', program: true, secure: true });
  await secure.folder();
  await secure.click('Choose a folder');
  assert.match(secure.text(), /It starts only after your yes in Settings › Plugins\./);
  assert.ok(secure.buttons().includes('Add it') && !secure.buttons().includes('Add and start it'));
});

test('without the connection the list read last stays, says so, and nothing in it can be changed', async () => {
  const list = [plugin('garden'), plugin('old', { paused: true, createdAt: 2 })];
  const at = await page({ list, offline: true });
  assert.match(at.text(), /Not connected to this PC\. This is the list as it was read last; changes need the connection\.GardenOldPaused on this PC/);
  assert.deepEqual(at.buttons('settings-plugins'), [], 'no action on a row');
  assert.deepEqual(at.menu('Garden'), [], 'and none in its menu');
  const bare = await page({ offline: true });
  assert.match(bare.text(), /Not connected to this PCYour plugins show here once this device is connected again/);
  assert.equal(bare.loading(), 0, 'never an endless Loading');
  const ways = await page({ list: [], picks: 'D:\\garden', offline: true });
  assert.match(ways.text(), /Build with AINeeds the connection to this PC/);
  await ways.folder();
  for (const label of ['Build', 'Choose a folder']) assert.equal(ways.off(label), true, `${label} is off`);
});

test('a connection that drops closes an open question, and leaves what was typed into a plugin\'s settings', async () => {
  const town = { name: 'town', type: 'string', label: 'your town', optional: false, set: false } as const;
  const at = await page({ list: [plugin('weather', { needs: ['your town'] })], fields: { fields: [town], needs: ['your town'] } });
  const field = at.setting();
  field.fire('Input', { currentTarget: { value: 'Graz' }, target: { value: 'Graz' } });
  field.fire('input', { currentTarget: { value: 'Graz' }, target: { value: 'Graz' } });
  await at.fromMenu('Weather', 'Remove');
  assert.match(at.text(), /Remove Weather\?/);
  await at.connected(false);
  assert.doesNotMatch(at.text(), /Remove Weather\?/);
  assert.equal(at.setting(), field, 'the same field, not a new one');
  assert.equal(field.attributes.value ?? field.value, 'Graz');
  assert.equal(at.off('Save'), true);
  await at.connected(true);
  assert.equal(at.off('Save'), false);
  assert.deepEqual(at.sent('plugins.set'), []);
  assert.deepEqual(at.sent('plugins.remove'), []);
});

test('a device without the rights sees the list, can open what is there, and changes nothing', async () => {
  const not = ['settings.update', 'plugins.remove', 'plugins.add', 'files.listPath', 'chats.direct'];
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 })], saved: { bars: { self: { off: ['weather'] } } }, not });
  assert.match(at.text(), /This device can see the plugins but not change them\./);
  assert.match(at.text(), /GardenOpenWeatherNot in the barOpen/);
  assert.deepEqual(at.buttons(), ['Open Garden', 'Open Weather']);
  assert.deepEqual(at.menu('Garden'), []);
  assert.deepEqual(await at.more(), []);
  assert.match((await page({ list: [], not })).text(), /Nothing installed yet/);
});

const coded = (id: string, code: Partial<PluginCodeInfo> = {}, more: Partial<PluginInfo> = {}) =>
  plugin(id, { dashboard: undefined, code: { file: 'plugin.ts', status: 'running', mark: 'one', ...code }, ...more });
const CAN_DO = /It has a program of its own, and that can do everything on this PC that you can: open, change and delete your files, also the ones with Autark's sign-ins,/;

test('the yes: said before the click what it counts for, sent with the mark that was shown', async () => {
  const at = await page({ list: [coded('dice', { status: 'waiting', mark: 'shown' })] });
  assert.match(at.text(), /DiceIts program waits for your yes/);
  assert.match(at.text(), CAN_DO);
  assert.match(at.text(), /for the files in its folder as they are now: if one of them changes, the program stops and you are asked again\. What it loads from anywhere else is not checked\./);
  await at.click('Let Dice run');
  assert.deepEqual(at.calls(), [['plugins.allow', { id: 'dice', mark: 'shown' }]]);
  await at.hear([coded('dice')]);
  assert.equal(at.buttons().includes('Let Dice run'), false);
});

test('files that changed before the click: nothing was allowed, the row says so, and the next yes means the new files', async () => {
  const at = await page({ list: [coded('dice', { status: 'waiting', mark: 'old' })], moved: [coded('dice', { status: 'waiting', mark: 'new' })] });
  await at.click('Let Dice run');
  assert.match(at.text(), /Its files changed in the meantime, so nothing was allowed\./);
  await at.click('Let Dice run');
  assert.deepEqual(at.calls().map(([, params]) => (params as { mark: string }).mark), ['old', 'new']);
});
