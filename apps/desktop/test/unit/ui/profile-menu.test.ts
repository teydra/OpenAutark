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

test('legacy PC add menu retains New, Connect by code, and Import', () => {
  const items = source.match(/const addItems = [^\n]+\[\r?\n([\s\S]*?)\r?\n\];/)?.[1] ?? '';
  assert.deepEqual(items.match(/label: '[^']+'|\bimportItem\b/g),
    ["label: 'New company'", "label: 'Connect to an existing company'", 'importItem']);
  assert.match(items, /label: 'New company', icon: 'plus'[^\n]*onSelect: \(\) => form\('new'\)/);
  assert.match(items, /label: 'Connect to an existing company', icon: 'plugs'[^\n]*onSelect: \(\) => form\('join'\)/);
  assert.match(source, /const importItem: MenuItem = \{ label: 'Import a company', icon: 'download-simple'[^\n]*onSelect: \(\) => \{ void importCompany\(\); \}/);
  assert.match(source, /<ProfileForm mode=\{form\} entries=\{companies\.value\}/, 'Connect opens the code form');
  assert.doesNotMatch(source, /start: 'join'/, 'the menu cannot bypass the code and the profile');
  assert.doesNotMatch(source, /start: 'mine'|start: 'employee'|as my other device|as employee/, 'no role to pick');
  assert.match(addRoute, /: onUsers \?\? \(listed \? \(\) => \{ close\(\); setAdding\(true\); \} : undefined\)/,
    'without the user picker, only a desktop company list offers the legacy add menu');
  const menu = source.match(/<Menu [^\n]*open=\{adding\}[^\n]*/)?.[0] ?? '';
  assert.match(menu, /items: addItems\(showForm\)/);
  assert.doesNotMatch(menu, /class=/, 'the standard menu look');
});

test('with Local Users, the PC plus opens the picker and Import stays reachable in the profile menu', () => {
  assert.match(source, /const showUsers = platform === 'desktop' && !phone \? bridge\?\.showLocalUsers : undefined/);
  assert.match(source, /const onUsers = showUsers && \(\(\) => \{\s*close\(\);\s*void showUsers\(\)/);
  assert.match(source, /<BarLine onAdd=\{my\.top \? undefined : add\}/);
  assert.match(source, /sections=\{\[[^\n]*\.\.\.\(onUsers \? \[\{ items: \[importItem\] \}\] : \[\]\)/);

  const picker = read('apps/desktop/src/preload/local-users-page.ts');
  const list = picker.match(/function list\([\s\S]*?(?=\n  function home\()/)?.[0] ?? '';
  const home = picker.match(/function home\([\s\S]*?(?=\n  function failure\()/)?.[0] ?? '';
  assert.match(list, /if \(result\.users\.length\) main\.append\(choices\(result, send\)\)/);
  assert.match(list, /button\('Add another user', [^\n]*edit\('create'\)/);
  assert.match(list, /button\('Link with My ID', [^\n]*send\(\{ op: 'link', setup \}\)/);
  assert.match(list, /button\('New company', [^\n]*\(\) => \{\s*setup = true/);
  assert.match(home, /button\('New company', [^\n]*edit\('newCompany', result\)/);
  assert.match(home, /button\('Join an existing company', [^\n]*edit\('join', result\)/);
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
  assert.match(source, /const here = phone \? phoneItems\(phoneCompanies\.value, setPhoneActing, !!editor\) : companyItems\(companies\.value, setActing\);/, 'the app lists paired companies with editing gated by the editor; the PC lists local companies');
  assert.match(source, /sections=\{\[[^\n]*\.\.\.\(here\.length \|\| elsewhere \? \[\{ items: here, below: elsewhere \}\] : \[\]\)[^\n]*\.\.\.\(isMobile\.value && platform !== 'desktop' \? \[\] : \[settingsSection\(\)\]\)\]\}/,
    'no empty company section; Settings stays last on PC, even in a narrow window');
  assert.match(source, /items: \[\{ label: 'Settings', hint: shortcutHint\('mod\+,'\), onSelect: \(\) => go\.settings\(\) \}\]/);
  assert.doesNotMatch(source, /QuotaRail|profile-quota/, 'the plans are not in this menu');
  assert.doesNotMatch(source, /Forget this phone'/, 'B-084: Forget moved to Settings › Devices');
  assert.doesNotMatch(source, /forgetThisPhone/);
});

test('native phone sheets show the paired companies and hand Add to the app', () => {
  assert.match(source, /const phone = inNativeApp\(\);/, 'the page is the app\'s own: no path for an app without the port');
  assert.match(source, /lead: <span class="profile-pair"><Badge name=\{label\} photo=\{company\.logo\} square \/><Badge name=\{company\.person .*?photo=\{company\.avatar\}/, 'square logo and round personal photo');
  assert.match(source, /checked: company\.current,\n\s*onSelect: \(\) => \{ if \(!company\.current\) switchCompany\(company\.id\); \}/, 'the current one ticked; a pick lets the app switch');
  assert.match(addRoute, /const add = phone \? \(\) => \{ close\(\); addCompany\(\); \} :/,
    'the app always has Add, including when its paired list is empty');
  assert.doesNotMatch(source, /showPcs/, 'there is no PC picker (owner 27.11.2026)');
  // 21.12.2026 (one profile, task 2.1.86): the head's photo is the phone's kept card picture of this company's person at
  // once, else the person's own face – never a stand-in while the page loads the picture itself.
  assert.match(source, /const face = \(size: number\) => phone && current\?\.avatar \? <Badge name=\{current\.person \|\| name\} photo=\{current\.avatar\} size=\{size\} \/> : <OwnFace size=\{size\} \/>;/, 'the phone\'s card picture, else OwnFace');
  assert.match(source, /<UserBar face=\{face\(40\)\}/, 'the user bar, the same picture in both views');
  assert.match(source, /aria-label="Profile menu"[^\n]*>\n\s*\{face\(props\.size \?\? 36\)\}/, 'and the profile button');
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
