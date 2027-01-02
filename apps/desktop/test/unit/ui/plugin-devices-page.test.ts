// Installing a plugin on other devices, drawn for real (ui/settings/InstallOn.tsx, device-words.ts, store-question.tsx over the
// stand-ins of test/helpers/plugins-page.ts): with one device nothing is new, plain Install means this device, each device says
// what the yes comes to there, a tick counts for the devices it was given for, and afterwards each device says how far it is.
// Owns: these assertions. Never: talks to a runtime or a store, or tests what a PC does with an order (test/unit/plugins).

import assert from 'node:assert/strict';
import type { PluginDevice, PluginStanding } from '../../../src/shared/api/methods-plugin-devices.ts';
import type { StoreLook } from '../../../src/shared/api/methods-plugin-store.ts';
import { test } from 'node:test';
import { code, desk, device, having, ID, kim, laptop, look, ordered, phone, REPO, standing, store, there } from '../../helpers/plugin-devices.ts';
import { page, plugin, type Setup } from '../../helpers/plugins-page.ts';

const here = plugin('tides', { store: { id: ID, owner: 'maria-k', url: REPO, since: '2027-01-05' } });
/** The page keeps the very setup it is given, so an answer may change what the page reads next. */
const begin = async (setup: Setup) => { const at = await page(Object.assign(setup, { list: [], store, ...setup })); await at.click('Install Tides'); return at; };
/** What the question says, from its title on. */
const asked = (text: string) => text.slice(text.search(/(Install|Update) Tides by/));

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
  assert.match(at.group('settings-plugins'), /Laptop: installed/);
  assert.doesNotMatch(at.buttons().join(), /other devices|Install/);
});
