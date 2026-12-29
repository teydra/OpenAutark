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

test('the PC plus is one menu for everything new: a company, a user, the other device, an existing company, an export', () => {
  const add = readFileSync(path.join(UI, 'shell', 'AddMenu.tsx'), 'utf8');
  assert.deepEqual(add.match(/label: '[^']+'/g), ["label: 'New company'", "label: 'New user'", "label: 'Connect my other device'",
    "label: 'Connect to an existing company'", "label: 'Import a company'"]);
  assert.match(add, /label: 'New company'[^\n]*onSelect: \(\) => showForm\('new'\)/, 'the form asks whose company it is');
  assert.match(add, /label: 'New user'[^\n]*openUser\(\{ begin: 'new' \}\)/);
  assert.match(add, /users && myIdHere\(\) \? \[\{ label: 'Connect my other device'[^\n]*openUser\(\{ begin: 'connect' \}\)/, 'only where My ID is on');
  assert.match(add, /label: 'Connect to an existing company'[^\n]*onSelect: \(\) => showForm\('join'\)/, 'through the code form');
  assert.match(add, /label: 'Import a company'[^\n]*void importCompany\(\)/);
  assert.match(addRoute, /: listed \? \(\) => \{ close\(\); setAdding\(true\); \} : undefined;/, 'only a desktop company list has the plus');
  assert.match(source, /<AddMenu anchor=\{ref\.current\} open=\{adding\}/);
  assert.match(source, /<BarLine onAdd=\{my\.top \? undefined : add\}/);
  assert.doesNotMatch(source, /label: '(Import a company|New company)'|showLocalUsers/, 'nothing new is offered a second time');
});

test('the PC menu has the other users under this one, each with their companies or the way into their window', () => {
  assert.match(source, /userGroups\(entries, pcUsers\.value\)\.filter\(\(user\) => !user\.current\)/);
  assert.match(source, /items: companyItems\(user\.companies, user\.name, more\)/);
  assert.match(source, /label: userName\(user\), description: 'No company yet', .+ onSelect: \(\) => openUser\(\{ profileId: user\.id \}\)/);
});

test('company selection, My ID and Settings stay in their own places', () => {
  assert.match(source, /checked: company\.current/);
  assert.match(source, /if \(!company\.current\) openCompany\(\{ id: company\.id \}\)/, 'picking the current one does nothing');
  const devices = readFileSync(path.join(UI, 'settings', 'DevicesGroup.tsx'), 'utf8');
  assert.doesNotMatch(devices, /ConnectCompany|ProfileForm/, 'Devices joins no other company');
  assert.match(devices, /own && addOwnHint\(myIdHere\(\)\), self\?\.companyId && ADD_PERSON_HINT\][\s\S]*!invites && !where\) return null;[\s\S]*hint=\{<>\{where\}/, 'and says where the own code stands');
  assert.match(source, /<\/?UserBar[\s\S]*\{my\.small\}/, 'My ID under the person’s own name');
  assert.doesNotMatch(source, /PC as yours|Connect with an ID/, 'the words of before are gone');
  assert.match(source, /rpc\.call\('companies\.open', params\)\.catch\(\(error: unknown\) => toastError\(error, 'Could not open the company'\)\)/);
  assert.match(source, /const here = phone \? phoneItems\(once\(phoneCompanies\.value\), current\?\.person \|\| name, setPhoneActing, !!editor\) : companyItems\(once\(mine\?\.companies \?\? \[\]\), name, setActing\);/, 'the app lists paired companies with editing gated by the editor; the PC first those of this user');
  assert.match(source, /sections=\{\[[^\n]*\.\.\.\(here\.length \|\| elsewhere \? \[\{ items: here, below: elsewhere \}\] : \[\]\)[^\n]*\.\.\.\(isMobile\.value && platform !== 'desktop' \? \[\] : \[settingsSection\(\)\]\)\]\}/,
    'no empty company section; Settings stays last on PC, even in a narrow window');
  assert.match(source, /items: \[\{ label: 'Settings', hint: shortcutHint\('mod\+,'\), onSelect: \(\) => go\.settings\(\) \}\]/);
  assert.doesNotMatch(source, /QuotaRail|profile-quota/, 'the plans are not in this menu');
  assert.doesNotMatch(source, /Forget this phone'/, 'B-084: Forget moved to Settings › Devices');
  assert.doesNotMatch(source, /forgetThisPhone/);
});

test('a company that offers "Open" on its tile is not in the list above too, and a loading section without a line is not there', () => {
  const read = (file: string) => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8');
  assert.match(read('shell/ProfileMenu.tsx'), /=> offered \? besideTiles\(list\) : list;/);
  assert.match(read('onboarding/HomeMenu.tsx'), /companyItems\(offered \? besideTiles\(others\) : others, /);
  assert.match(read('shell/my-id/menu.tsx'), /const lines = state\?\.is === 'in' \? loadLines\(state\) : undefined;\s+if \(state\?\.is === 'in' && \(lines\?\.loads\.length \|\| lines\?\.waiting\.length\)\) \{/);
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

test('the native Add message reaches the Android picker or fallback and the iPhone pairing choices', () => {
  const android = 'apps/android/app/src/main/java/com/teydralab/autark/android';
  const phone = read('apps/desktop/src/ui/pwa/phone-companies.ts');
  assert.match(phone, /addCompany = \(\): boolean => sendNative\(\{ t: 'add' \}\)/);
  assert.match(read(android + '/NativePort.java'), /case "add": listener\.addCompany\(\)/);
  const activity = read(android + '/MainActivity.java');
  const add = activity.match(/public void addCompany\(\) \{[\s\S]*?\n    \}/)?.[0] ?? '';
  assert.match(add, /home != null && !HomePage\.silent\(\)[\s\S]*home\.enter\(true, null\)[\s\S]*openHome\(null\)/,
    'normal Android add opens the user-first home without a prefilled company code');
  assert.match(add, /else showPair\(null, true\)/, 'Android without that home can still pair');
  const androidPicker = read('apps/desktop/src/ui/onboarding/PhoneHome.tsx');
  assert.match(androidPicker, /id="phone-users"[\s\S]*look\.users\?\.map\([\s\S]*?choose\(\{ slot \}\)/);
  assert.match(androidPicker, /title="Create a new user"[^\n]*choose\(\{ begin: 'new' \}\)/);
  assert.match(androidPicker, /title="Connect with My ID"[^\n]*choose\(\{ begin: 'connect' \}\)/);
  assert.match(androidPicker, /title="New company"[^\n]*users\(true\)/);

  assert.match(read('apps/ios/Autark/App/AppModel.swift'), /case "add": cancelable = true;[^\n]*screen = \.start/);
  const ios = read('apps/ios/Autark/App/Views.swift');
  assert.match(ios, /case \.start: StartScreen\(model: model\)/);
  assert.match(ios, /Button\(action: model\.showScanner\)/);
  assert.match(ios, /GalleryButton\(model: model\)/);
  assert.match(ios, /Button\("Enter a code instead"\) \{ model\.showCode\(\) \}/);
});

test('the main profile menu has a fixed width and uses no standalone icons', () => {
  assert.match(source, /<Menu\s+anchor=\{ref\.current\}\s+open=\{open\}[\s\S]*?width=\{320\}\s+class="profile-menu"/);
  assert.doesNotMatch(source, /<Icon\b/);
});
