// B-072 the profile menu (owner 04.11.2026: "unten auf dem Profilbild ... kann dann die Account switchen", "einen neuen
// Account erstellen"): in the desktop window it lists the companies on this PC (the current one ticked) above Settings;
// On a PC with Local Users, "+" chooses the user before New or Join; Import stays in the profile menu.
// Without that picker, "+" still offers the legacy New / Connect / Import menu and Connect opens the code form.
// Android's "+" enters the phone's user picker, or native pairing if the home is unavailable. The iPhone opens
// native pairing. Both phone apps list their paired companies; browsers have no native add route.
// The profile menu keeps the Settings row on PC; Forget this phone is in Settings > Devices.
// Owns: these assertions on the source (a .tsx file cannot run under node --test). Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const source = readFileSync(path.join(UI, 'shell', 'ProfileMenu.tsx'), 'utf8');
const ROOT = path.resolve(UI, '../../../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const addRoute = source.match(/^\s*const add = [^\r\n]+/m)?.[0] ?? '';

test('the companies come from companies.list, only in the desktop window', () => {
  const lists = readFileSync(path.join(UI, 'settings', 'settings-lists.ts'), 'utf8');
  assert.match(lists, /companyList = liveList<'companies\.list', CompanyEntry>\(\{ method: 'companies\.list', params: \(\) => \(\{ facts: true \}\)/, '20.11.2026: with the facts of each company (Leave or Delete in its ⋯); Einfach-Runde 2: one list with Settings');
  assert.match(source, /companyList\.use\(platform === 'desktop'\)/, 'held while the bubble shows; the PWA and phones never ask');
  assert.match(source, /onClick=\{\(\) => \{ if \(open\) \{ close\(\); return; \} loadCompanies\(\); my\.begin\(\); setOpen\(true\); \}\}/, 'and again on each opening');
  assert.match(source, /const companies = companyList\.items;/, 'kept between openings: the menu opens at its full height');
});

test('native phone sheets show the paired companies and hand Add to the app', () => {
  assert.match(source, /const phone = inNativeApp\(\);/, 'the page is the app\'s own: no path for an app without the port');
  assert.match(source, /lead: <span class="profile-pair"><Badge name=\{label\} photo=\{company\.logo\} square \/>\{person && <Badge name=\{person\} photo=\{company\.avatar\} \/>\}/, 'the square logo; a person only where it is not the one above');
  assert.match(source, /checked: company\.current,\n\s*onSelect: \(\) => \{ if \(!company\.current\) switchCompany\(company\.id\); \}/, 'the current one ticked; a pick lets the app switch');
  assert.match(addRoute, /const add = phone \? \(\) => \{ close\(\); addCompany\(\); \} :/,
    'the app always has Add, including when its paired list is empty');
  assert.doesNotMatch(source, /showPcs/, 'there is no PC picker (owner 27.11.2026)');
  // 21.12.2026 (one profile, task 2.1.86): the head's photo is the phone's kept card picture of this company's person at
  // once, else the person's own face – never a stand-in while the page loads the picture itself.
  assert.match(source, /const face = \(size: number\) => phone && current\?\.avatar \? <Badge name=\{current\.person \|\| name\} photo=\{current\.avatar\} size=\{size\} \/> : <OwnFace size=\{size\} \/>;/, 'the phone\'s card picture, else OwnFace');
  assert.match(source, /<UserBar face=\{face\(40\)\}/, 'the user bar, the same picture in both views');
  assert.match(source, /aria-label=\{`Profile menu[^\n]*>\n\s*\{face\(props\.size \?\? 36\)\}/, 'and the profile button');
  assert.doesNotMatch(source, /<HumanAvatar /, 'no stand-in initials of its own');
});
