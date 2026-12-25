// Which dashboards stand in a device's bar (shared/model/plugins.ts): all that can show, without the unticked ones, in the person's order.
// Owns: these assertions. Never: how the choice is stored (test/unit/settings/plugins-settings.test.ts) or the folders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { barAll, barChoices, barDashboards, barOff, barOrder, dashboardsOf, OWN_BAR, pluginKind, setBar, type PluginChoice } from '../../../src/shared/model/plugins.ts';

const plugin = (id: string, createdAt: number, more: Partial<PluginInfo> = {}): PluginInfo =>
  ({ id, title: id, dashboard: 'index.html', internet: false, paused: false, path: `/plugins/${id}`, createdAt, updatedAt: createdAt, ...more });
const choice = (bars: PluginChoice['bars']): PluginChoice => ({ paused: [], bars });

const LIST = [plugin('sales', 30), plugin('sync', 5, { dashboard: undefined }), plugin('my-day', 10), plugin('weather', 20)];
const ids = (list: PluginInfo[]) => list.map(({ id }) => id);
const shows = (list: PluginInfo[], chosen?: PluginChoice, device = OWN_BAR) => ids(barDashboards(list, chosen, device));

test('every dashboard shows by itself, the oldest first; a plugin without one does not', () => {
  for (const chosen of [undefined, choice({}), choice(undefined), choice({ [OWN_BAR]: {} })]) assert.deepEqual(shows(LIST, chosen), ['my-day', 'weather', 'sales']);
  assert.deepEqual(shows([]), []);
});

test('an unticked dashboard leaves this bar alone, and all of them may be unticked', () => {
  const chosen = choice({ [OWN_BAR]: { off: ['weather'] }, dev_phone: { off: ['my-day', 'weather', 'sales'] } });
  assert.deepEqual(shows(LIST, chosen), ['my-day', 'sales']);
  assert.deepEqual(shows(LIST, chosen, 'dev_phone'), []);
  assert.deepEqual(shows(LIST, chosen, 'dev_other'), ['my-day', 'weather', 'sales'], 'a device nobody set up shows them all');
});

test('one the store took out neither shows nor can be ticked, until the person switches it on again', () => {
  const store = { id: 'ada.weather', owner: 'ada', url: 'https://github.com/ada/weather', since: '2026-12-20' };
  const list = (out?: 'harmful') => LIST.map((entry) => (entry.id === 'weather' ? { ...entry, store: { ...store, ...(out ? { out } : {}) } } : entry));
  const chosen = choice({ [OWN_BAR]: { order: ['weather', 'sales', 'my-day'] } });
  assert.deepEqual(shows(list('harmful'), chosen), ['sales', 'my-day'], 'its page would not open');
  assert.deepEqual(ids(barChoices(list('harmful'), chosen, OWN_BAR)), ['sales', 'my-day']);
  assert.deepEqual(shows(list(), chosen), ['weather', 'sales', 'my-day'], 'it is back at its place');
});

test('the person\'s order counts, and a new dashboard comes after the arranged ones', () => {
  const chosen = choice({ [OWN_BAR]: { order: ['sales', 'my-day'] } });
  assert.deepEqual(shows(LIST, chosen), ['sales', 'my-day', 'weather']);
  assert.deepEqual(shows([...LIST, plugin('board', 1)], chosen), ['sales', 'my-day', 'board', 'weather']);
});

test('paused or away it leaves the bar, and it comes back to its place', () => {
  const chosen = choice({ [OWN_BAR]: { order: ['sales', 'weather', 'my-day'] } });
  assert.deepEqual(shows(LIST.map((entry) => (entry.id === 'weather' ? { ...entry, paused: true } : entry)), chosen), ['sales', 'my-day']);
  assert.deepEqual(shows(LIST.filter(({ id }) => id !== 'weather'), chosen), ['sales', 'my-day']);
  assert.deepEqual(shows(LIST, chosen), ['sales', 'weather', 'my-day']);
});

test('what one can tick keeps an unticked dashboard at its place', () => {
  const chosen = choice({ [OWN_BAR]: { off: ['weather'], order: ['sales', 'weather', 'my-day'] } });
  assert.deepEqual(ids(barChoices(LIST, chosen, OWN_BAR)), ['sales', 'weather', 'my-day']);
  assert.deepEqual(shows(LIST, chosen), ['sales', 'my-day']);
});

test('a plugin installed for some devices shows on those alone, and is no choice on the others', () => {
  const chosen: PluginChoice = { paused: [], bars: { dev_phone: { order: ['weather', 'sales'] } }, only: { weather: ['dev_phone'], sales: [OWN_BAR, 'dev_phone'], 'my-day': [] } };
  assert.deepEqual(shows(LIST, chosen), ['sales']);
  assert.deepEqual(shows(LIST, chosen, 'dev_phone'), ['weather', 'sales']);
  assert.deepEqual(shows(LIST, chosen, 'dev_other'), []);
  assert.deepEqual(ids(barChoices(LIST, chosen, OWN_BAR)), ['sales'], 'nor can one tick it there');
  assert.deepEqual(shows([plugin('constructor', 1), plugin('toString', 2)], chosen), ['constructor', 'toString'], 'a folder with such a name is limited by its own entry alone');
});

test('a plugin for PCs only shows on no phone, one for phones only on no PC, and a browser counts as a PC', () => {
  const list = [plugin('both', 1), plugin('desk', 2, { devices: 'pc' }), plugin('pocket', 3, { devices: 'phone' })];
  assert.deepEqual(shows(list), ['both', 'desk']);
  assert.deepEqual(shows(list, undefined, 'dev_phone'), ['both', 'pocket'], 'without more to go by, another device is a phone');
  assert.deepEqual(ids(barDashboards(list, undefined, 'dev_browser', pluginKind('browser'))), ['both', 'desk']);
  assert.deepEqual(ids(barDashboards(list, undefined, 'dev_phone', pluginKind('phone'))), ['both', 'pocket']);
  assert.deepEqual(shows(list, { paused: [], only: { desk: ['dev_phone'] } }, 'dev_phone'), ['both', 'pocket'], 'also when somebody chose that phone for it');
});

test('the order that is saved names all of them, also those that are paused or away', () => {
  assert.deepEqual(barOrder(LIST, undefined, OWN_BAR), ['my-day', 'weather', 'sales']);
  const chosen = choice({ [OWN_BAR]: { off: ['sales'], order: ['gone', 'weather'] } });
  assert.deepEqual(barOrder(LIST, chosen, OWN_BAR), ['gone', 'weather', 'my-day', 'sales']);
  assert.deepEqual(barOrder(LIST, chosen, 'dev_phone'), ['my-day', 'weather', 'sales'], 'another device has its own');
});

test('Settings lists also what was installed for other devices only, and what a device does not show says both reasons', () => {
  const chosen: PluginChoice = { paused: [], bars: { [OWN_BAR]: { off: ['sales'], order: ['weather', 'sales'] } }, only: { weather: ['dev_phone'], sales: ['dev_phone'], 'my-day': [OWN_BAR] } };
  assert.deepEqual(ids(barAll(LIST, chosen, OWN_BAR)), ['weather', 'sales', 'my-day']);
  assert.deepEqual(barOrder(LIST, chosen, OWN_BAR), ['weather', 'sales', 'my-day'], 'so it can be moved there too');
  assert.deepEqual(barOff(chosen, OWN_BAR), ['sales', 'weather'], 'each once');
  assert.deepEqual(barOff(chosen, 'dev_phone'), ['my-day'], 'also of a device nobody arranged');
  assert.deepEqual([barOff(undefined, OWN_BAR), barOff(choice({}), OWN_BAR)], [[], []]);
  assert.deepEqual(ids(barAll([plugin('desk', 1, { devices: 'pc' })], undefined, 'dev_phone')), [], 'what is not for phones is no choice on one');
});

test('a whole bar that was set on another PC switches on what it says, and leaves alone what it does not name', () => {
  const chosen: PluginChoice = { paused: [], bars: { dev_phone: { off: ['old', 'sales'], order: ['old', 'sales'] } }, only: { weather: [OWN_BAR], 'my-day': [OWN_BAR], garden: [OWN_BAR] } };
  assert.deepEqual(setBar(chosen, 'dev_phone', { off: ['sales', 'my-day'], order: ['weather', 'sales', 'my-day'] }), {
    bars: { dev_phone: { off: ['sales', 'old'], order: ['weather', 'sales', 'my-day', 'old'] } },
    only: { weather: [OWN_BAR, 'dev_phone'] },
  }, 'my-day is off there because it was installed for the PC alone: that is no tick taken out; garden is not on the other PC');
  assert.deepEqual(setBar(undefined, OWN_BAR, { off: ['sales'], order: ['weather', 'sales'] }), { bars: { [OWN_BAR]: { off: ['sales'], order: ['weather', 'sales'] } } });
  assert.deepEqual(setBar(chosen, OWN_BAR, { off: ['weather'], order: ['weather'] }), { bars: { [OWN_BAR]: { off: ['weather'], order: ['weather'] } } });
});

test('two of the same moment stand by name, and the list handed in keeps its order', () => {
  const list = [...LIST, plugin('board', 10)];
  const before = ids(list);
  assert.deepEqual(ids(dashboardsOf(list)), ['board', 'my-day', 'weather', 'sales']);
  shows(list, choice({ [OWN_BAR]: { order: ['sales'] } }));
  assert.deepEqual(ids(list), before);
});
