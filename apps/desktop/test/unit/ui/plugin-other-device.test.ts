// Settings › Plugins about another device, drawn for real (ui/settings/PluginDevices.tsx, PluginOrders.tsx over the stand-ins of
// test/helpers/plugins-page.ts): the choice at the top, the bar and the plugins of the chosen device, what waits here for this
// person's yes, and what they ordered for several devices.
// Owns: these assertions. Never: the install question (plugin-devices-page.test.ts), or what a bar holds (plugin-device-bar.test.ts).

import assert from 'node:assert/strict';
import type { PluginBarThere, PluginDevice } from '../../../src/shared/api/methods-plugin-devices.ts';
import { test } from '../../helpers/esbuild-gate.ts';
import { code, desk, device, having, ID, kim, laptop, look, ordered, ownFolder, phone, standing, store, there, waiting } from '../../helpers/plugin-devices.ts';
import { page, plugin, type Setup } from '../../helpers/plugins-page.ts';

const attic = device('attic', { plugins: [there('tides'), ownFolder('notes')], bars: [{ key: 'attic', off: ['notes'], order: ['notes'] }] });
const at_ = async (setup: Setup, chosen?: string) => { const at = await page(Object.assign(setup, { list: [], store, ...setup })); if (chosen) await at.pick(chosen); return at; };
const BAR = 'settings-device-bar', PLUGINS = 'settings-device-plugins', ASKS = 'settings-plugin-asks', ORDERS = 'settings-plugin-orders';

test('with one device there is no choice; with several another one stands in place of this one, and nothing of it is changed here', async () => {
  const one = await at_({ list: [plugin('garden')], devices: having([desk]) });
  assert.deepEqual(one.devices(), []);
  const at = await at_({ list: [plugin('garden')], devices: having([desk, attic, phone, kim], { company: true }) });
  assert.deepEqual(at.devices(), ['> Desk (this device)', 'Attic', 'Phone', 'Office · Kim']);
  assert.deepEqual(at.switches(), ['Garden in the bar']);
  await at.pick('Attic');
  assert.deepEqual(at.devices()[1], '> Attic');
  assert.deepEqual([at.switches(), at.switchedOn()], [['Notes in the bar', 'Tides in the bar'], ['Tides in the bar']]);
  assert.doesNotMatch(at.text(), /Garden/);
  await at.pick('Desk (this device)');
  assert.deepEqual(at.switches(), ['Garden in the bar']);
  assert.deepEqual(at.calls().filter(([method]) => method !== 'plugins.find'), []);
  assert.deepEqual((await at_({ entry: 'garden', list: [plugin('garden')], devices: having([desk, attic]) })).devices()[0], '> Desk (this device)');
});

test('the bar of another PC: a tick and a move send the whole bar, and two quick ticks both count', async () => {
  const keeps = (bar: Omit<PluginBarThere, 'key'>): PluginDevice => ({ ...attic, online: false, bars: [{ key: 'attic', ...bar }] });
  const setup: Setup = {
    devices: having([desk, keeps({ off: ['notes'], order: ['notes'] })]),
    does: { 'plugins.bar': (sent) => { const { off, order } = sent as PluginBarThere; setup.devices = having([desk, keeps({ off, order, waits: true })]); } },
  };
  const at = await at_(setup, 'Attic');
  assert.doesNotMatch(at.group(BAR), /takes this over/);
  await Promise.all([at.flip('Notes in the bar', true), at.flip('Tides in the bar', false)]);
  assert.deepEqual(at.sent('plugins.bar'), [{ key: 'attic', off: [], order: ['notes', 'tides'] }, { key: 'attic', off: ['tides'], order: ['notes', 'tides'] }]);
  assert.deepEqual(at.switchedOn(), ['Notes in the bar']);
  assert.match(at.group(BAR), /It takes this over when it is back online\./);
  assert.deepEqual(at.menu('Tides in the bar'), ['Move up', 'Move down (off)']);
  await at.fromMenu('Tides in the bar', 'Move up');
  assert.deepEqual(at.sent('plugins.bar')[2], { key: 'attic', off: ['tides'], order: ['tides', 'notes'] });
  assert.deepEqual(at.switches(), ['Tides in the bar', 'Notes in the bar']);
});

test('a phone has a bar and no plugins; the PC of somebody else has no bar here, and says that not everything is shown', async () => {
  const here = { ...desk, plugins: [there('tides'), there('big', { devices: 'pc' })], bars: [{ key: 'phone', off: ['tides'], order: [] }] };
  const at = await at_({ devices: having([here, phone, { ...kim, plugins: [there('tides')] }], { company: true }) }, 'Phone');
  assert.deepEqual([at.switches(), at.switchedOn()], [['Tides in the bar'], []]);
  assert.match(at.group(PLUGINS), /No plugins of its own.*Plugins are kept on a PC/);
  await at.pick('Office · Kim');
  assert.equal(at.group(BAR), '');
  assert.match(at.group(PLUGINS), /You see only what was ordered there for the company\. What Kim installed is not shown\./);
  await at.click('Pause Tides');
  assert.deepEqual(at.sent('plugins.order'), [{ id: ID, want: 'pause', on: ['office'] }]);
});

test('its plugins: pause and resume at once, Remove asks first, and one from an own folder is only shown', async () => {
  const setup: Setup = { devices: having([desk, attic]), does: { 'plugins.order': () => { setup.devices = having([desk, { ...attic, plugins: [there('tides', { is: 'paused' })] }]); } } };
  const at = await at_(setup, 'Attic');
  assert.match(at.group(PLUGINS), /Tides.*Runs there, and has a dashboard.*Notes.*Not from the store, so it can be paused or removed only on that PC/);
  assert.deepEqual(at.buttons().filter((name) => /Notes$/.test(name)), []);
  await at.click('Pause Tides');
  assert.match(at.group(PLUGINS), /Paused there/);
  await at.click('Resume Tides');
  await at.click('Remove Tides');
  assert.match(at.group(PLUGINS), /Remove Tides from “Attic”\? Its folder goes to the trash there, and what it saved there is deleted\./);
  assert.equal(at.sent('plugins.order').length, 2, 'not before the yes');
  await at.click('Remove');
  assert.deepEqual(at.sent('plugins.order'), ['pause', 'resume', 'remove'].map((want) => ({ id: ID, want, on: ['attic'] })));
  const refused = await at_({ devices: having([desk, attic]), fails: { 'plugins.order': 'This device is not linked any more' } }, 'Attic');
  await refused.click('Pause Tides');
  assert.match(refused.group(PLUGINS), /This device is not linked any more/);
});

test('what is on its way there stands in its list and can be taken back; nothing said yet is not the same as nothing there', async () => {
  const at = await at_({ devices: having([desk, ordered(laptop, 'waits')], { orders: [standing('device', { device: 'laptop' })] }), store }, 'Laptop');
  assert.match(at.group(PLUGINS), /Tides.*Your order: installs it when it is back online/);
  assert.equal(at.group(ORDERS), '', 'once is enough');
  await at.click('Take back Tides');
  assert.deepEqual(at.sent('plugins.cancel'), [{ key: 'one' }]);
  await at.hearDevices(having([desk, laptop]));
  assert.match(at.group(PLUGINS), /No plugins there.*Install one from the store below/);
  await at.hearDevices(having([desk, { ...laptop, knows: false }]));
  assert.match(at.group(PLUGINS), /Not known yet.*It may need a newer Autark first/);
});

test('a plugin of the store goes to the chosen device: the question begins there', async () => {
  const at = await at_({ devices: having([desk, laptop, attic]), install: [look(), { step: 'ordered' }] }, 'Laptop');
  await at.click('Install Tides');
  assert.equal(at.off('Install'), false);
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.install')[1], { id: ID, shown: 'first', on: ['laptop'] });
  await at.pick('Attic');
  assert.match(at.group('settings-plugin-search'), /Installed there/);
});

test('an install that waits for my yes shows what the store\'s own question shows, and needs its tick', async () => {
  const at = await at_({ devices: having([desk], { asks: [waiting({ ask: true })] }), install: [look(code)] });
  assert.match(at.group(ASKS), /Waiting for your yes.*Install Tides.*Ordered by Ada for the whole company/);
  await at.click('Look at Tides');
  assert.deepEqual(at.sent('plugins.install'), [{ id: ID, on: 'mine' }], 'it only looks');
  assert.match(at.group(ASKS), /Install Tides by maria-k\?.*can do everything on this PC that you can.*Its files on GitHub/);
  assert.equal(at.off('Install'), true);
  await at.tick();
  await at.click('Install');
  assert.deepEqual(at.sent('plugins.answer'), [{ mark: 'm1', yes: true, agreed: true }]);
});

test('my yes is for the version that was ordered; a no needs no look, and a removal says what goes', async () => {
  const at = await at_({ devices: having([desk], { asks: [waiting(), waiting({ mark: 'm2', plugin: 'ben.day', name: 'Day', want: 'remove', by: 'Ben', over: 'Cleo', on: 'device' })] }), install: [look({ shown: 'second' })] });
  await at.click('Look at Tides');
  assert.match(at.group(ASKS), /The store has another version by now\. Say no here, and ask Ada to order it again\./);
  assert.doesNotMatch(at.group(ASKS), /Install Tides by/);
  await at.click('No to Tides');
  assert.match(at.group(ASKS), /Remove Day.*Ordered by Ben for this PC\. It came here over a PC of Cleo/);
  await at.click('Look at Day');
  assert.match(at.group(ASKS), /Remove Day\? Its folder goes to .*, and what it saved is deleted\./);
  await at.click('Remove');
  assert.deepEqual(at.sent('plugins.answer'), [{ mark: 'm1', yes: false }, { mark: 'm2', yes: true }]);
  const other = await at_({ devices: having([desk], { asks: [waiting()] }), not: ['plugins.answer'] });
  assert.equal(other.group(ASKS), '', 'who cannot answer is not asked');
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
