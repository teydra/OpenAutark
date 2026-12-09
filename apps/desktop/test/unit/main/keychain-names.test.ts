// The Mac migration helper (apps/mac-steuerung) must name the Keychain items the way Electron's safeStorage does:
// service "<app> Safe Storage", account "<app> Key" (Electron 45 patch feat_ensure_mas_builds_of_the_same_application_can_use_safestorage,
// electron_browser_main_parts.cc). A first helper looked for the account "<app>" alone and found nothing on a real old install (09.12.2026).
// The Swift tests run only on a Mac runner, so this reads the Swift sources: it fails on the old spelling and on a second copy of a name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OLD_FOLDER } from '../../../src/shared/model/old-profile.ts';

const swift = path.resolve(import.meta.dirname, '../../../../mac-steuerung/Sources');
const names = readFileSync(path.join(swift, 'MacHelperCore/KeychainNames.swift'), 'utf8');
const copy = readFileSync(path.join(swift, 'autark-mac-helper/KeyringCopy.swift'), 'utf8').replace(/\/\/.*$/gm, ''); // code only, comments may name things

test('the names come from one function: service "<app> Safe Storage", current account "<app> Key", older account "<app>"', () => {
  assert.match(names, /service = app \+ " Safe Storage"/);
  assert.match(names, /account = app \+ " Key"/);
  assert.match(names, /olderAccount = app\b/);
});

test('the old product name in the helper is the one the marker carries', () => {
  assert.equal(/static let legacyApp = "([^"]+)"/.exec(names)?.[1], OLD_FOLDER);
  assert.equal(/static let currentApp = "([^"]+)"/.exec(names)?.[1], 'Autark');
});

test('the helper spells no item name itself, looks up the old install by both accounts and writes only the current one', () => {
  assert.doesNotMatch(copy, /Safe Storage|Proactive|"Autark"|" Key"/, 'no second spelling next to KeychainNames');
  assert.match(copy, /for account in source\.accounts/, 'old install: "<old> Key" first, then the older "<old>"');
  assert.match(copy, /for account in target\.accounts/, 'an item under either Autark account blocks the copy');
  assert.match(copy, /query\(target, account: target\.account\)/, 'the copy is written under "Autark Key", what Electron reads');
  assert.doesNotMatch(copy, /account: target\.olderAccount/, 'never write the older account');
});
