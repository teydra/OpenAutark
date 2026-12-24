// The list of settings pages an agent opens in one step: the agent trusts it, so it holds no page twice and none without a name.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_PAGES } from '../../../src/runtime/phone/settings-pages.ts';

test('every page stands there once, under an action and a name', () => {
  assert.ok(SETTINGS_PAGES.length > 100, `only ${SETTINGS_PAGES.length} pages`);
  const actions = SETTINGS_PAGES.map((page) => page.action);
  assert.deepEqual(actions.filter((action, at) => actions.indexOf(action) !== at), []);
  for (const page of SETTINGS_PAGES) {
    assert.match(page.action, /^[a-z]\w*(\.\w+)+$/, page.action);
    assert.ok(page.title && page.title === page.title.trim(), `${page.action} has no clean title`);
  }
});

test('two pages of one phone never share a title, so a name leads to one page', () => {
  const names = SETTINGS_PAGES.map((page) => `${page.maker ?? ''} ${page.title.toLowerCase()}`);
  assert.deepEqual(names.filter((name, at) => names.indexOf(name) !== at), []);
});

/** The two that pair a device: Bluetooth goes on as they open, so they say `acts`. */
const PAIRING = new Set(['android.settings.BLUETOOTH_PAIRING_SETTINGS', 'android.settings.HEARING_DEVICES_PAIRING_SETTINGS']);

test('each page has the agreed fields and nothing else', () => {
  const known = new Set(['action', 'title', 'words', 'needs', 'takes', 'minSdk', 'maker', 'acts', 'shell']);
  for (const page of SETTINGS_PAGES) {
    assert.deepEqual(Object.keys(page).filter((key) => !known.has(key)), [], page.action);
    if (page.words) assert.ok(page.words.length && page.words.every((word) => word && word === word.trim()) && new Set(page.words).size === page.words.length, `${page.action}: words`);
    if ('needs' in page) assert.equal(page.needs, 'package', page.action);
    if ('takes' in page) assert.ok(page.takes === 'package' && !page.needs, `${page.action}: takes`);
    if ('acts' in page) assert.equal(page.acts, true, page.action);
    if ('shell' in page) assert.ok(page.shell === true && (page.acts === true) === PAIRING.has(page.action), `${page.action}: a page opened with the shell's rights only shows something`);
    if ('minSdk' in page) assert.ok(Number.isInteger(page.minSdk) && page.minSdk! > 26 && page.minSdk! < 100, `${page.action}: minSdk`);
    if ('maker' in page) assert.match(page.maker ?? '', /^[a-z]+$/, page.action);
  }
});

test('the pages asked for most are in it, and those about one app say that they need it', () => {
  const by = new Map(SETTINGS_PAGES.map((page) => [page.action, page]));
  for (const name of ['WIFI_SETTINGS', 'BLUETOOTH_SETTINGS', 'DISPLAY_SETTINGS', 'SOUND_SETTINGS', 'ACCESSIBILITY_SETTINGS', 'APPLICATION_DEVELOPMENT_SETTINGS'])
    assert.ok(by.has(`android.settings.${name}`), name);
  assert.equal(by.get('android.settings.APPLICATION_DETAILS_SETTINGS')?.needs, 'package');
  assert.equal(by.get('android.settings.WIFI_SETTINGS')?.needs, undefined);
});
