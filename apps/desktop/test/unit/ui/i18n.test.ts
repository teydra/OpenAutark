import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';
import { dayMonth, time } from '../../../src/ui/lib/format.ts';
import { t, textIn, translate, uiLanguage } from '../../../src/ui/lib/i18n.ts';
import { settings } from '../../../src/ui/lib/settings-state.ts';
import { UI_WORDS } from '../../../src/ui/lib/ui-words.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { searchSections } from '../../../src/ui/settings/sections.ts';

test('every renderer key has both languages and the same named placeholders', () => {
  const tokens = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const [key, { en, de }] of Object.entries(UI_WORDS)) {
    assert.ok(en.trim(), key + ' English');
    assert.ok(de.trim(), key + ' German');
    assert.deepEqual(tokens(en), tokens(de), key);
  }
});

test('missing German and unsupported languages fall back to English; insert user content once', () => {
  assert.equal(translate({ en: 'Hello {name}' }, 'de', { name: '{name}' }), 'Hello {name}');
  assert.equal(uiLanguage('de-AT'), 'de');
  assert.equal(uiLanguage('fr-FR'), 'en');
  assert.equal(uiLanguage('es'), 'en');
  assert.equal(textIn('de', 'chat.writeTo', { name: 'Émilie' }), 'Nachricht an Émilie');
});

test('the saved profile drives live labels and formatters without changing the team language', () => {
  const before = settings.peek();
  const base = defaultSettings();
  const seen: string[] = [];
  settings.value = { ...base, ai: { ...base.ai, language: 'english' } };
  const dispose = effect(() => { seen.push(t('general.language')); });
  try {
    settings.value = { ...settings.peek()!, profile: { ...base.profile, language: 'de-AT' } };
    assert.deepEqual(seen, ['Language', 'Sprache']);
    const at = new Date(2026, 11, 8, 21, 5).getTime();
    assert.equal(dayMonth(at), '8. Dezember');
    assert.equal(time(at), '21:05');
    assert.equal(settings.peek()?.ai?.language, 'english');
    assert.equal(searchSections('Sprache')[0]?.id, 'general');
    assert.equal(searchSections('Einstellungen', searchSections('Sprache')).length, 0);
    settings.value = { ...settings.peek()!, profile: { ...base.profile, language: 'fr' } };
    assert.equal(seen.at(-1), 'Language');
  } finally { dispose(); settings.value = before; }
});
