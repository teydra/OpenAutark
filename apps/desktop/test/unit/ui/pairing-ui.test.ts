// identity-sync P5 in the UI (§3.4, one pairing flow, two codes; replaces the Eine-ID source checks of 22.11.2026):
// Settings › Devices shows the Company ID and My ID (Copy, each code's QR on demand) and one field "Enter a code"; the
// first run's "Connect to an existing company" card is the same island, not a copy; a device asking here is accepted with
// a small form (its name and, for a Company ID join, a new person through the Team page's person fields); Remove is
// offered only on a CEO's device, Communication only per device, a new Company ID only on a CEO's device after a
// confirm. Gone everywhere: the nearby list, connecting by address, the phone QR of one device, the browser pairing a
// device served (pwa.link / pwa.exchange, people.invite / people.join, phone.pairLink) and Team's invite card.
// Owns: these assertions on the sources (a .tsx file cannot run under node --test). Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(UI, file), 'utf8');
const code = (file: string) => read(file).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*\*[\s\S]*?\*\//g, '');

const PAIRING_FILES = [
  'App.tsx', 'lib/session.ts', 'pwa/install.ts', 'pwa/person-access.ts',
  'settings/DevicesGroup.tsx', 'settings/connect-rows.tsx', 'settings/connect-incoming.tsx', 'settings/connect-text.ts', 'settings/devices-connection.tsx',
  'onboarding/ConnectCard.tsx', 'onboarding/ChoiceCard.tsx', 'onboarding/FirstRun.tsx',
  'team/PersonNew.tsx', 'team/PersonView.tsx', 'team/person-dialogs.tsx', 'team/menus.ts', 'team/person-fields.tsx',
];

test('the old ways are gone: no nearby list, no address, no phone QR of one device, no browser pairing, no invite card', () => {
  for (const file of ['team/PersonJoin.tsx', 'pwa/AccessRequest.tsx', 'pwa/JoinRequest.tsx', 'pwa/join.ts', 'pwa/access.ts']) {
    assert.equal(existsSync(path.join(UI, file)), false, `${file} is deleted`);
  }
  for (const file of PAIRING_FILES) {
    assert.doesNotMatch(code(file), /remote\.nearby|phone\.pairLink|pwa\.link|pwa\.exchange|people\.invite|people\.closeInvite|people\.join|people\.awaitJoin|NearbyRows|NearbyPc|PersonJoin|AccessRequest|remoteId\b/, file);
  }
  assert.doesNotMatch(code('team/menus.ts'), /Invite a device|Invite again|inviteDevice/);
  assert.doesNotMatch(code('team/PersonNew.tsx'), /IncomingRow|useConnectState|qrDataUrl|Copy link/, 'Add person is a plain form');
  assert.match(code('team/PersonNew.tsx'), /rpc\.call\('people\.save', \{ name: fresh\.name/);
});

test('one island: "Enter a code" and the running request are the same rows on the Devices page and in the first run', () => {
  assert.match(code('settings/DevicesGroup.tsx'), /\{can\('remote\.connect'\) && <JoinCode outgoing=\{props\.remote\?\.outgoing\} \/>\}/);
  const card = code('onboarding/ConnectCard.tsx');
  assert.match(card, /\{can\('remote\.connect'\) && <JoinCode outgoing=\{remote\.data\?\.outgoing\} \/>\}/);
  assert.match(card, /title="Connect to an existing company"/);
  assert.doesNotMatch(card, /goStep|IncomingRow|IdRows/, 'no step written here; a company being set up has no codes and takes no requests');
  assert.match(card, /const done = settings\.value\?\.onboarding\.step === 'done';\n\s*useEffect\(\(\) => \{ if \(done\) props\.onClose\(\); \}, \[done\]\);/);
  assert.match(code('onboarding/ChoiceCard.tsx'), /title="Connect to an existing company"/);
  assert.match(code('onboarding/FirstRun.tsx'), /if \(start === 'join' && /);
  const rows = code('settings/connect-rows.tsx');
  assert.match(rows, /await rpc\.call\('remote\.connect', \{ code: code\.digits, \.\.\.\(name \? \{ name \} : \{\}\) \}\);/, 'the checked 9 digits, my profile name as the name I propose');
  assert.match(rows, /disabled=\{!code\.digits\}/, 'Join only with a whole code');
  assert.match(rows, /rpc\.call\('remote\.confirm'\)/);
  assert.match(rows, /rpc\.call\('remote\.cancel'\)/);
  assert.match(rows, /rpc\.call\('remote\.name', \{ name: name\.trim\(\) \}\)/);
  assert.match(rows, /\{line\.name && \(/, '"Your name" only where the line says so (a Company ID join)');
  assert.match(rows, /<span class="remote-code-big"/, 'the 4-digit code big');
  assert.match(rows, /useLive\(can\('remote\.state'\), \(\) => rpc\.call\('remote\.state'\), \(set\) => rpc\.on\('remote\.updated', set\)\)/, 'live');
});

test('the codes: Company ID and My ID with Copy and each code\'s QR on demand; a new Company ID only on a CEO\'s device', () => {
  const rows = code('settings/connect-rows.tsx');
  assert.match(rows, /<IdRow label="Company ID" id=\{self\.companyId\}/);
  assert.match(rows, /<IdRow label="My ID" id=\{self\.myId\}/);
  assert.match(rows, /useAsync\(\(\) => \(shown && can\('remote\.qr'\) \? rpc\.call\('remote\.qr'\) : Promise\.resolve\(undefined\)\)/, 'the QR is asked for only when shown');
  assert.match(rows, /\{self\?\.ceo && self\.companyId && can\('remote\.newCompanyId'\) && \(/);
  assert.match(rows, /const yes = await confirm\(\{\n\s*title: 'Make a new Company ID\?',/);
  assert.match(rows, /rpc\.call\('remote\.newCompanyId'\)/);
  assert.match(code('settings/DevicesGroup.tsx'), /\{can\('remote\.state'\) && <IdRows self=\{props\.remote\?\.self\} relay=\{props\.relay\} \/>\}/);
  assert.match(code('styles/remote.css'), /\.remote-qr\b[^{]*\{[^}]*(width|height)/, 'the QR box reserves its size before the image loads');
});

test('a device asking here: its code big, Decline at once, Accept with its name and – for a Company ID – a new or an existing person', () => {
  const incoming = code('settings/connect-incoming.tsx');
  assert.match(incoming, /rpc\.call\('remote\.decide', \{ id: request\.id, accept: false \}\)/);
  assert.match(incoming, /decides && !request\.via && !open/, 'Accept is only shown on the holder');
  assert.match(incoming, /const who = fresh \? \{ newPerson: fresh \} : personId \? \{ personId \} : \{\};/, 'a new person, or one of the people by their id');
  assert.match(incoming, /rpc\.call\('remote\.decide', \{ id: request\.id, accept: true, name, \.\.\.who, \.\.\.\(replace && older\.length \? \{ replace: true \} : \{\}\) \}\)/);
  // main 9b75c069: a phone that joins again offers to end its older rows – ticked by default, only when there are some
  assert.match(incoming, /const \[replace, setReplace\] = useState\(true\);/);
  assert.match(incoming, /\{older\.length > 0 && \(/);
  assert.match(incoming, /const company = request\.kind === 'company';/);
  assert.match(incoming, /const fresh = company && whose === 'new' \? newPersonOf\(form\) : undefined;/);
  assert.match(incoming, /\{ value: 'new', label: 'A new person' \}, \{ value: 'existing', label: 'An existing person' \}/);
  assert.match(incoming, /const whose: Whose = everyone\.length \? mode \?\? \(match \? 'existing' : 'new'\) : 'new';/, 'a person of the proposed name is picked first');
  assert.match(incoming, /person\.status !== 'revoked' && !person\.fromEmployer/);
  assert.match(incoming, /name: typed \?\? request\.proposedName \?\? ''/, 'the proposed name, following its changes until someone types here');
  assert.match(incoming, /<PersonFields id=\{`\$\{id\}-person`\}/, 'the Team page\'s person fields, not a copy');
  assert.match(code('team/PersonNew.tsx'), /<PersonFields id="person-new"/, 'the same fields on Team › Add person');
  assert.match(code('team/person-fields.tsx'), /managerOptions\(undefined, withSelf\(people\.value, settings\.value\?\.profile\), agents\.value\)/, 'where they stand: the org picker');
  assert.match(code('team/person-fields.tsx'), /\{isOwner\(\) && \(/, 'only the owner gives the role');
  assert.match(code('settings/DevicesGroup.tsx'), /\{incoming\.map\(\(request\) => <IncomingRow key=\{request\.id\} request=\{request\} \/>\)\}/);
});

test('the device list: Remove only on a CEO\'s device, Communication only per device with the runtime\'s refusal as the toast', () => {
  const group = code('settings/DevicesGroup.tsx');
  assert.match(group, /const ceo = remote\.data\?\.self\.ceo === true;/);
  assert.match(group, /const removable = !device\.self && props\.ceo && can\('devices\.revoke'\);/);
  assert.match(group, /act\(\(\) => rpc\.call\('devices\.commOnly', \{ id: device\.id, on \}\), /);
  assert.match(group, /label: commOnly \? COMM_ONLY_OFF : COMM_ONLY/);
});

// Einfach-Runde 2 (point 20): what needs a secure transport is each method's own rule (session.info tells the UI), so
// lib/session.ts keeps no list of its own – the pairing methods say it at their registration.
test('the phone reaches every pairing method on a secure transport – the methods\' own rule, no list in lib/session.ts', () => {
  const table = createHandlerTable();
  for (const method of ['remote.qr', 'remote.newCompanyId', 'devices.commOnly', 'remote.connect', 'remote.decide', 'devices.revoke']) assert.equal(table.get(method)?.rule.secure, true, method);
  assert.doesNotMatch(code('lib/session.ts'), /'remote\.|'devices\./, 'no second list');
});

test('texts say "a device" – never "your PC", "the PC" or "Choose PC"', () => {
  for (const file of ['settings/connect-rows.tsx', 'settings/connect-incoming.tsx', 'onboarding/ConnectCard.tsx', 'onboarding/ChoiceCard.tsx', 'team/PersonNew.tsx', 'App.tsx']) {
    assert.doesNotMatch(code(file), /your PC|the PC\b|Choose PC/i, file);
  }
});
