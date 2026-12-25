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

const AGENTS_TEXT = /`Agents may work on .*`/;
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (relative: string): string => readFileSync(path.join(SRC, relative), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

test('the Security page: the group of the PC, after its other settings, a shield, settings.json behind it, the same place in the router', () => {
  const ids = SECTIONS.map((section) => section.id);
  assert.equal(ids.indexOf('security'), ids.indexOf('pc') + 1);
  assert.equal(SECTIONS.find((section) => section.id === 'security')?.scope, 'pc', 'CEO 17.12.2026: calls and who uses this PC are per device; 19.12.2026: on a phone that is the PC, not the phone');
  assert.deepEqual([...SETTINGS_PAGES], ids, 'the router holds the same list in the same order');
  const page = SECTIONS.find((section) => section.id === 'security')!;
  assert.equal(page.title, 'Security');
  assert.equal(page.icon, 'shield');
  assert.equal(page.file.path, 'settings.json');
  assert.deepEqual(page.requires, ['settings.update']);
  assert.deepEqual(parseRoute('#/settings/security'), { view: 'settings', section: 'security' });
  assert.equal(settingsPage('permissions'), 'security');
  for (const words of ['security', 'trust ai', 'secure mode', 'sandbox', 'folders', 'robot', 'captcha', 'every agent', 'full access']) {
    assert.ok(searchSections(words).some((section) => section.id === 'security'), words);
  }
});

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

test('the first group names this PC and holds what counts for every company on it; the mode stands in the company\'s own group', () => {
  const page = read('settings/SecurityPage.tsx');
  assert.ok(page.includes('title={pcTitle(pc)} hint={`These count for every company on ${thePc}`}'));
  assert.match(page, /<AgentsHere \/>\s*\{security.mode === 'secure' && <SwitchRow [^>]*name="pcUse"/, 'the PC choice stays in Secure');
  assert.match(page, /security.mode === 'trust' && <DeviceUseGroup settings=\{props.settings\} editable=\{editable\}/, 'a person edits their own text, not the switches of a member PC');
  assert.match(page, /security.mode === 'trust' && <CompanyNoteGroup settings=\{props.settings\} editable=\{editable\} ceoSets=\{seat\}/, 'the company\'s text: a CEO\'s word on a member\'s seat');
  for (const words of ['who uses which devices', 'for the whole company']) assert.ok(searchSections(words).some((section) => section.id === 'security'), words);
  assert.match(page, /title=\{`\$\{company\} on \$\{thePc\}`\} hint=\{memberPc \? MEMBER_PC_HINT : 'Each company keeps its own security mode and switches on each PC'\}>\s*<ModeRow /);
  const row = read('settings/agents-here.tsx');
  assert.equal(AGENTS_TEXT.exec(row)?.[0], "`Agents may work on ${PLACE === 'pc' ? 'this device' : thePc}`", 'on a phone "this device" would be the phone');
  assert.match(row, /rpc\.call\('devices\.commOnly', \{ id: self\.id, on: !value \}\)/, 'on = agents may work: the flag is its opposite');
  for (const file of files(SRC)) assert.doesNotMatch(readFileSync(file, 'utf8'), /otherPcs/, `${path.relative(SRC, file)}: the old per-PC option is gone`);
});

test('no UI reads profile.pcAccess or profile.forEveryAgent any more (one name: the security mode)', () => {
  for (const file of files(SRC)) {
    const text = readFileSync(file, 'utf8');
    // (the Changes group still names the two old fields for log entries written before the bridge)
    assert.doesNotMatch(text, /\.(?:pcAccess|forEveryAgent)\b|profile: \{ (?:pcAccess|forEveryAgent)|PcAccess/, path.relative(SRC, file));
  }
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