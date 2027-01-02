// There is no language setting: the PC's display language (AUTARK_SYSTEM_LANGUAGE, set by main/runtime-link.ts) reaches the runtime
// only as a speech hint, and the time zone comes from the PC.
// Owns: these assertions. Never: a real Electron or OS setting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemEnvironment } from '../../../src/runtime/settings/defaults.ts';
import { runtimeEnv } from '../../../src/main/runtime-link.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

test('the display language from the desktop app wins over Intl; without it Intl; the time zone stays Intl\'s', () => {
  const intl = Intl.DateTimeFormat().resolvedOptions();
  assert.deepEqual(systemEnvironment({ AUTARK_SYSTEM_LANGUAGE: 'en-US' }), { locale: 'en-US', timezone: intl.timeZone || 'UTC' });
  assert.equal(systemEnvironment({ AUTARK_SYSTEM_LANGUAGE: '  fr-FR ' }).locale, 'fr-FR');
  assert.equal(systemEnvironment({}).locale, intl.locale || 'en', 'a runtime started without the app');
  assert.equal(systemEnvironment({ AUTARK_SYSTEM_LANGUAGE: '' }).locale, intl.locale || 'en', 'an empty value is no value');
});

test('a fresh profile on a German Windows has no language and takes none; the time zone comes from the PC', (t) => {
  const temp = tempDir('wf-settings-language-de-');
  const time = clock();
  const root = new RootWatcher({ root: temp.dir, clock: time, watch: false, debounceMs: 1, maxWaitMs: 5 });
  root.start();
  const before = process.env.AUTARK_SYSTEM_LANGUAGE;
  process.env.AUTARK_SYSTEM_LANGUAGE = 'de-DE'; // what the desktop app hands in on a German Windows
  const fresh = new SettingsStore({ db: memoryDb(), bus: recordingBus().bus, clock: time, env: { locale: 'de-DE', timezone: 'Europe/Vienna' }, dataDir: temp.dir, root });
  t.after(() => {
    fresh.close(); root.stop(); temp.cleanup();
    if (before === undefined) delete process.env.AUTARK_SYSTEM_LANGUAGE; else process.env.AUTARK_SYSTEM_LANGUAGE = before;
  });
  assert.equal(Object.hasOwn(fresh.get().profile, 'language'), false, 'a German display language sets nothing');
  assert.equal(fresh.get().profile.timezone, 'Europe/Vienna', 'the time zone still comes from the PC');
  assert.throws(() => fresh.update({ profile: { language: 'de' } as never }), /language/, 'no key to set');
});
