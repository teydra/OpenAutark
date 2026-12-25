// The settings of plugins: `plugins` (whether a dashboard shows, which one, what is paused) with its defaults and what it
// refuses, that it stays on this PC and in this company, and that having read the explanation of the plus goes with the person.
// Owns: these assertions. Never: which dashboard that means (test/unit/plugins/shown-dashboard.test.ts) or the folders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { PAUSED_MAX, PLUGIN_NAME_MAX } from '../../../src/runtime/settings/schema.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { scopeOf, sharedHere } from '../../../src/shared/model/settings-scope.ts';
import { edit, send, settled, unit, withStore } from '../devices/sync-kinds-rig.ts';
import { link, Net } from '../devices/sync-net.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Vienna' };
const DEFAULTS = { showDashboard: true, dashboard: '', paused: [] };
const store = () => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env });

test('a settings file from before plugins has the defaults: a dashboard shows, none is chosen, nothing is paused', (t) => {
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

test('one key changes alone, a list is replaced, and a folder that is not there may be named', () => {
  const s = store();
  s.update({ plugins: { dashboard: 'my-day' } } as never);
  s.update({ plugins: { paused: ['weather', 'Küche & Garten'] } } as never);
  assert.deepEqual(s.get().plugins, { showDashboard: true, dashboard: 'my-day', paused: ['weather', 'Küche & Garten'] });
  s.update({ plugins: { showDashboard: false, paused: [] } } as never);
  assert.deepEqual(s.get().plugins, { showDashboard: false, dashboard: 'my-day', paused: [] }, 'the choice stays while none shows');
});

test('what is no choice is refused with the key\'s name, and nothing of it is kept', () => {
  const s = store();
  const long = 'x'.repeat(PLUGIN_NAME_MAX + 1);
  const many = Array.from({ length: PAUSED_MAX + 1 }, (_, i) => `p${i}`);
  for (const [key, values] of Object.entries({
    paused: ['weather', { weather: true }, [1], [''], [long], ['a\nb'], many],
    dashboard: [7, ['my-day'], long, 'a\u0000b'],
    showDashboard: ['yes', 1],
  })) for (const value of values) {
    assert.throws(() => s.update({ plugins: { [key]: value } } as never), new RegExp(`plugins\\.${key}`), `${key}: ${JSON.stringify(value).slice(0, 40)}`);
    assert.deepEqual(s.get().plugins, DEFAULTS);
  }
  assert.throws(() => s.update({ plugins: { hidden: true } } as never), /hidden/, 'an unknown key');
  assert.throws(() => s.update({ preferences: { pluginsIntroSeen: 'yes' } } as never), /pluginsIntroSeen/);
  s.update({ plugins: { dashboard: long.slice(1), paused: many.slice(1) } } as never);
  assert.equal(s.get().plugins?.paused.length, PAUSED_MAX, 'the limits themselves are allowed');
});

test('the choice stays on this PC and in this company; that the plus was explained goes to the person\'s other PCs', async () => {
  for (const key of ['showDashboard', 'dashboard', 'paused']) {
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
  edit(a, { plugins: { showDashboard: false, dashboard: 'my-day', paused: ['weather'] }, preferences: { pluginsIntroSeen: true } });
  await settled();
  assert.equal(b.store.current.preferences.pluginsIntroSeen, true);
  assert.deepEqual(b.store.current.plugins, before);
  await send(b, a, [unit(a, 'plugins.dashboard', 'my-day', 900, 99_000)]);
  assert.deepEqual(b.store.current.plugins, before, 'also when another PC sends it all the same');
});
