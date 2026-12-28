// The search field of Settings › Plugins where it is easy to lose: another device chosen, a plugin added while words stand
// in the field, a folder named like the other page, and Enter while an input method composes (drawn over the stand-ins of
// test/helpers/plugins-page.ts).
// Owns: these assertions. Never: talks to a runtime or a store.

import assert from 'node:assert/strict';
import { test } from '../../helpers/esbuild-gate.ts';
import { desk, device, having, ordered, there } from '../../helpers/plugin-devices.ts';
import { page, plugin, type Setup } from '../../helpers/plugins-page.ts';

const closed = () => ({ at: '', total: 0, plugins: [], notYet: true as const });
const laptop = device('laptop', { plugins: [there('garden')] });
const unknown = device('attic', { knows: false });

test('another device is chosen: Discover looks through what is there, and leads to it with the words', async () => {
  const at = await page({ discover: true, list: [], store: closed, devices: having([desk, laptop, unknown]) });
  await at.pick('Laptop');
  await at.filter('garden');
  assert.match(at.group('settings-plugin-hits'), /The public plugin store is not open yet\. 1 plugin on “Laptop” matches\..*GardenInstalled there/);
  await at.filter('zebra');
  assert.match(at.group('settings-plugin-hits'), /No plugin on “Laptop” matches\./);
  await at.filter('garden');
  await at.click('Look in Installed');
  assert.equal(at.search()!.value ?? at.search()!.attributes.value, 'garden');
  assert.match(at.group('settings-device-plugins'), /Garden/);
  await at.tab('Discover');
  await at.pick('Attic');
  assert.match(at.group('settings-plugin-hits'), /What is on “Attic” is not known yet\./);
});

test('somebody else’s PC is chosen: the search says it looked only through what was ordered there for the company', async () => {
  const kims = device('office', { user: 'Kim', plugins: [there('garden')] });
  const at = await page({ discover: true, list: [], store: closed, devices: having([desk, kims, ordered(device('shed', { user: 'Kim', knows: false }), 'waits')], { company: true }) });
  await at.pick('Office · Kim');
  await at.filter('zebra');
  assert.match(at.group('settings-plugin-hits'), /Nothing ordered there for the company matches\. What Kim installed is not shown\./);
  assert.doesNotMatch(at.group('settings-plugin-hits'), /No plugin on/);
  await at.filter('garden');
  assert.match(at.group('settings-plugin-hits'), /1 plugin ordered there for the company matches\. What Kim installed is not shown\..*GardenInstalled there/);
  await at.pick('Shed · Kim');
  await at.filter('zebra');
  assert.match(at.group('settings-plugin-hits'), /What is on “Shed” is not known yet\./, 'also while an order waits for it');
});

test('where the store cannot be asked, a search says so', async () => {
  const at = await page({ discover: true, list: [plugin('garden')], not: ['plugins.find'] });
  await at.filter('garden');
  assert.match(at.group('settings-plugin-hits'), /This device cannot search the plugin store\. 1 installed plugin matches\./);
});

test('a folder added while words stand in the field: the page goes to it, and the words are gone', async () => {
  const setup: Setup = { list: [], picks: 'D:\\garden', discover: true };
  const at = await page(setup);
  await at.filter('zebra');
  setup.list = [plugin('garden')];
  await at.click('Choose…');
  assert.deepEqual(at.went().at(-1), { view: 'settings', section: 'plugins', entry: 'garden' });
  assert.equal(at.search()!.value ?? at.search()!.attributes.value, '');
  assert.match(at.group('settings-plugins'), /Garden/);
});

test('Show on a plugin whose folder is named discover goes to it, not to the other page', async () => {
  const at = await page({ discover: true, list: [plugin('discover')], store: closed });
  await at.filter('disc');
  await at.click('Show Discover');
  assert.deepEqual(at.went().at(-1), { view: 'settings', section: 'plugins', entry: '/discover' });
  assert.match(at.group('settings-plugins'), /Discover/);
});

test('Enter puts the keyboard away, but not while it only confirms what an input method composes', async () => {
  const at = await page({ list: [] });
  let left = 0;
  const press = (isComposing: boolean) => {
    for (const type of ['keydown', 'KeyDown']) at.search()!.fire(type, { key: 'Enter', isComposing, currentTarget: { blur: () => { left += 1; } } });
  };
  press(true);
  assert.equal(left, 0);
  press(false);
  assert.equal(left, 1);
});
