// B-072 the profile menu (owner 04.11.2026: "unten auf dem Profilbild ... kann dann die Account switchen", "einen neuen
// Account erstellen"): in the desktop window it lists the companies on this PC (the current one ticked) above Settings;
// B-078 (owner 06.11.2026): a "+" offers New company / Connect to an existing company
// (identity-sync P5: no role to pick) / Import a company. CEO 18.12.2026: Connect opens the form for the other side's code
// at once (LocalProfile.tsx ProfileForm), never Settings › Devices. Picking a listed company calls companies.open (main opens that window
// and sends this one to the tray). The list is loaded when the bubble mounts and again on each opening, so the fixed-width menu opens at its
// full height; the PWA and phones never ask for it. B-084: inside the Android app (with its port) the
// companies are the paired ones and the "+" is the app's scanner; "Forget this phone" left the menu for Settings › Devices.
// Stanislaus 23.12.2026: one menu for both – user bar, "+" in the curve of its line, companies, Settings; the gear shows the
// account view in the same place. What that does is tested in the real menu: profile-sheet.test.ts, test/ui/profile-menu.test.mjs.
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
  assert.match(source, /onClick=\{\(\) => \{ if \(open\) \{ close\(\); return; \} loadCompanies\(\); my\.begin\(\); setOpen\(true\); \}\}/, 'and again on each opening');
  assert.match(source, /const companies = companyList\.items;/, 'kept between openings: the menu opens at its full height');
});

test('one section: the companies (the current one ticked), then on the PC Settings; B-078: the "+" adds one three ways', () => {
  assert.match(source, /checked: company\.current/);
  assert.match(source, /if \(!company\.current\) openCompany\(\{ id: company\.id \}\)/, 'picking the current one does nothing');
  assert.match(source, /\{ label: 'New company', [^\n]*onSelect: \(\) => form\('new'\) \}/);
  assert.match(source, /\{ label: 'Connect to an existing company', [^\n]*onSelect: \(\) => form\('join'\) \}/, 'the place to enter the other side\'s code');
  assert.match(source, /<ProfileForm mode=\{form\} entries=\{companies\.value\}/);
  assert.doesNotMatch(source, /start: 'join'/, 'the menu cannot bypass the code and the profile');
  const devices = readFileSync(path.join(UI, 'settings', 'DevicesGroup.tsx'), 'utf8');
  assert.doesNotMatch(devices, /ConnectCompany|ProfileForm/, 'Devices joins no other company');
  assert.match(devices, /own && ADD_OWN_HINT, self\?\.companyId && ADD_PERSON_HINT\][\s\S]*!invites && !where\) return null;[\s\S]*hint=\{<>\{where\}/, 'and says where the own code stands');
  assert.match(source, /<\/?UserBar[\s\S]*\{my\.small\}/, 'My ID under the person\'s own name');
  assert.doesNotMatch(source, /PC as yours|Connect with an ID/, 'the words of before are gone');
  assert.match(source, /\{ label: 'Import a company', [^\n]*importCompany\(\)/);
  assert.doesNotMatch(source, /start: 'mine'|start: 'employee'|as my other device|as employee/, 'no role to pick');
  assert.equal(source.match(/^ {2}\{ label: '/gm)?.length, 3, 'the three of the "+"');
  assert.match(source, /listed \? \(\) => \{ close\(\); setAdding\(true\); \} : undefined/, 'the "+" opens the add menu in the menu\'s place');
  assert.match(source, /<Menu anchor=\{ref\.current\} open=\{adding\}[^\n]*sections=\{\[\{ title: 'Add a company', items: addItems\(showForm\) \}\]\}/);
  assert.doesNotMatch(source.match(/<Menu anchor=\{ref\.current\} open=\{adding\}[^\n]*/)![0], /class=/, 'the app\'s standard menu look');
  assert.match(source, /rpc\.call\('companies\.open', params\)\.catch\(\(error: unknown\) => toastError\(error, 'Could not open the company'\)\)/);
  assert.match(source, /const here = phone \? phoneItems\(phoneCompanies\.value, setPhoneActing, !!editor\) : companyItems\(companies\.value, setActing\);/, 'the app lists paired companies with editing gated by the editor; the PC lists local companies');
  assert.match(source, /sections=\{\[\.\.\.\(my\.request \? \[\{ above: my\.request, items: \[\] \}\] : \[\]\), \.\.\.\(here\.length \|\| elsewhere \? \[\{ items: here, below: elsewhere \}\] : \[\]\), \.\.\.my\.sections, \.\.\.\(isMobile\.value && platform !== 'desktop' \? \[\] : \[settingsSection\(\)\]\)\]\}/, 'no list (a test profile) and nothing on another device: no section; on the PC Settings stays last (the phone has its gear in the top row; a narrow PC window keeps the row); what My ID adds is there only while it is on (test/ui/my-id-menu.test.mjs)');
  assert.match(source, /items: \[\{ label: 'Settings', hint: shortcutHint\('mod\+,'\), onSelect: \(\) => go\.settings\(\) \}\]/);
  assert.doesNotMatch(source, /QuotaRail|profile-quota/, 'the plans are not in this menu');
  assert.doesNotMatch(source, /Forget this phone'/, 'B-084: Forget moved to Settings › Devices');
  assert.doesNotMatch(source, /forgetThisPhone/);
});

test('B-084 the phone sheet inside the Android app and the native iPhone app: the paired companies, the "+" opens the app\'s scanner', () => {
  assert.match(source, /const phone = inNativeApp\(\);/, 'the page is the app\'s own: no path for an app without the port');
  assert.match(source, /lead: <span class="profile-pair"><Badge name=\{label\} photo=\{company\.logo\} square \/><Badge name=\{company\.person .*?photo=\{company\.avatar\}/, 'square logo and round personal photo');
  assert.match(source, /checked: company\.current,\n\s*onSelect: \(\) => \{ if \(!company\.current\) switchCompany\(company\.id\); \}/, 'the current one ticked; a pick lets the app switch');
  assert.match(source, /const add = phone \? \(\) => \{ close\(\); addCompany\(\); \} : listed \?/, 'the app always has its scanner, also with an empty list');
  assert.doesNotMatch(source, /showPcs/, 'there is no PC picker (owner 27.11.2026)');
  // 21.12.2026 (one profile, task 2.1.86): the head's photo is the phone's kept card picture of this company's person at
  // once, else the person's own face – never a stand-in while the page loads the picture itself.
  assert.match(source, /const face = \(size: number\) => phone && current\?\.avatar \? <Badge name=\{current\.person \|\| name\} photo=\{current\.avatar\} size=\{size\} \/> : <OwnFace size=\{size\} \/>;/, 'the phone\'s card picture, else OwnFace');
  assert.match(source, /<UserBar face=\{face\(40\)\}/, 'the user bar, the same picture in both views');
  assert.match(source, /aria-label="Profile menu"[^\n]*>\n\s*\{face\(props\.size \?\? 36\)\}/, 'and the profile button');
  assert.doesNotMatch(source, /<HumanAvatar /, 'no stand-in initials of its own');
});

test('nothing shifts: the same fixed-width popover; icons only where a company is added', () => {
  assert.match(source, /width=\{256\}/);
  assert.deepEqual(source.match(/icon: '[a-z-]+'/g), ["icon: 'plus'", "icon: 'plugs'", "icon: 'download-simple'"], 'the three of the "+"');
  assert.doesNotMatch(source, /<Icon\b/);
});
