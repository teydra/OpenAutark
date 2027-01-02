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

test('nothing installed: the page says what a plugin is and has one button, to build one; a folder is behind the ⋯', async () => {
  const at = await page({ list: [] });
  assert.equal(at.loading(), 0);
  assert.match(at.text(), /InstalledNothing installed yetA plugin adds a page of your own to Autark, or new tools for your AI/);
  assert.match(at.text(), /Build with AISay what you want to see, and your AI makes a page for it/);
  assert.doesNotMatch(at.text(), /Add a folder|store|Discover|Dashboards in the bar/i, 'nothing that is not needed now, and no store before there is one');
  assert.deepEqual(at.buttons(), ['Build']);
  assert.deepEqual(await at.more(), ['Add a folder…']);
  await at.click('Build');
  assert.deepEqual(at.calls(), [['ai', 'Build me my own dashboard in Autark. I want it to show: ']]);
});

test('before the list is here the page does not say that nothing is installed', async () => {
  const at = await page();
  assert.equal(at.loading(), 1);
  assert.doesNotMatch(at.text(), /Nothing installed|No plugin/);
  await at.filter('garden');
  assert.doesNotMatch(at.text(), /No plugin found|No installed plugins/, 'nor that a search found none');
  assert.deepEqual(at.buttons(), ['Build']);
});

test('each row says what is true of its plugin now and only what is not as usual, and a change reaches the open page', async () => {
  const garden = plugin('garden', { about: 'Beds and watering', internet: true });
  const at = await page({ list: [
    garden, plugin('weather', { internet: true, internetHeld: true, createdAt: 2 }), plugin('old', { paused: true, createdAt: 3 }),
    plugin('broken', { dashboard: undefined, problem: 'It has no index.html', createdAt: 4 }), plugin('plain', { createdAt: 5 }),
  ] });
  assert.match(at.text(), /GardenBeds and wateringCan use the internet, perhaps also devices in your home network and other programs on the device it is open onOpen/);
  assert.match(at.text(), /WeatherIn Secure mode it loads nothing from the internetOpen/);
  assert.match(at.text(), /OldPaused on this PCResume/);
  assert.match(at.text(), /BrokenNo dashboardAsk an agent to fix this: It has no index\.html/);
  assert.match(at.text(), /PlainOpen/, 'nothing to say of one that is as usual');
  assert.deepEqual(at.buttons('settings-plugins'), ['Open Garden', 'Open Weather', 'Resume Old', 'Open Plain'], 'Old is paused and Broken has no dashboard, so neither can be opened');
  assert.deepEqual(at.menu('Broken'), ['Open folder', 'Remove'], 'nothing to pause or to put in the bar without a dashboard');
  await at.hear([garden]);
  assert.doesNotMatch(at.text(), /Weather/);
});

test('Open leads to the plugin\'s own page', async () => {
  const at = await page({ list: [plugin('garden')] });
  await at.click('Open Garden');
  assert.deepEqual(at.went(), [{ view: 'dashboard', id: 'garden' }]);
  assert.deepEqual(at.calls(), [], 'and changes nothing');
});

test('Secure mode and the web: the whole limit is said only in the window that holds it, a phone or a browser says what holds there', async () => {
  const list = [plugin('weather', { internet: true, internetHeld: true }), coded('both', {}, { dashboard: 'index.html', internet: true, internetHeld: true, createdAt: 2 })];
  const window = (await page({ list })).text();
  assert.match(window, /In Secure mode it loads nothing from the internet/);
  assert.match(window, /In Secure mode its dashboard loads nothing from the internet, but its program can use it/);
  assert.doesNotMatch(window, /let some through/);
  const phone = (await page({ list, picks: false })).text();
  assert.match(phone, /In Secure mode Autark blocks the internet for it, but a phone or browser may let some through/);
  assert.match(phone, /In Secure mode Autark blocks the internet for its dashboard, but a phone or browser may let some through, and its program can use the internet/);
  assert.doesNotMatch(phone, /loads nothing/);
});

test('a dashboard installed only elsewhere can be added to this bar', async () => {
  const at = await page({ list: [plugin('garden')], saved: { only: { garden: ['laptop'] } } });
  assert.match(at.text(), /GardenNot in the bar/);
  await at.fromMenu('Garden', 'Show in the bar');
  assert.doesNotMatch(at.text(), /Not in the bar/);
  assert.deepEqual(at.sent('settings.update'), [{ plugins: { bars: { self: { off: [] } }, only: { garden: ['laptop', 'self'] } } }]);
});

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

test('the ⋯ of a row offers what its right click offers, so a finger and a keyboard reach it too', async () => {
  const at = await page({ list: [plugin('garden')] });
  const more = at.root.all('button').find((one) => one.attributes['aria-label'] === 'More for Garden')!;
  more.fire('Click', { currentTarget: more, target: more, preventDefault() {}, stopPropagation() {} });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(at.root.all('button').filter((one) => one.attributes.role === 'menuitem').map((one) => one.textContent), at.menu('Garden'));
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

test('Remove of a plugin that asks for something says that it goes too; a key that stays is named once it is gone', async () => {
  const code = { file: 'plugin.ts', status: 'running', mark: 'one' } as const;
  const at = await page({ list: [plugin('weather', { code, needs: [] })], kept: ['Weather token'], fields: { fields: [], needs: [] } });
  await at.fromMenu('Weather', 'Remove');
  assert.match(at.text(), /and what it saved is deleted, with what you filled in for it\. A key stays in Settings › Secrets when you chose it there or something else may still use it\. What it wrote/);
  await at.click('Remove');
  assert.deepEqual(at.sent('toast'), [{ title: 'Weather is removed', body: 'Weather token stays in Settings › Secrets: something else may still use it.', route: '#/settings/secrets', ms: 15_000 }]);
  const two = await page({ list: [plugin('dice', { code })], kept: ['One', 'Two'] });
  await two.fromMenu('Dice', 'Remove');
  assert.match(two.text(), /what it saved is deleted\. A key stays in/, 'its code can have saved one by itself');
  await two.click('Remove');
  assert.match(JSON.stringify(two.sent('toast')), /One, Two stay in Settings › Secrets: something else may still use them\./);
  const none = await page({ list: [plugin('dice', { code })] });
  await none.fromMenu('Dice', 'Remove');
  await none.click('Remove');
  assert.deepEqual(none.sent('toast'), []);
});

test('what a plugin asks for: the row names what is missing with the form open under it; with nothing missing the form is in the menu', async () => {
  const town: PluginField = { name: 'town', type: 'string', label: 'your town', optional: false, set: false };
  const asking = await page({ list: [plugin('weather', { needs: ['your town'] })], fields: { fields: [town], needs: ['your town'] } });
  assert.match(asking.text(), /Needs: your town/);
  assert.ok(asking.buttons().includes('Save'), 'the form is open by itself');
  assert.deepEqual(asking.sent('plugins.settings'), [{ id: 'weather' }]);
  await asking.hear([plugin('weather', { needs: [] })]);
  assert.doesNotMatch(asking.text(), /Needs:/);
  assert.ok(asking.buttons().includes('Save'), 'and does not vanish under the hand that filled it in');

  const filled = await page({ list: [plugin('weather', { needs: [] }), plugin('clock')], fields: { fields: [{ ...town, set: true, value: 'Vienna' }], needs: [] } });
  assert.equal(filled.buttons().includes('Save'), false);
  assert.equal(filled.buttons().includes('Settings Weather'), false, 'nothing waits, so nothing stands in the row');
  assert.equal(filled.menu('Clock').includes('Settings'), false, 'a plugin that asks for nothing has no settings');
  await filled.fromMenu('Weather', 'Settings');
  assert.ok(filled.buttons().includes('Save'));
  await filled.click('Settings Weather');
  assert.equal(filled.buttons().includes('Save'), false);
});

test('Add a folder: the window\'s own dialog, then one call, then the row of what was added; a closed dialog adds nothing', async () => {
  const at = await page({ list: [plugin('garden')], picks: 'D:\\garden' });
  await at.folder();
  assert.deepEqual(at.calls(), [], 'first the row says what it does');
  assert.match(at.group('settings-plugins-add'), /Add a folderFor a plugin that is a folder on this PC\. Autark copies it, and asks first if it has a program of its own\./);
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

test('a phone or a browser has no folder dialog, so no way to add one is offered there', async () => {
  const phone = await page({ list: [], picks: false });
  assert.deepEqual(phone.buttons(), ['Build']);
  assert.deepEqual(await phone.more(), [], 'not even a ⋯ with nothing in it');
  assert.doesNotMatch(phone.text(), /folder/);
  const guest = await page({ list: [], picks: false, not: ['plugins.add', 'chats.direct'] });
  assert.match(guest.text(), /Nothing installed yet/);
  assert.deepEqual(guest.buttons(), []);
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

test('the search stands there with any number of plugins; it narrows by name, its own line or folder, and says when nothing matches', async () => {
  const five = ['garden', 'weather', 'dice', 'notes', 'trains'].map((id, at) => plugin(id, { createdAt: at, ...(id === 'notes' ? { about: 'Shopping lists' } : {}) }));
  for (const list of [[], five.slice(0, 1)]) assert.equal((await page({ list })).search()?.attributes.placeholder, 'Search plugins');
  const at = await page({ list: five });
  const rows = () => at.buttons('settings-plugins');
  assert.equal(rows().length, 5);
  await at.filter(' GAR');
  assert.deepEqual(rows(), ['Open Garden']);
  assert.match(at.text(), /^1 installed plugin matchesInstalledGarden/, 'what matches stands right under the field');
  await at.filter('shopping');
  assert.deepEqual(rows(), ['Open Notes']);
  await at.filter('zebra');
  assert.deepEqual(rows(), []);
  assert.match(at.group('settings-plugin-hits'), /No plugin found for “zebra”Only the plugins on this PC are searched for now/, 'where it looked, and no store that is not there');
  assert.match(at.text(), /Build with AIYour AI can make a page for “zebra”/, 'a way on');
  await at.click('Build');
  assert.match(JSON.stringify(at.sent('ai')), /zebra/, 'nobody writes it again');
  await at.filter('');
  assert.equal(rows().length, 5);
  assert.deepEqual(at.calls().filter(([method]) => method !== 'ai'), [], 'nothing of this is sent anywhere');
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

test('a pause counts for one PC, and the row says so from where one stands', async () => {
  const list = [plugin('garden', { paused: true }), plugin('weather', { createdAt: 2 })];
  assert.match((await page({ list })).text(), /GardenPaused on this PC/);
  assert.match((await page({ list, picks: false })).text(), /GardenPaused on your PC/);
});

test('a list that cannot be read says why and offers to try again, never an endless Loading', async () => {
  const at = await page({ fails: { 'plugins.list': 'The folder is locked' } });
  assert.match(at.text(), /Your plugins could not be read/);
  assert.match(at.text(), /The folder is locked/);
  assert.doesNotMatch(at.text(), /Loading…|none yet/);
  await at.click('Try again');
  assert.equal(at.calls().length, 2, 'read once more');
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

test('what the page says a dashboard can read and cannot do is what its connection gives it (page-calls.ts)', async () => {
  const at = await page({ list: [plugin('garden')] });
  assert.doesNotMatch(at.text(), /can read what is in Autark/, 'not before it matters');
  await at.folder();
  const text = at.group('settings-plugins-add'); // where one decides on it
  assert.match(text, /can read what is in Autark: every chat you can see, with its messages and files, tasks, appointments, team, notes and skills, what your agents are doing, how much of your AI plans is left, and what this PC and Autark's folder on it are called\. On its own, the page can't change any of it or write as you\./);
  assert.match(text, /could also send out what it reads, even one without internet: a click in it can open a website\. So add only plugins you trust\.Choose…/);
  const may = [...PAGES_MAY] as string[];
  for (const method of ['messages.list', 'tasks.list', 'calendar.list', 'agents.list', 'knowledge.list', 'skills.list', 'files.read']) assert.ok(may.includes(method), method);
  const writes = may.filter((method) => /\.(send|create|add|update|save|set|remove|delete|move|write\w*|rename|answer|start|stop)$/.test(method));
  assert.deepEqual(writes, [], 'none of its calls changes or sends anything');
});

const coded = (id: string, code: Partial<PluginCodeInfo> = {}, more: Partial<PluginInfo> = {}) =>
  plugin(id, { dashboard: undefined, code: { file: 'plugin.ts', status: 'running', mark: 'one', ...code }, ...more });
const CAN_DO = /It has a program of its own, and that can do everything on this PC that you can: open, change and delete your files, also the ones with Autark's sign-ins,/;

test('a plugin with code and no dashboard is a whole plugin: what it adds, what it can do, and no word of something missing', async () => {
  const at = await page({ list: [coded('dice', { tools: ['dice', 'weather'], turns: true, providers: ['Night'], calls: ['tasks.list', 'chats.send'] })] });
  assert.match(at.text(), /DiceRunningGives your agents 2 tools: dice, weatherCan add a note for your agents when they start to workConnects the AI service Night\. Agents that use it send it what they read and write\./);
  assert.match(at.text(), CAN_DO);
  assert.doesNotMatch(at.text(), /No dashboard|fix this|tasks\.list/);
  assert.deepEqual(at.menu('Dice'), ['Pause', 'Open folder', 'Remove'], 'nothing that could stand in the bar, and its code can be paused');
});

test('how the code stands: resting reads as running, and what it adds is only said while it runs', async () => {
  const tools = ['dice'];
  const at = await page({ list: [
    coded('resting', { status: 'resting', tools }), coded('starting', { status: 'starting' }), coded('failed', { status: 'failed', tools }, { problem: 'plugin.ts, line 12: x is not defined' }),
    coded('off', { status: 'off' }, { problem: 'In Secure mode its code cannot run: it holds too many files.' }), coded('paused', { status: 'off', tools }, { paused: true }), coded('both', {}, { dashboard: 'index.html', internet: true, internetHeld: true }),
  ] });
  assert.match(at.text(), /RestingRunningGives your agents a tool: dice/);
  assert.match(at.text(), /StartingStarting/);
  assert.match(at.text(), /FailedStoppedAsk an agent to fix this: plugin\.ts, line 12: x is not definedIt has a program/);
  assert.match(at.text(), /OffIts program does not run hereIn Secure mode its code cannot run/);
  assert.match(at.text(), /PausedPaused on this PCIts program is stopped, and what it saved stays\. What it started separately may go on\. Resume starts it again\.It has a program/);
  assert.match(at.text(), /BothRunning · In Secure mode its dashboard loads nothing from the internet, but its program can use it/);
  assert.equal(at.text().match(/It has a program of its own/g)?.length, 6, 'in every state');
  assert.doesNotMatch(at.text(), /rests|say yes/);
  const paused = coded('dice', { status: 'off' }, { paused: true });
  assert.match((await page({ list: [paused], secure: true })).text(), /Resume starts it again once it has your yes\./);
  assert.doesNotMatch((await page({ list: [paused], not: ['settings.update'] })).text(), /Resume/, 'no word of a button that is not there');
  assert.match((await page({ list: [coded('both', {}, { dashboard: 'index.html', internet: true })] })).text(), /Its dashboard can use the internet, perhaps also devices in your home network and other programs on the device it is open on/);
  assert.match((await page({ list: [coded('two', { providers: ['Night', 'Day'] })] })).text(), /Connects the AI services Night, Day\. Agents that use them send them what they read and write\./);
});

test('a changed file that waits for a new yes is no fault: the person clicks, and no agent is asked', async () => {
  const at = await page({ list: [coded('dice', { status: 'waiting', mark: 'new' }, { problem: 'data.json changed, so it waits for a new yes.' })] });
  assert.match(at.text(), /DiceIts program waits for your yesdata\.json changed, so it waits for a new yes\./);
  assert.doesNotMatch(at.text(), /Ask an agent/);
});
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

test('a yes that fails for another reason says it beside the button, which stays', async () => {
  const at = await page({ list: [coded('dice', { status: 'waiting' })], fails: { 'plugins.allow': 'The disk is full' } });
  await at.click('Let Dice run');
  assert.match(at.text(), /The disk is full/);
  assert.ok(at.buttons().includes('Let Dice run'));
});

test('on a phone the yes is there too; a device without that right reads where it is given', async () => {
  const list = [coded('dice', { status: 'waiting' })];
  const phone = await page({ list, picks: false });
  assert.ok(phone.buttons().includes('Let Dice run'));
  assert.match(phone.text(), /can do everything on your PC that you can/);
  const guest = await page({ list, picks: false, not: ['plugins.allow'] });
  assert.equal(guest.buttons().includes('Let Dice run'), false);
  assert.match(guest.text(), /The yes can't be given on this device, but in Autark's window on the PC it can\./);
});
