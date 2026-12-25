// Settings › Plugins (ui/settings/PluginsPage.tsx), drawn for real: what the page says is what holds – which dashboards stand
// in this device's bar, what is paused, what may use the internet, what needs a fix –, without a dashboard it leads to the
// ways to get one, each action sends exactly its one call, and a device without the rights sees the list and no control. The real
// page runs here over stand-ins (test/helpers/plugins-page.ts). The store in it: plugin-store-page.test.ts.
// Owns: these assertions. Never: talks to a runtime.

import assert from 'node:assert/strict';
import type { PluginField } from '../../../src/shared/api/methods-plugin-settings.ts';
import type { PluginCodeInfo, PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import type { PluginChoice } from '../../../src/shared/model/plugins.ts';
import { PAGES_MAY } from '../../../src/runtime/security/page-calls.ts';
import { test } from '../../helpers/esbuild-gate.ts';
import { page, plugin, settle } from '../../helpers/plugins-page.ts';

test('nothing there yet: it says so, the ways to get a dashboard stand under it, and there is no error', async () => {
  const at = await page({ list: [] });
  assert.equal(at.loading(), 0);
  assert.match(at.text(), /You have none yet\. Each one you add stands in the bar by itself, with its own icon\./);
  assert.match(at.text(), /No plugins yet/);
  assert.deepEqual(at.buttons(), ['Build', 'Choose…'], 'each way once, and nothing to switch');
  await at.click('Build');
  assert.deepEqual(at.calls(), [['ai', 'Build me my own dashboard in Autark. I want it to show: ']]);
});

test('before the list is here the page says so and offers no way that may be wrong a moment later', async () => {
  const at = await page();
  assert.equal(at.loading(), 2, 'for the bar and in the list');
  assert.doesNotMatch(at.text(), /none yet|No plugins yet/);
});

test('each row says what is true of its plugin now, and a change reaches the open page', async () => {
  const garden = plugin('garden', { about: 'Beds and watering', internet: true });
  const at = await page({ list: [
    garden, plugin('weather', { internet: true, internetHeld: true, createdAt: 2 }), plugin('old', { paused: true, createdAt: 3 }),
    plugin('broken', { dashboard: undefined, problem: 'It has no index.html', createdAt: 4 }),
  ] });
  assert.match(at.text(), /GardenIt says about itself: “Beds and watering”Its dashboard is in the bar · Can use the internet, perhaps also devices in your home network and other programs on the device it is open on/);
  assert.match(at.text(), /WeatherIts dashboard is in the bar · In Secure mode it loads nothing from the internet/);
  assert.match(at.text(), /OldPaused on this PC/);
  assert.match(at.text(), /BrokenNo dashboardAsk an agent to fix this: It has no index\.html/);
  assert.deepEqual(at.switches(), ['Garden in the bar', 'Weather in the bar'], 'Old is paused and Broken has no dashboard, so neither can stand there');
  assert.ok(!at.buttons().includes('Pause Broken'), 'nothing to pause without a dashboard');
  await at.hear([garden]);
  assert.doesNotMatch(at.text(), /Weather/);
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

test('a switch for each dashboard: off takes it out of this device\'s bar and nothing else, on brings it back', async () => {
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 })] });
  assert.deepEqual(at.switches(), ['Garden in the bar', 'Weather in the bar']);
  await at.flip('Garden in the bar', false);
  assert.match(at.text(), /GardenIts dashboard is not in the bar/);
  assert.match(at.text(), /WeatherIts dashboard is in the bar/);
  assert.deepEqual(at.switches(), ['Garden in the bar', 'Weather in the bar'], 'its row stays, at its place');
  assert.ok(at.buttons().includes('Pause Garden'), 'the plugin goes on working');
  await at.flip('Weather in the bar', false);
  assert.ok(at.buttons().includes('Build one with AI') && at.buttons().includes('Add a folder…'), 'with an empty bar the ways stay at the list');
  await at.flip('Garden in the bar', true);
  assert.deepEqual(at.calls(), [['garden'], ['garden', 'weather'], ['weather']].map((off) => ['settings.update', { plugins: { bars: { self: { off } } } }]));

  const paused = await page({ list: [plugin('garden', { paused: true })], saved: { paused: ['garden'] } });
  assert.match(paused.text(), /Paused\. Resume one in the list below, or get a new one/);
  assert.ok(paused.buttons().includes('Resume Garden'));
});

test('Pause, Resume and Open folder each send their one call', async () => {
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 }), plugin('old', { paused: true, createdAt: 3 })], saved: { paused: ['old'] } });
  await at.click('Pause Garden');
  await at.click('Resume Old');
  await at.click('Open folder Garden');
  assert.deepEqual(at.calls(), [
    ['settings.update', { plugins: { paused: ['old', 'garden'] } }],
    ['settings.update', { plugins: { paused: ['garden'] } }],
    ['open', 'C:\\Autark\\plugins\\garden'],
  ]);
});

test('Remove asks in the row and says what goes and what stays; a refusal stands in the row', async () => {
  const at = await page({ list: [plugin('garden')], fails: { 'plugins.remove': 'A file in it is open in another app' } });
  await at.click('Remove Garden');
  assert.match(at.text(), /Remove Garden\?/);
  assert.match(at.text(), /Its folder goes to the Recycle Bin, and what it saved is deleted\. What it wrote in chats and tasks stays, and so does everything it put or started elsewhere on this PC\./);
  assert.deepEqual(at.calls(), [], 'nothing before the answer');
  await at.click('Remove');
  assert.deepEqual(at.calls(), [['plugins.remove', { id: 'garden' }]]);
  assert.match(at.text(), /A file in it is open in another app/);
  const browser = await page({ list: [plugin('garden')], picks: false });
  await browser.click('Remove Garden');
  assert.match(browser.text(), /Recycle Bin, or to plugins\/\.removed on a computer without one, and what it saved is deleted\..* elsewhere on your PC\./);
  const mac = await page({ list: [plugin('garden')], os: 'mac' });
  await mac.click('Remove Garden');
  assert.match(mac.text(), /Its folder goes to the Trash, and/);
});

test('Remove of a plugin that asks for something says that it goes too; a key that stays is named once it is gone', async () => {
  const code = { file: 'plugin.ts', status: 'running', mark: 'one' } as const;
  const at = await page({ list: [plugin('weather', { code, needs: [] })], kept: ['Weather token'], fields: { fields: [], needs: [] } });
  await at.click('Remove Weather');
  assert.match(at.text(), /and what it saved is deleted, with what you filled in for it\. A key stays in Settings › Secrets when you chose it there or something else may still use it\. What it wrote/);
  await at.click('Remove');
  assert.deepEqual(at.sent('toast'), [{ title: 'Weather is removed', body: 'Weather token stays in Settings › Secrets: something else may still use it.', route: '#/settings/secrets' }]);
  const two = await page({ list: [plugin('dice', { code })], kept: ['One', 'Two'] });
  await two.click('Remove Dice');
  assert.match(two.text(), /what it saved is deleted\. A key stays in/, 'its code can have saved one by itself');
  await two.click('Remove');
  assert.match(JSON.stringify(two.sent('toast')), /One, Two stay in Settings › Secrets: something else may still use them\./);
  const none = await page({ list: [plugin('dice', { code })] });
  await none.click('Remove Dice');
  await none.click('Remove');
  assert.deepEqual(none.sent('toast'), []);
});

test('what a plugin asks for: the row names what is missing with the form open under it; with nothing missing the form is one press away', async () => {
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
  assert.equal(filled.buttons().includes('Settings Clock'), false, 'a plugin that asks for nothing has no such button');
  await filled.click('Settings Weather');
  assert.ok(filled.buttons().includes('Save'));
  await filled.click('Settings Weather');
  assert.equal(filled.buttons().includes('Save'), false);
});

test('Add a folder: the window\'s own dialog, then one call; a closed dialog adds nothing; no dialog, no button', async () => {
  const at = await page({ list: [], picks: 'D:\\garden' });
  await at.click('Choose…');
  assert.deepEqual(at.calls(), [['pickFolder', 'plugin'], ['plugins.add', { path: 'D:\\garden' }]]);
  const closed = await page({ list: [plugin('garden')], picks: null });
  await closed.click('Add a folder…');
  assert.deepEqual(closed.calls(), [['pickFolder', 'plugin']]);
  const phone = await page({ list: [], picks: false });
  assert.ok(phone.buttons().includes('Build') && !phone.buttons().includes('Choose…'));
});

test('Add a folder with a program: what it can do is read first, and only the second click copies it, wherever the way stands', async () => {
  const [asked, yes] = [['plugins.add', { path: 'D:\\dice' }], ['plugins.add', { path: 'D:\\dice', program: true }]];
  for (const [list, way] of [[[], 'Choose…'], [[plugin('garden')], 'Add a folder…']] as const) {
    const at = await page({ list: [...list], picks: 'D:\\dice', program: true });
    await at.click(way);
    assert.deepEqual(at.calls(), [['pickFolder', 'plugin'], asked], 'the runtime copied nothing');
    assert.match(at.text(), /Add dice\? It has a program of its own, and that can do everything on this PC that you can: .* It starts as soon as you add it\./);
    await at.click('Cancel');
    assert.doesNotMatch(at.text(), /Add dice\?/);
    assert.equal(at.calls().length, 2);
    await at.click(way);
    await at.click('Add and start it');
    assert.deepEqual(at.calls().slice(2), [['pickFolder', 'plugin'], asked, yes]);
    assert.doesNotMatch(at.text(), /Add dice\?/);
  }
  const secure = await page({ list: [], picks: 'D:\\dice', program: true, secure: true });
  await secure.click('Choose…');
  assert.match(secure.text(), /It starts only after your yes in Settings › Plugins\./);
  assert.ok(secure.buttons().includes('Add it') && !secure.buttons().includes('Add and start it'));
});

test('the bar counts for one device and the pause for one PC, and the page says so from where one stands', async () => {
  const list = [plugin('garden', { paused: true })];
  const window = (await page({ list })).text();
  assert.match(window, /Each device has its own bar, so this counts for this device alone\./);
  assert.match(window, /What you pause here counts for this company on this PC, not on other PCs\./);
  const phone = (await page({ list, picks: false })).text();
  assert.match(phone, /counts for this company on your PC, not on other PCs\./);
  assert.match(phone, /GardenPaused on your PC/);
  assert.doesNotMatch((await page({ list, not: ['settings.update'] })).text(), /What you pause here|counts for this device/, 'nothing to choose there');
});

test('a list that cannot be read says why and offers to try again, never an endless Loading', async () => {
  const at = await page({ fails: { 'plugins.list': 'The folder is locked' } });
  assert.match(at.text(), /Your plugins could not be read/);
  assert.match(at.text(), /The folder is locked/);
  assert.doesNotMatch(at.text(), /Loading…|none yet/);
  await at.click('Try again');
  assert.equal(at.calls().length, 2, 'read once more');
});

test('a device without the rights sees the list and what is true, and no control', async () => {
  const not = ['settings.update', 'plugins.remove', 'plugins.add', 'files.listPath', 'chats.direct'];
  const at = await page({ list: [plugin('garden'), plugin('weather', { createdAt: 2 })], saved: { bars: { self: { off: ['weather'] } } }, not });
  assert.match(at.text(), /GardenIn the barWeatherNot in the bar/);
  assert.deepEqual(at.buttons(), []);
  assert.deepEqual(at.switches(), []);
  assert.match((await page({ list: [], not })).text(), /There is none yet/);
});

test('what the page says a dashboard can read and cannot do is what its connection gives it (page-calls.ts)', async () => {
  const text = (await page({ list: [] })).text();
  assert.match(text, /can read what is in Autark: every chat you can see, with its messages and files, tasks, appointments, team, notes and skills, what your agents are doing, how much of your AI plans is left, and what this PC and Autark's folder on it are called\. On its own, the page can't change any of it or write as you\./);
  assert.match(text, /could also send out what it reads, even one without internet: a click in it can open a website\. So add only plugins you trust\. A plugin with a program of its own can do far more/);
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
  assert.deepEqual(at.switches(), [], 'nothing that could stand in the bar');
  assert.ok(at.buttons().includes('Pause Dice'), 'its code can be paused');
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
  assert.match(at.text(), /BothRunning · Its dashboard is in the bar · In Secure mode its dashboard loads nothing from the internet, but its program can use it/);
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
