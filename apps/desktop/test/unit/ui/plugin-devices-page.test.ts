// Installing a plugin on other devices, drawn for real (ui/settings/InstallOn.tsx, device-words.ts, store-question.tsx over the
// stand-ins of test/helpers/plugins-page.ts): with one device nothing is new, plain Install means this device, each device says
// what the yes comes to there, a tick counts for the devices it was given for, and afterwards each device says how far it is.
// Owns: these assertions. Never: talks to a runtime or a store, or tests what a PC does with an order (test/unit/plugins).

import assert from 'node:assert/strict';
import type { PluginDevice, PluginStanding } from '../../../src/shared/api/methods-plugin-devices.ts';
import type { StoreLook } from '../../../src/shared/api/methods-plugin-store.ts';
import { test } from '../../helpers/esbuild-gate.ts';
import { code, desk, device, having, ID, kim, laptop, look, ordered, phone, REPO, standing, store, there } from '../../helpers/plugin-devices.ts';
import { page, plugin, type Setup } from '../../helpers/plugins-page.ts';

const here = plugin('tides', { store: { id: ID, owner: 'maria-k', url: REPO, since: '2027-01-05' } });
/** The page keeps the very setup it is given, so an answer may change what the page reads next. */
const begin = async (setup: Setup) => { const at = await page(Object.assign(setup, { discover: true, list: [], store, ...setup })); await at.click('Install Tides'); return at; };
/** What the question says, from its title on. */
const asked = (text: string) => text.slice(text.search(/(Install|Update) Tides by/));

test('with one device nothing is new: no choice, no word about devices, and no button for others', async () => {
  const at = await begin({ devices: having([desk]), install: [look()] });
  assert.match(at.text(), /Install Tides by maria-k\?/);
  assert.deepEqual(at.ways(), []);
  assert.doesNotMatch(at.text(), /This device|Install on|other devices/);
  const had = await page({ list: [here], store, devices: having([desk]) });
  assert.doesNotMatch(had.buttons().join(), /other devices/);
  await had.tab('Discover');
  assert.doesNotMatch(had.buttons().join(), /other devices/);
});

test('with several devices plain Install still means this one, and the yes sends no devices', async () => {
  const at = await begin({ devices: having([desk, laptop]), install: [look(), { step: 'done', plugin: 'tides' }] });
  assert.match(at.group('settings-plugin-search'), /You can also install one on other devices\. Choose them before you confirm\./);
  assert.deepEqual(at.ways(), ['This device', 'Chosen devices', 'All my devices'], 'the company is for a CEO alone');
  assert.doesNotMatch(asked(at.text()), /Laptop/, 'no list where nothing is to be chosen');
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install'), [{ id: ID }, { id: ID, shown: 'first' }]);
});

test('chosen devices: each says what the yes comes to there, what is not possible cannot be ticked, and none chosen is no yes', async () => {
  const has = device('attic', { plugins: [{ folder: 'tides', store: ID, is: 'on', hash: 'first' }] });
  const older = device('barn', { knows: false, plugins: [{ folder: 'tides', store: ID, is: 'on', hash: 'before' }] });
  const at = await begin({ devices: having([desk, laptop, has, older, phone, kim], { company: true }), install: [look({ devices: 'pc' }), { step: 'ordered' }] });
  await at.choose('Chosen devices');
  assert.deepEqual(at.ways(), ['This device', 'Chosen devices', 'All my devices', 'The whole company', 'Desk (this device)', 'Laptop', 'Attic', 'Barn', 'Phone (off)', 'Office · Kim']);
  const text = asked(at.text());
  for (const said of ['Desk (this device) · installs now', 'Laptop · installs when it is back online', 'Attic · has this version already', 'Barn · updates now; it may need a newer Autark first',
    'Phone · not for phones', 'Office · Kim · asks for a yes there']) assert.ok(text.includes(said), `${said} in: ${text}`);
  await at.choose('Desk (this device)', false);
  assert.equal(at.off('Install'), true, 'no device, no yes');
  await at.choose('Laptop');
  await at.choose('Office · Kim');
  assert.equal(at.off('Install'), false);
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[1], { id: ID, shown: 'first', on: ['laptop', 'office'] });
});

test('a phone shows the dashboard: not one without a dashboard or for PCs, but one for phones only', async () => {
  const says = async (more: Partial<StoreLook>, one = phone) => {
    const at = await begin({ devices: having([desk, one]), install: [look(more)] });
    await at.choose('Chosen devices');
    return [asked(at.text()).match(/Phone · ([^·]*?)(Cancel|I trust|Install$|$)/)?.[1], at.ways().at(-1)];
  };
  assert.deepEqual(await says({}), ['shows its dashboard, from this PC', 'Phone']);
  assert.deepEqual(await says({ devices: 'phone' }), ['shows its dashboard, from this PC', 'Phone']);
  assert.deepEqual(await says({ devices: 'pc' }), ['not for phones', 'Phone (off)']);
  assert.deepEqual(await says({ dashboard: false }), ['has no dashboard to show there', 'Phone (off)']);
  const { id: _, ...elsewhere } = phone;
  assert.deepEqual(await says({}, elsewhere), ['looks through another PC of yours: choose that PC too', 'Phone']);
});

test('said before the yes: where its dashboard shows when that is not everywhere, and that a paused plugin stays paused', async () => {
  const says = async (more: Parameters<typeof look>[0]) => asked((await begin({ devices: having([desk, laptop]), install: [look(more)] })).text());
  assert.match(await says({ devices: 'phone' }), /Its dashboard shows on phones only\./);
  assert.match(await says({ devices: 'pc' }), /Its dashboard shows on PCs only\./);
  assert.doesNotMatch(await says({}), /shows on/);
  assert.doesNotMatch(await says({ devices: 'pc', dashboard: false }), /shows on/);
  const paused = (key: string, hash: string) => device(key, { plugins: [there('tides', { is: 'paused', hash })] });
  const at = await begin({ devices: having([desk, paused('attic', 'first'), paused('barn', 'old'), device('cellar', { online: false, install: 'ask' })]), install: [look()] });
  await at.choose('Chosen devices');
  for (const said of ['Attic · has this version already, paused', 'Barn · updates now; it stays paused', 'Cellar · asks for a yes there when it is back online']) {
    assert.ok(asked(at.text()).includes(said), said);
  }
});

test('all of mine and the whole company go out as such, and a program on the PC of somebody else is said', async () => {
  const setup = () => ({ devices: having([desk, laptop, kim], { company: true }), install: [look(code), { step: 'ordered' as const }] });
  const mine = await begin(setup());
  assert.match(asked(mine.text()), /can do everything on this PC that you can.*everything this Autark adds there\./);
  await mine.choose('All my devices');
  assert.match(asked(mine.text()), /can do everything on each of these PCs that you can.*On a PC in Secure mode it waits for a yes there\..*Each PC has its own key/);
  assert.doesNotMatch(asked(mine.text()), /somebody else|Kim/);
  await mine.tick();
  await mine.click('Install');
  assert.deepEqual(mine.sent('plugins.install')[1], { id: ID, shown: 'first', agreed: true, on: 'mine' });
  const all = await begin(setup());
  await all.choose('The whole company');
  assert.match(asked(all.text()), /On the PC of somebody else it can do the same with their files, their chats and their Autark\..*Office · Kim · asks for a yes there/);
  await all.tick();
  await all.click('Install');
  assert.deepEqual(all.sent('plugins.install')[1], { id: ID, shown: 'first', agreed: true, on: 'company' });
});

test('an update here can be a first install elsewhere: the other PC gets the questions but not the answers', async () => {
  const update = { grew: [], changedHere: 0, changes: REPO };
  const asksThere = [{ words: 'your port' }, { words: 'tide chart', key: true as const }];
  const at = await begin({ devices: having([desk, laptop]), install: [look({ ...code, update, asksThere })] });
  assert.doesNotMatch(asked(at.text()), /your port|public list/);
  await at.choose('All my devices');
  assert.match(asked(at.text()), /No person read its code\..*Each new install is added to a public list.*Each PC has its own key, the same for everything its Autark adds there\./);
  assert.match(asked(at.text()), /"your port", a key "tide chart".*This order sends no answers or keys\..*even earlier/);
});

test('a tick counts for the devices that stood there: with others chosen it has to be given again', async () => {
  const at = await begin({ devices: having([desk, laptop, kim], { company: true }), install: [look(code)] });
  await at.tick();
  assert.equal(at.off('Install'), false);
  await at.choose('The whole company');
  assert.equal(at.off('Install'), true);
  await at.tick();
  assert.equal(at.off('Install'), false);
  await at.choose('Chosen devices');
  await at.tick();
  await at.choose('Office · Kim');
  assert.equal(at.off('Install'), true, 'one more device is another question');
});

test('a version that moved is shown again for the same devices, and needs its own tick', async () => {
  const at = await begin({ devices: having([desk, laptop]), install: [look(code), look({ ...code, shown: 'second' }), { step: 'ordered' }] });
  await at.choose('Chosen devices');
  await at.choose('Desk (this device)', false);
  await at.choose('Laptop');
  await at.tick();
  await at.click('Install');
  assert.match(asked(at.text()), /A new version came out in the meantime, so nothing was installed\..*“Laptop”.*Laptop · installs when it is back online/);
  assert.equal(at.off('Install'), true);
  await at.tick();
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[2], { id: ID, shown: 'second', agreed: true, on: ['laptop'] });
});

test('after the yes each device says how far it is, without a click; many fold into one line', async () => {
  const setup: Setup = { devices: having([desk, laptop]), install: [look(), () => { setup.devices = having([desk, ordered(laptop, 'waits')]); return { step: 'ordered' }; }] };
  const at = await begin(setup);
  await at.choose('Chosen devices');
  await at.choose('Desk (this device)', false);
  await at.choose('Laptop');
  await at.click('Install');
  assert.doesNotMatch(at.text(), /Install Tides by/);
  assert.match(at.group('settings-plugin-search'), /Laptop: installs it when it is back online/);
  const online = { ...laptop, online: true };
  for (const [one, words] of [
    [ordered(online, 'works'), 'Laptop: is working on it'], [ordered(online, 'works', 'offline'), "Laptop: can't reach the store, and tries again by itself"],
    [ordered(online, 'asks'), 'Laptop: waits for a yes there'], [ordered(online, 'failed', 'space'), 'Laptop: not installed: there is no room left'],
    [ordered({ ...laptop, install: 'ask' }, 'waits'), 'Laptop: asks for a yes there when it is back online'],
    [ordered(online, 'failed', 'other'), 'Laptop: not installed: something went wrong there. Order it again; that PC wrote the reason into its log'],
    [ordered(online, 'ended', 'absent'), 'Laptop: not installed: it was removed there meanwhile'],
    [ordered(online, 'ended', 'no'), 'Laptop: not installed: somebody there said no'], [ordered(online, 'ended'), 'Laptop: not installed: another order counts there'],
    [{ ...online, orders: [{ plugin: ID, want: 'install', stage: 'done', now: 'absent' }] as PluginDevice['orders'] }, 'Laptop: installed, but it is not there any more'],
    [ordered(online, 'done'), 'Laptop: installed'], [ordered(online, 'done', 'own'), 'Laptop: installed'],
    [ordered({ ...online, user: 'Kim' }, 'done', 'own'), 'Laptop · Kim: was already installed by Kim'],
    [ordered({ ...online, user: 'Kim' }, 'ended', 'own'), 'Laptop · Kim: not installed: Kim has their own there'],
  ] as const) {
    await at.hearDevices(having([desk, one]));
    assert.ok(at.group('settings-plugin-search').includes(words), `${words} in: ${at.group('settings-plugin-search')}`);
  }
  const many = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'].map((key, at_) => ordered(device(key), at_ < 2 ? 'works' : 'done'));
  await at.hearDevices(having([desk, ...many]));
  assert.match(at.group('settings-plugin-search'), /7 devices, 2 not done yet/);
});

test('a plugin that is here goes to other devices from its own row; "This device" is no choice then', async () => {
  const at = await page({ list: [here], store, devices: having([desk, laptop]), install: [look(), { step: 'ordered' }] });
  await at.click('Tides on other devices');
  assert.deepEqual(at.sent('plugins.install'), [{ id: ID, on: 'mine' }], 'it only asks what the store has now');
  assert.match(at.group('settings-plugins-store'), /Install Tides by maria-k on other devices\?/);
  assert.deepEqual(at.ways(), ['Chosen devices', 'All my devices', 'Desk (this device)', 'Laptop']);
  assert.equal(at.off('Install'), true, 'none is chosen yet');
  await at.choose('Laptop');
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[1], { id: ID, shown: 'first', on: ['laptop'] });
});

test('what was ordered for all devices goes there again with a new version; an order nobody follows any more does not count', async () => {
  const update = { grew: [], changes: `${REPO}/compare`, changedHere: 0 };
  const newer = { ...here, store: { ...here.store!, update: { since: '2027-01-12' } } };
  const begins = async (orders: PluginStanding[], company = false) => {
    const at = await page({ list: [newer], store, devices: having([desk, laptop], { orders, company }), install: [look({ update }), { step: 'ordered' }] });
    await at.click('New version of Tides');
    await at.click('Update');
    return (at.sent('plugins.install')[1] as { on?: unknown }).on;
  };
  assert.equal(await begins([standing('mine')]), 'mine');
  assert.equal(await begins([standing('company')], true), 'company');
  assert.equal(await begins([standing('company')]), undefined, 'no CEO any more');
  assert.equal(await begins([standing('mine', { gone: true })]), undefined);
  assert.equal(await begins([standing('device', { device: 'laptop' })]), undefined);
  assert.equal(await begins([standing('mine', { want: 'pause' })]), undefined);
});

test('who may not install sees how far the devices are, and no button', async () => {
  const at = await page({ list: [here], store, not: ['plugins.install'], devices: having([desk, ordered(laptop, 'done')]) });
  assert.match(at.group('settings-plugins-store'), /Laptop: installed/);
  assert.doesNotMatch(at.buttons().join(), /other devices|Install/);
  assert.doesNotMatch(at.text(), /You can also install one on other devices/);
});
