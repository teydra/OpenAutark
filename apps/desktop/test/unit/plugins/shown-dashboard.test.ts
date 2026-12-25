// Which dashboard shows (shared/model/plugins.ts): the person's choice while it is there and not paused, else the oldest.
// Owns: these assertions. Never: how the choice is stored (test/unit/settings/plugins-settings.test.ts) or the folders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';
import { dashboardsOf, shownDashboard, type PluginChoice } from '../../../src/shared/model/plugins.ts';

const plugin = (id: string, createdAt: number, more: Partial<PluginInfo> = {}): PluginInfo =>
  ({ id, title: id, dashboard: 'index.html', internet: false, paused: false, path: `/plugins/${id}`, createdAt, updatedAt: createdAt, ...more });
const choice = (more: Partial<PluginChoice> = {}): PluginChoice => ({ showDashboard: true, dashboard: '', paused: [], ...more });

const LIST = [plugin('sales', 30), plugin('sync', 5, { dashboard: undefined }), plugin('my-day', 10), plugin('weather', 20)];
const shows = (list: PluginInfo[], chosen?: PluginChoice) => shownDashboard(list, chosen)?.id;

test('the chosen dashboard shows; without a choice the oldest one', () => {
  assert.equal(shows(LIST, choice({ dashboard: 'weather' })), 'weather');
  assert.equal(shows(LIST, choice()), 'my-day');
  assert.equal(shows(LIST), 'my-day', 'settings read before the section existed');
});

test('a choice that is paused, gone or shows nothing gives way to the oldest, and holds again when it is back', () => {
  const chosen = choice({ dashboard: 'weather' });
  assert.equal(shows(LIST.map((entry) => (entry.id === 'weather' ? { ...entry, paused: true } : entry)), chosen), 'my-day');
  assert.equal(shows(LIST.filter(({ id }) => id !== 'weather'), chosen), 'my-day');
  assert.equal(shows(LIST, choice({ dashboard: 'sync' })), 'my-day', 'a plugin without a dashboard');
  assert.equal(shows(LIST, chosen), 'weather');
});

test('one the store took out neither shows nor can be picked, until the person switches it on again', () => {
  const store = { id: 'ada.weather', owner: 'ada', url: 'https://github.com/ada/weather', since: '2026-12-20' };
  const list = (out?: 'harmful') => LIST.map((entry) => (entry.id === 'weather' ? { ...entry, store: { ...store, ...(out ? { out } : {}) } } : entry));
  const chosen = choice({ dashboard: 'weather' });
  assert.equal(shows(list('harmful'), chosen), 'my-day', 'its page would not open');
  assert.deepEqual(dashboardsOf(list('harmful')).map(({ id }) => id), ['my-day', 'sales']);
  assert.equal(shows(list(), chosen), 'weather', 'the choice holds again');
});

test('switched off, none shows, whatever is chosen; without a dashboard that can show there is none', () => {
  assert.equal(shows(LIST, choice({ showDashboard: false })), undefined);
  assert.equal(shows(LIST, choice({ showDashboard: false, dashboard: 'weather' })), undefined);
  assert.equal(shows([], choice({ dashboard: 'weather' })), undefined);
  assert.equal(shows([plugin('sync', 5, { dashboard: undefined }), plugin('my-day', 10, { paused: true })], choice()), undefined);
});

test('the ones to pick from are in order of age, two of the same moment by name, and the list handed in keeps its order', () => {
  const list = [...LIST, plugin('board', 10)];
  const before = list.map(({ id }) => id);
  assert.deepEqual(dashboardsOf(list).map(({ id }) => id), ['board', 'my-day', 'weather', 'sales']);
  assert.deepEqual(list.map(({ id }) => id), before);
});
