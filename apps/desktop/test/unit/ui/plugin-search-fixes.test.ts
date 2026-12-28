// The search field of Settings › Plugins where it is easy to lose: what stands above the first match, another device chosen, an
// order that came to nothing, a plugin added while words stand in the field, words that a link brought, a folder named like the
// other page, and Enter while an input method composes (drawn over the stand-ins of test/helpers/plugins-page.ts).
// Owns: these assertions. Never: talks to a runtime or a store.

import assert from 'node:assert/strict';
import { test } from '../../helpers/esbuild-gate.ts';
import { desk, device, having, ID, ordered, REPO, standing, store, there } from '../../helpers/plugin-devices.ts';
import { page, plugin, settle, type Setup } from '../../helpers/plugins-page.ts';

const closed = () => ({ at: '', total: 0, plugins: [], notYet: true as const });
const laptop = device('laptop', { plugins: [there('garden')] });
const unknown = device('attic', { knows: false });
const tides = { orders: [standing('mine')] };
type Page = Awaited<ReturnType<typeof page>>;
const words = (at: Page) => at.search()!.value ?? at.search()!.attributes.value;
const chosen = (at: Page) => at.devices().filter((name) => name.startsWith('> '));

/** These words stand on the page one after the other. */
const inOrder = (at: Page, ...parts: string[]) => {
  const text = at.text();
  let from = 0;
  for (const part of parts) {
    const found = text.indexOf(part, from);
    assert.ok(found >= 0, `"${part}" after what comes before it in ${JSON.stringify(parts)}: ${text}`);
    from = found + part.length;
  }
};
const DEVICE = 'Each device has its own bar', STORE = 'no person reads their code', TIDES = 'Tidesby maria-k';

test('while words are typed, what they find comes first on both pages, then the explanation, then the device', async () => {
  const mine = plugin('tides', { store: { id: ID, owner: 'maria-k', url: REPO, since: '2027-01-05' } });
  const at = await page({ discover: true, list: [plugin('garden'), mine], store, devices: having([desk, laptop]) });
  inOrder(at, DEVICE, STORE, TIDES);
  await at.filter('tides');
  for (let tries = 0; !at.text().includes('1 found') && tries < 60; tries += 1) await settle();
  inOrder(at, '1 found', TIDES, STORE, DEVICE);
  await at.tab('Installed');
  assert.equal(words(at), 'tides');
  inOrder(at, TIDES, 'If a plugin is taken out of the store', DEVICE);
  await at.filter('');
  inOrder(at, DEVICE, 'Garden', 'If a plugin is taken out of the store', TIDES);
});

test('the same with another device chosen, and the title says whose plugins these are, since the choice stands below', async () => {
  const at = await page({ list: [], store: closed, devices: having([desk, laptop]) });
  await at.pick('Laptop');
  inOrder(at, DEVICE, 'Its plugins', 'What you change here is done there by itself.', 'Garden');
  await at.filter('garden');
  inOrder(at, 'Plugins on “Laptop”', 'Garden', 'What you change here is done there by itself.', DEVICE);
  await at.tab('Discover');
  inOrder(at, '1 plugin on “Laptop” matches.', 'Garden', DEVICE);
});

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

test('an order that failed there says so in the search, in the words of the Installed page', async () => {
  const at = await page({ discover: true, list: [], store: closed, devices: having([desk, ordered(laptop, 'failed', 'space')], tides) });
  await at.pick('Laptop');
  await at.filter('tides');
  const failed = /TidesYour order: not installed: there is no room left/;
  assert.match(at.group('settings-plugin-hits'), failed);
  assert.match(at.group('settings-plugin-hits'), /1 plugin ordered for “Laptop” matches\./, 'it never came there, so it does not count as there');
  await at.filter('d');
  assert.match(at.group('settings-plugin-hits'), /2 plugins on “Laptop” or ordered for it match\..*GardenInstalled there/);
  await at.filter('tides');
  await at.click('Look in Installed');
  assert.match(at.group('settings-device-plugins'), failed);
});

test('an order that waits says that it waits, also for a PC that has not told what it has', async () => {
  const at = await page({ discover: true, list: [], store: closed, devices: having([desk, ordered(laptop, 'waits'), ordered(unknown, 'waits')], tides) });
  await at.pick('Laptop');
  await at.filter('tides');
  assert.match(at.group('settings-plugin-hits'), /TidesYour order: has not answered yet/);
  await at.pick('Attic');
  assert.match(at.group('settings-plugin-hits'), /1 plugin ordered for “Attic” matches\. What is on “Attic” is not known yet\./);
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

/** A page where a folder is being copied in; `end` ends the copy. */
async function copies() {
  let done = () => {};
  const setup: Setup = { list: [], picks: 'D:\\garden', discover: true, copying: new Promise((ended) => { done = ended; }), devices: having([desk, laptop]) };
  const at = await page(setup);
  return { at, async end() { setup.list = [plugin('garden')]; done(); await settle(); await settle(); } };
}
/** It stays 20 seconds: whoever began a long copy may look elsewhere when it ends. */
const ADDED = [{ title: 'Garden was added', route: '#/settings/plugins/garden', ms: 20_000 }];

test('another device chosen during a long copy: the page stays at it, and a notice leads to the new plugin', async () => {
  const { at, end } = await copies();
  await at.click('Choose…');
  await at.pick('Laptop');
  await end();
  assert.deepEqual(chosen(at), ['> Laptop']);
  assert.deepEqual(at.went(), []);
  assert.deepEqual(at.sent('toast'), ADDED);
});

test('other words typed during a long copy stay, and a notice leads to the new plugin', async () => {
  const { at, end } = await copies();
  await at.filter('zebra');
  await at.click('Choose…');
  await at.filter('sales');
  await end();
  assert.equal(words(at), 'sales');
  assert.deepEqual(at.went(), []);
  assert.deepEqual(at.sent('toast'), ADDED);
});

test('nothing else done during a long copy: the page goes to the new plugin, without a notice', async () => {
  const { at, end } = await copies();
  await at.filter('zebra');
  await at.click('Choose…');
  await end();
  assert.deepEqual(at.went(), [{ view: 'settings', section: 'plugins', entry: 'garden' }]);
  assert.deepEqual(at.sent('toast'), []);
});

test('the words that a link brought go along to the plugins of the chosen device, and find it there', async () => {
  const at = await page({ entry: 'maria-k.garden', list: [], store: closed, devices: having([desk, ordered(laptop, 'waits')], tides) });
  assert.equal(words(at), 'maria-k.garden');
  await at.pick('Laptop');
  assert.match(at.group('settings-plugin-hits'), /1 plugin on “Laptop” matches\..*GardenInstalled there/);
  await at.click('Look in Installed');
  assert.equal(words(at), 'maria-k.garden');
  assert.deepEqual(chosen(at), ['> Laptop']);
  assert.match(at.group('settings-device-plugins'), /Garden/);
  assert.doesNotMatch(at.group('settings-device-plugins'), /Tides|No plugin there/);
  await at.filter('maria-k.tides');
  assert.match(at.group('settings-device-plugins'), /Tides/, 'also one that is only ordered');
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
