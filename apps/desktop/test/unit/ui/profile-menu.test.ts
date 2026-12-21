// B-072 the profile menu (owner 04.11.2026: "unten auf dem Profilbild ... kann dann die Account switchen", "einen neuen
// Account erstellen"): in the desktop window it lists the companies on this PC (the current one ticked) above Settings;
// B-078 (owner 06.11.2026): a "+" beside the company name offers New company / Connect to an existing company
// (identity-sync P5: no role to pick) / Import a company. CEO 18.12.2026: Connect opens the form for the other side's code
// at once (LocalProfile.tsx ProfileForm), never Settings › Devices, whose codes are for others. Picking a listed company calls companies.open (main opens that window
// and sends this one to the tray). The list is loaded when the bubble mounts and again on each opening, so the fixed-width menu opens at its
// full height; the PWA and phones never ask for it. B-084: inside the Android app (with its port) the
// menu is the phone sheet (the paired companies with their pictures, Add a company, Settings; one status line);
// "Forget this phone" left the menu for Settings › Devices.
// Owns: these assertions on the source (a .tsx file cannot run under node --test). Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const source = readFileSync(path.join(UI, 'shell', 'ProfileMenu.tsx'), 'utf8');

test('the companies come from companies.list, only in the desktop window', () => {
  const lists = readFileSync(path.join(UI, 'settings', 'settings-lists.ts'), 'utf8');
  assert.match(lists, /companyList = liveList<'companies\.list', CompanyEntry>\(\{ method: 'companies\.list', params: \(\) => \(\{ facts: true \}\)/, '20.11.2026: with the facts of each company (Leave or Delete in its ⋯); Einfach-Runde 2: one list with Settings');
  assert.match(source, /companyList\.use\(platform === 'desktop'\)/, 'held while the bubble shows; the PWA and phones never ask');
  assert.match(source, /onClick=\{\(\) => \{ if \(!open\) loadCompanies\(\); setOpen\(!open\); \}\}/, 'and again on each opening');
  assert.match(source, /const companies = companyList\.items;/, 'kept between openings: the menu opens at its full height');
});

test('one section: the companies (the current one ticked), then Settings; B-078: the "+" beside the company name adds one three ways', () => {
  assert.match(source, /checked: company\.current/);
  assert.match(source, /if \(!company\.current\) openCompany\(\{ id: company\.id \}\)/, 'picking the current one does nothing');
  assert.match(source, /\{ label: 'New company', [^\n]*onSelect: \(\) => form\('new'\) \}/);
  assert.match(source, /\{ label: 'Connect to an existing company', [^\n]*onSelect: \(\) => form\('join'\) \}/, 'the place to enter the other side\'s code, not the own codes');
  assert.match(source, /<ProfileForm mode=\{form\} entries=\{companies\.value\}/);
  assert.doesNotMatch(source, /start: 'join'/, 'the menu cannot bypass the code and the profile');
  const devices = readFileSync(path.join(UI, 'settings', 'DevicesGroup.tsx'), 'utf8');
  assert.doesNotMatch(devices, /ConnectCompany|ProfileForm/, 'Devices holds this company\'s codes only');
  assert.match(devices, /hint=\{<>\{OWN_CODES_HINT\} \{IDS_HELP\}/, 'and says they are for others');
  assert.doesNotMatch(source, /PC as yours|Connect with an ID/, 'the words of before are gone');
  assert.match(source, /\{ label: 'Import a company', [^\n]*importCompany\(\)/);
  assert.doesNotMatch(source, /start: 'mine'|start: 'employee'|as my other device|as employee/, 'no role to pick');
  assert.equal(source.match(/^ {2}\{ label: '/gm)?.length, 4, 'Settings + the three of the "+"');
  assert.match(source, /<IconButton icon="plus" label="Add a company"[^\n]*onClick=\{\(\) => \{ setOpen\(false\); setAdding\(true\); \}\}/, 'the "+" opens the add menu in the same place');
  assert.match(source, /<Menu anchor=\{ref\.current\} open=\{adding\}[^\n]*sections=\{\[\{ title: 'Add a company', items: addItems\(showForm\) \}\]\}/);
  assert.doesNotMatch(source.match(/<Menu anchor=\{ref\.current\} open=\{adding\}[^\n]*/)![0], /class=/, 'the app\'s standard menu look');
  assert.match(source, /rpc\.call\('companies\.open', params\)\.catch\(\(error: unknown\) => toastError\(error, 'Could not open the company'\)\)/);
  assert.match(source, /if \(!list\.length\) return \[\];/, 'no list (a test profile): no section');
  assert.match(source, / : \[\.\.\.companySections\(companies\.value, setActing\), \{ items: items\(\) \}\]\}/, 'Settings stays last');
  assert.match(source, /const items = \(\): MenuItem\[\] => \[[^\n]*\n  \{ label: 'Settings', hint: shortcutHint\('mod\+,'\), onSelect: \(\) => go\.settings\(\) \},\n\];/);
  assert.doesNotMatch(source, /Forget this phone'/, 'B-084: Forget moved to Settings › Devices');
  assert.doesNotMatch(source, /forgetThisPhone/);
});

test('B-084 the phone sheet inside the Android app and the native iPhone app: photo, name, one status line, the paired companies, Add a company, Settings', () => {
  assert.match(source, /const phone = inNativeApp\(\);/, 'the page is the app\'s own: no path for an app without the port');
  assert.match(source, /sections=\{phone \? phoneSections\(phoneCompanies\.value, setPhoneActing\) : \[\.\.\.companySections\(companies\.value, setActing\), \{ items: items\(\) \}\]\}/, 'the desktop path is unchanged');
  assert.match(source, /return \[\{ items: \[\.\.\.rows, ADD_COMPANY\] \}, \{ items: items\(\) \}\];/, 'companies, Add a company, then Settings');
  assert.match(source, /lead: <span class="profile-pair"><Badge name=\{label\} photo=\{company\.logo\} square \/><Badge name=\{company\.person .*?photo=\{company\.avatar\}/, 'square logo and round personal photo');
  assert.match(source, /checked: company\.current,\n\s*onSelect: \(\) => \{ if \(!company\.current\) switchCompany\(company\.id\); \}/, 'the current one ticked; a pick lets the app switch');
  assert.match(source, /const ADD_COMPANY: MenuItem = \{ label: 'Add a company', icon: 'plus', description: 'Scan or type another company\\'s code', onSelect: \(\) => \{ addCompany\(\); \} \};/);
  assert.match(source, /<span class="profile-status">\{statusLine\(companyMenuName\(current\?\.name \?\? profile\?\.company\), phoneStatus\.value\)\}<\/span>/, 'the status line is words only: there is no PC picker (owner 27.11.2026)');
  assert.doesNotMatch(source, /showPcs/);
  // 21.12.2026 (one profile, task 2.1.86): the head's photo is the phone's kept card picture of this company's person at
  // once, else the person's own face – never a stand-in while the page loads the picture itself.
  assert.match(source, /const face = \(size: number\) => phone && current\?\.avatar \? <Badge name=\{current\.person \|\| name\} photo=\{current\.avatar\} size=\{size\} \/> : <OwnFace size=\{size\} \/>;/, 'the phone\'s card picture, else OwnFace');
  assert.match(source, /<button type="button" class="profile-own" onClick=\{openOwnProfile\}>\n\s*\{face\(40\)\}/, 'the phone sheet\'s head');
  assert.match(source, /aria-label="Profile menu"[^\n]*>\n\s*\{face\(props\.size \?\? 36\)\}/, 'and the profile button');
  assert.doesNotMatch(source, /<HumanAvatar /, 'no stand-in initials of its own');
});

test('nothing shifts: the same fixed-width popover; icons only where a company is added', () => {
  assert.match(source, /width=\{256\}/);
  assert.deepEqual(source.match(/icon: '[a-z-]+'/g), ["icon: 'plus'", "icon: 'plugs'", "icon: 'download-simple'", "icon: 'plus'"], 'the three of the "+", and the phone\'s Add a company');
  assert.doesNotMatch(source, /<Icon\b/);
  const css = readFileSync(path.join(UI, 'styles', 'settings.css'), 'utf8');
  assert.match(css, /\.profile-status \{[^}]*height: 32px;[^}]*white-space: nowrap;/, 'the status line keeps one fixed height');
  assert.match(css, /\.menu-item > \.company-pic \{ flex: none; width: 24px; height: 24px;/);
});
