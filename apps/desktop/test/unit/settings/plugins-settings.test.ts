// The settings of plugins: `plugins` (what is paused, and each device's bar) with its defaults and what it
// refuses, that it stays on this PC and in this company, and that having read the explanation of the plus goes with the person.
// Owns: these assertions. Never: which dashboard that means (test/unit/plugins/shown-dashboard.test.ts) or the folders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { PLUGIN_BARS_MAX, PLUGIN_DEVICE_MAX, PLUGIN_LIST_MAX, PLUGIN_NAME_MAX } from '../../../src/runtime/settings/schema.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { scopeOf, sharedHere } from '../../../src/shared/model/settings-scope.ts';
import { edit, send, settled, unit, withStore } from '../devices/sync-kinds-rig.ts';
import { link, Net } from '../devices/sync-net.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Vienna' };
const DEFAULTS = { paused: [], bars: {}, only: {} };
const store = () => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env });

test('a settings file from before plugins has the defaults: every dashboard shows everywhere, nothing is paused', (t) => {
  const temp = tempDir();
  const time = clock();
  writeFileSync(path.join(temp.dir, 'settings.json'), JSON.stringify({ profile: { name: 'Ada', company: 'C' }, preferences: { theme: 'dark' } }));
  const root = new RootWatcher({ root: temp.dir, clock: time, watch: false, debounceMs: 1, maxWaitMs: 5 });
  root.start();
  const old = new SettingsStore({ db: memoryDb(), bus: recordingBus().bus, clock: time, env, dataDir: temp.dir, root });
  t.after(() => { old.close(); root.stop(); temp.cleanup(); });
  assert.equal(old.get().preferences.theme, 'dark', 'the file is read');
  assert.deepEqual(old.get().plugins, DEFAULTS);
  assert.ok(!old.get().preferences.pluginsIntroSeen, 'the plus is not explained yet');
});

test('a device changes its own list alone, a list is replaced, and a folder that is not there may be named', () => {
  const s = store();
  s.update({ plugins: { bars: { self: { off: ['weather'] } } } });
  s.update({ plugins: { bars: { dev_phone: { order: ['my-day', 'weather'] } } } });
  s.update({ plugins: { paused: ['weather', 'Küche & Garten'], bars: { self: { order: ['my-day'] } } } });
  assert.deepEqual(s.get().plugins, { paused: ['weather', 'Küche & Garten'], bars: { self: { off: ['weather'], order: ['my-day'] }, dev_phone: { order: ['my-day', 'weather'] } }, only: {} });
  s.update({ plugins: { paused: [], bars: { self: { off: [] } } } });
  assert.deepEqual(s.get().plugins, { paused: [], bars: { self: { off: [], order: ['my-day'] }, dev_phone: { order: ['my-day', 'weather'] } }, only: {} });
  s.update({ plugins: { bars: { self: null } } } as never);
  assert.deepEqual(s.get().plugins?.bars, { dev_phone: { order: ['my-day', 'weather'] } }, 'null takes a device\'s bar back to every dashboard');
});

test('for which devices a plugin is: one entry changes alone, its list is replaced, and null takes it back to every device', () => {
  const s = store();
  s.update({ plugins: { only: { weather: ['self'], 'my-day': [] } } });
  s.update({ plugins: { only: { weather: ['self', 'dev_phone'] } } });
  assert.deepEqual(s.get().plugins, { paused: [], bars: {}, only: { weather: ['self', 'dev_phone'], 'my-day': [] } });
  s.update({ plugins: { only: { weather: null } } } as never);
  assert.deepEqual(s.get().plugins?.only, { 'my-day': [] });
});

test('what is no choice is refused with the key\'s name, and nothing of it is kept', () => {
  const s = store();
  const long = 'x'.repeat(PLUGIN_NAME_MAX + 1);
  const many = Array.from({ length: PLUGIN_LIST_MAX + 1 }, (_, i) => `p${i}`);
  const noList = ['weather', { weather: true }, [1], [''], [long], ['a\nb'], many];
  const refused = (plugins: object, path: RegExp) => {
    assert.throws(() => s.update({ plugins } as never), path, JSON.stringify(plugins).slice(0, 60));
    assert.deepEqual(s.get().plugins, DEFAULTS);
  };
  for (const value of noList) {
    refused({ paused: value }, /plugins\.paused/);
    refused({ bars: { self: { off: value } } }, /plugins\.bars\.self\.off/);
    refused({ bars: { self: { order: value } } }, /plugins\.bars\.self\.order/);
  }
  for (const bars of ['self', ['self'], { '': {} }, { 'a\nb': {} }, { [long]: {} }, Object.fromEntries(many.map((id) => [id, {}]))]) refused({ bars }, /plugins\.bars/);
  for (const bar of [['weather'], 'weather', true]) refused({ bars: { self: bar } }, /plugins\.bars\.self/);
  refused({ bars: { self: { hidden: [] } } }, /plugins\.bars\.self\.hidden/);
  const tooMany = Array.from({ length: PLUGIN_BARS_MAX + 1 }, (_, i) => `d${i}`);
  for (const value of ['self', { self: true }, [1], [''], ['x'.repeat(PLUGIN_DEVICE_MAX + 1)], ['a\nb'], tooMany]) refused({ only: { weather: value } }, /plugins\.only\.weather/);
  for (const only of ['weather', ['weather'], { '': [] }, { 'a\nb': [] }, { [long]: [] }, Object.fromEntries(many.map((id) => [id, []]))]) refused({ only }, /plugins\.only/);
  refused({ hidden: true }, /hidden/);
  assert.throws(() => s.update({ preferences: { pluginsIntroSeen: 'yes' } } as never), /pluginsIntroSeen/);
  const full = many.slice(1);
  s.update({ plugins: { paused: full, bars: Object.fromEntries(full.map((id) => [id, { off: [long.slice(1)], order: full }])) } });
  assert.equal(s.get().plugins?.paused.length, PLUGIN_LIST_MAX, 'the limits themselves are allowed');
  assert.equal(Object.keys(s.get().plugins?.bars ?? {}).length, PLUGIN_BARS_MAX);
});

test('the choice stays on this PC and in this company; that the plus was explained goes to the person\'s other PCs', async () => {
  for (const key of ['paused', 'bars', 'only']) {
    assert.equal(scopeOf(`plugins.${key}`), 'here', key);
    assert.equal(sharedHere(`plugins.${key}`), false, key);
  }
  assert.equal(scopeOf('preferences.pluginsIntroSeen'), 'user');
  assert.equal(sharedHere('preferences.pluginsIntroSeen'), true, 'nor explained again in their other company here');
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  link(a, b);
  await settled();
  const before = b.store.current.plugins;
  edit(a, { plugins: { paused: ['weather'], bars: { self: { off: ['my-day'] } } }, preferences: { pluginsIntroSeen: true } });
  await settled();
  assert.equal(b.store.current.preferences.pluginsIntroSeen, true);
  assert.deepEqual(b.store.current.plugins, before);
  await send(b, a, [unit(a, 'plugins.bars', { self: { off: ['my-day'] } }, 900, 99_000)]);
  assert.deepEqual(b.store.current.plugins, before, 'also when another PC sends it all the same');
});
