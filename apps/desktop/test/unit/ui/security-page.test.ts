// Settings › Security (owner 16.11.2026: "ein Sicherheits Tab"; 19.11.2026: Trust AI and Secure mode): the page sits after
// Secrets on #/settings/security (the older "permissions" name opens it too), its search words find it, and it is a view
// on settings.json `security` and the topic files – the mode through setSecurityMode (the Manager hears first,
// security-mode.test.ts) behind the double confirm, the switches written as the whole section (without `pcUse`, the PC's
// value, unless that is the choice), every topic text through
// security.saveTopic; no UI reads profile.pcAccess or profile.forEveryAgent any more.
// Owns: these assertions only. Never: a DOM or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECTIONS, searchSections } from '../../../src/ui/settings/sections.ts';
import { parseRoute, SETTINGS_PAGES, settingsPage } from '../../../src/ui/lib/router.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (relative: string): string => readFileSync(path.join(SRC, relative), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

test('the page is a view on settings.json and the topic files: the mode behind the double confirm, the switches as a whole section', () => {
  const page = read('settings/SecurityPage.tsx');
  assert.match(page, /securityOf\(props\.settings\)/, 'absent = Trust AI mode\'s defaults');
  assert.match(page, /rpc\.call\('security\.topics', \{ mode \}\)/);
  const fields = read('settings/security-fields.tsx');
  assert.match(fields, /setSecurityMode\(to\)/);
  assert.match(fields, /useDoubleConfirm\(true\)/, 'the mode is always behind Edit and "Yes, change it"');
  assert.match(fields, /rpc\.call\('security\.saveTopic', \{ mode, topic, text: value, base: at\.over\.has\(base\) \? at\.left : base \}\)/, 'with the text the edit began from (22.12.2026, task 2.1.91), or the one this page itself saved since');
  assert.match(fields, /reserve=\{2\}/, 'the mode\'s two lines are reserved, nothing moves');
  const switches = read('settings/security-switches.tsx');
  assert.match(switches, /updateSettings\(\{ security: securityChange\(current, change\) \}\)/, 'the section is written whole');
  assert.match(switches, /<Segmented [^>]*again=\{name === 'pcUse'\}/, 'who uses this PC: the same answer again counts for the other companies');
  assert.match(switches, /choose\('security'\)/, 'the system folder dialog on the desktop');
  assert.match(read('settings/security-requests.tsx'), /rpc\.call\('security\.answer', \{ id: request\.id, answer: choice \}\)/);
  assert.match(read('settings/Settings.tsx'), /security: SecurityPage,/);
});

test('2.1.83: on a member\'s PC the mode and its switches are a CEO\'s – shown read-only there, set from a CEO\'s device', () => {
  const page = read('settings/SecurityPage.tsx');
  assert.match(page, /const switches = editable && !memberPc;/, 'a member\'s PC shows its mode and switches read-only');
  assert.match(page, /const note = memberPc \? MEMBER_PC_NOTE : settingsLockNote\(\);/, 'and says who sets them');
  assert.match(page, /<ModeRow [^>]*editable=\{switches\}/, 'the mode too');
  assert.match(page, /rpc\.call\('devices\.setSecurity', \{ id: device\.id, security: rowChange\(current, change\) \}\)/, 'a CEO\'s device writes that PC\'s row');
  assert.match(page, /const others = memberPc \? \[\] : memberPcs\(list\);/, 'a member\'s PC offers no other PCs');
  const devices = read('settings/DevicesGroup.tsx');
  assert.match(devices, /const securable = props\.ceo && device\.kind === 'pc' && device\.member === true/, 'Security… only on a CEO\'s device, for a member\'s PC');
  assert.match(devices, /shownPc\.value = device\.id; navigate\(\{ view: 'settings', section: 'security' \}\)/);
  assert.match(devices, /device\.security \? modeTitle\(device\.security\.mode\)/, 'every device names each PC\'s mode from the same list');
  const card = read('onboarding/AboutCard.tsx');
  assert.match(card, /const security = member \? undefined : firstRunSecurity\(/, 'the first run on a member\'s PC writes no mode');
  assert.match(card, /memberPc \? <p class="first-run-access-note">\{MEMBER_PC_FIRST_RUN\}<\/p>/, 'and says who sets it instead of offering the choice');
});
