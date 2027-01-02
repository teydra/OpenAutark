// Settings › Plugins about another device, drawn for real (ui/settings/PluginDevices.tsx, PluginOrders.tsx over the stand-ins of
// test/helpers/plugins-page.ts): the choice in the menu beside the search, the bar and the plugins of the chosen device, what waits here for this
// person's yes, and what they ordered for several devices.
// Owns: these assertions. Never: the install question (plugin-devices-page.test.ts), or what a bar holds (plugin-device-bar.test.ts).

import assert from 'node:assert/strict';
import type { PluginBarThere, PluginDevice } from '../../../src/shared/api/methods-plugin-devices.ts';
import { test } from 'node:test';
import { code, desk, device, having, ID, kim, laptop, look, ordered, ownFolder, phone, standing, store, there, waiting } from '../../helpers/plugin-devices.ts';
import { page, plugin, type Setup } from '../../helpers/plugins-page.ts';

const attic = device('attic', { plugins: [there('tides'), ownFolder('notes')], bars: [{ key: 'attic', off: ['notes'], order: ['notes'] }] });
const at_ = async (setup: Setup, chosen?: string) => { const at = await page(Object.assign(setup, { list: [], store, ...setup })); if (chosen) await at.pick(chosen); return at; };
const BAR = 'settings-device-bar', PLUGINS = 'settings-device-plugins', ASKS = 'settings-plugin-asks', COMING = 'settings-plugin-coming', ORDERS = 'settings-plugin-orders';
/** What can be done with Tides in the list of the chosen device; the store below has buttons for it too. */
const steps = (at: Awaited<ReturnType<typeof page>>): string[] => at.buttons(PLUGINS).filter((name) => / Tides$/.test(name)).map((name) => name.replace(' Tides', ''));

test('with one device there is no choice; with several another one stands in place of this one, and nothing of it is changed here', async () => {
  const one = await at_({ list: [plugin('garden')], devices: having([desk]) });
  assert.deepEqual(await one.devices(), []);
  const at = await at_({ list: [plugin('garden')], devices: having([desk, attic, phone, kim], { company: true }) });
  assert.doesNotMatch(at.text(), /Attic|Each device/, 'in sight only once it is chosen');
  assert.deepEqual(await at.devices(), ['> Desk (this device)', 'Attic', 'Phone', 'Office · Kim']);
  assert.match(at.group('settings-plugins'), /Garden/);
  await at.pick('Attic');
  assert.deepEqual((await at.devices())[1], '> Attic');
  assert.match(at.text(), /You see “Attic”/);
  assert.deepEqual([at.switches(), at.switchedOn()], [['Notes in the bar', 'Tides in the bar'], ['Tides in the bar']]);
  assert.doesNotMatch(at.text(), /Garden/);
  await at.click('Back to this device');
  assert.match(at.group('settings-plugins'), /Garden/);
  assert.deepEqual([at.switches(), at.group(PLUGINS)], [[], '']);
  await at.pick('Attic');
  await at.pick('Desk (this device)');
  assert.equal(at.group(PLUGINS), '', 'the menu leads back too');
  assert.deepEqual(at.calls().filter(([method]) => method !== 'plugins.find'), []);
  assert.deepEqual((await (await at_({ entry: 'garden', list: [plugin('garden')], devices: having([desk, attic]) })).devices())[0], '> Desk (this device)');
});

test('choosing a phone that cannot show the plugin never picks a different target, even with an older order for all', async () => {
  for (const orders of [[], [standing('mine')]]) {
    const at = await at_({ devices: having([desk, phone], { orders }), install: [look({ devices: 'pc' }), { step: 'ordered' }] }, 'Phone');
    await at.click('Install Tides');
    assert.match(at.text(), /Phone · not for phones/);
    assert.equal(at.off('Install'), true, 'nothing else is chosen');
    await at.choose('Desk (this device)');
    await at.click('Install');
    assert.deepEqual(at.sent('plugins.install')[1], { id: ID, shown: 'first', on: ['desk'] });
  }
});

test('an install that waits for my yes shows what the store\'s own question shows, and needs its tick', async () => {
  const at = await at_({ devices: having([desk], { asks: [waiting({ ask: true })] }), install: [look(code)] });
  assert.match(at.group(ASKS), /Waiting for your yes.*Install Tides.*Ordered by Ada for the whole company/);
  await at.click('Look at Tides by maria-k');
  assert.deepEqual(at.sent('plugins.install'), [{ id: ID, on: 'mine' }], 'it only looks');
  assert.match(at.group(ASKS), /Install Tides by maria-k\?.*can do everything on this PC that you can.*Its files on GitHub/);
  assert.equal(at.off('Install'), true);
  await at.tick();
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.answer'), [{ mark: 'm1', yes: true, agreed: true }]);
});

test('my yes is for the version that was ordered; a no needs no look, and a removal says what goes', async () => {
  const at = await at_({ devices: having([desk], { asks: [waiting(), waiting({ mark: 'm2', plugin: 'ben.day', name: 'Day', want: 'remove', shown: undefined, by: 'Ben', over: 'Cleo', on: 'device' })] }), install: [look({ shown: 'second' })] });
  await at.click('Look at Tides by maria-k');
  assert.match(at.group(ASKS), /The store has another version by now\. Say no here, and ask Ada to order it again\./);
  assert.doesNotMatch(at.group(ASKS), /Install Tides by maria-k\?/);
  await at.click('No to Tides by maria-k');
  assert.match(at.group(ASKS), /Remove Day.*Ordered by Ben for this PC\. It came here over a PC of Cleo/);
  await at.click('Look at Day by ben');
  assert.match(at.group(ASKS), /Remove Day by ben\? Its folder goes to .*\. Autark deletes its settings, saved state and data folder\. Keys chosen from Secrets or still needed elsewhere stay\./);
  await at.click('Remove');
  assert.deepEqual(at.sent('plugins.answer'), [{ mark: 'm1', yes: false }, { mark: 'm2', yes: true }]);
  const other = await at_({ devices: having([desk], { asks: [waiting()] }), not: ['plugins.answer'] });
  assert.equal(other.group(ASKS), '', 'who cannot answer is not asked');
});

test('a pause that installs asks what an install asks; one I ordered myself elsewhere says so', async () => {
  const at = await at_({ devices: having([desk], { asks: [waiting({ want: 'pause', ask: true, own: true, on: 'mine' })] }), install: [look(code)] });
  assert.match(at.group(ASKS), /Pause Tides by maria-k.*You ordered this on another device, for all your devices/);
  await at.click('Look at Tides by maria-k');
  assert.match(at.group(ASKS), /Install Tides by maria-k\?.*can do everything on this PC that you can.*It is installed paused\. Its program starts when you switch it on\./);
  assert.doesNotMatch(at.group(ASKS), /starts as soon as/);
  await at.tick();
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.answer'), [{ mark: 'm1', yes: true, agreed: true }]);
  const secure = await at_({ devices: having([desk], { asks: [waiting({ want: 'pause', ask: true })] }), install: [look(code)], secure: true });
  await secure.click('Look at Tides by maria-k');
  assert.match(secure.group(ASKS), /It is installed paused\. Its program starts when you switch it on\. Your tick is also the yes Secure mode asks for\./);
  const form = await at_({ devices: having([desk], { asks: [waiting({ want: 'pause', ask: true })] }), install: [look({ ...code, asks: [{ words: 'your port' }] })] });
  await form.click('Look at Tides by maria-k');
  assert.match(form.group(ASKS), /"your port".*It is installed paused\. Its program starts once you switch it on and fill in the required fields\./);
  const bare = await at_({ devices: having([desk], { asks: [waiting({ want: 'pause', shown: undefined })] }) });
  await bare.click('Look at Tides by maria-k');
  await bare.click('Pause');
  assert.deepEqual([bare.sent('plugins.install'), bare.sent('plugins.answer')], [[], [{ mark: 'm1', yes: true }]], 'nothing to install, nothing to look up');
});

test('a new version goes to the chosen device from its own row, one order at a time', async () => {
  const old = { ...attic, plugins: [there('tides', { hash: 'old', newer: true })] };
  const at = await at_({ devices: having([desk, old]), install: [look(), { step: 'ordered' }] }, 'Attic');
  assert.match(at.group(PLUGINS), /The store has a new version of it/);
  assert.deepEqual(steps(at), ['New version', 'Pause', 'Remove']);
  await at.click('New version Tides');
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install'), [{ id: ID, on: ['attic'] }, { id: ID, shown: 'first', on: ['attic'] }]);
  const others = { alone: [standing('device', { device: 'attic' })], wide: [standing('mine')] };
  for (const [stage, orders, left] of [
    ['waits', others.alone, ['Take back']], ['failed', others.alone, ['Order again', 'Take back', 'Pause', 'Remove']],
    ['works', others.wide, ['Pause', 'Remove']], ['done', others.wide, ['New version', 'Pause', 'Remove']],
  ] as const) assert.deepEqual(steps(await at_({ devices: having([desk, ordered(old, stage)], { orders: [...orders] }) }, 'Attic')), left, stage);
  const may = await at_({ devices: having([desk, old]), not: ['plugins.install'] }, 'Attic');
  assert.deepEqual(steps(may), ['Pause', 'Remove']);
  assert.match(may.group(PLUGINS), /The store has a new version of it/);
});

test('what stands for all my devices can be paused, resumed, removed or taken back there; an order nobody follows only taken back', async () => {
  const acts = async (more: Parameters<typeof standing>[1] = {}, on: 'mine' | 'company' = 'mine', company = false) => {
    const at = await at_({ devices: having([desk, ordered(laptop, 'waits')], { company, orders: [standing(on, more)] }) });
    return { at, names: at.buttons().filter((name) => /(everywhere|back) Tides$/.test(name)).map((name) => name.replace(' Tides', '')) };
  };
  const { at, names } = await acts();
  assert.deepEqual(names, ['Pause everywhere', 'Take back', 'Remove everywhere']);
  assert.match(at.group(ORDERS), /Install on all your devices.*Laptop: installs it when it is back online/);
  await at.click('Pause everywhere Tides');
  await at.click('Remove everywhere Tides');
  assert.match(at.group(ORDERS), /Remove Tides from all your devices\?/);
  await at.click('Remove');
  assert.deepEqual(at.sent('plugins.order'), [{ id: ID, want: 'pause', on: 'mine' }, { id: ID, want: 'remove', on: 'mine' }]);
  assert.deepEqual((await acts({ want: 'pause' })).names, ['Resume everywhere', 'Take back', 'Remove everywhere']);
  assert.deepEqual((await acts({ want: 'remove' })).names, ['Take back']);
  assert.deepEqual((await acts({}, 'company', true)).names, ['Pause everywhere', 'Take back', 'Remove everywhere']);
  assert.deepEqual((await acts({}, 'company')).names, ['Take back'], 'no CEO any more');
  const broke = await at_({ devices: having([desk, attic, ordered(laptop, 'failed', 'space')], { orders: [standing('mine')] }), install: [look(), { step: 'ordered' }] }, 'Attic');
  await broke.click('Order again Tides');
  await broke.click('Install');
  assert.deepEqual(broke.sent('plugins.install')[1], { id: ID, shown: 'first', on: 'mine' }, 'where the order was for');
  const gone = await acts({ gone: true });
  assert.deepEqual(gone.names, ['Take back']);
  assert.match(gone.at.group(ORDERS), /not linked any more, so no PC follows it/);
});

test('who may only look sees how it stands on each device, and no button', async () => {
  const not = ['plugins.order', 'plugins.cancel', 'plugins.bar', 'plugins.answer', 'plugins.install'];
  const at = await at_({ not, devices: having([desk, { ...ordered(attic, 'works'), orders: [{ plugin: ID, want: 'pause', stage: 'works' }] }], { orders: [standing('mine')] }) }, 'Attic');
  assert.deepEqual(at.switches(), []);
  assert.match(at.group(BAR), /Notes.*Not in the bar.*Tides.*In the bar/);
  assert.match(at.group(PLUGINS), /Your order: is working on it/);
  assert.deepEqual(at.buttons().filter((name) => /Pause|Resume|Remove|Take back|Install/.test(name)), []);
});
