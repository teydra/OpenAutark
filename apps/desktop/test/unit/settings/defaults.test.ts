// F07, CEO 20.12.2026 ("Die App soll keine Sprache vorgeben"): there is no language setting – a profile has no
// language on any PC, agents answer in the language the person writes in. The PC's display language
// (AUTARK_SYSTEM_LANGUAGE, which the desktop app sets from Electron's preferred system languages, main/runtime-link.ts
// runtimeEnv) still reaches the runtime as a speech hint; the Windows installer speaks English only (no NSIS language
// picked from the OS).
// Owns: these assertions. Never: a real Electron or OS setting.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultSettings, systemEnvironment } from '../../../src/runtime/settings/defaults.ts';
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

test('no language in the profile, whatever the system language', () => {
  for (const locale of ['Deutsch', 'es-MX', 'de-AT']) assert.equal(Object.hasOwn(defaultSettings({ locale }).profile, 'language'), false, locale);
});

test('the desktop app hands the display language to the runtime; none when Electron has none', () => {
  assert.equal(runtimeEnv({ PATH: '/bin' }, undefined, 'de-DE').AUTARK_SYSTEM_LANGUAGE, 'de-DE');
  assert.equal('AUTARK_SYSTEM_LANGUAGE' in runtimeEnv({ PATH: '/bin' }, undefined, undefined), false);
  assert.equal('AUTARK_SYSTEM_LANGUAGE' in runtimeEnv({ PATH: '/bin' }, undefined, ' '), false);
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

test('the Windows installer is English only: no NSIS language follows the OS', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { build: { nsis: Record<string, unknown> } };
  assert.equal(pkg.build.nsis.multiLanguageInstaller, false, 'electron-builder otherwise bundles every language and NSIS picks the OS one');
  assert.deepEqual(pkg.build.nsis.installerLanguages, ['en_US']);
  assert.equal(pkg.build.nsis.displayLanguageSelector ?? false, false);
});
