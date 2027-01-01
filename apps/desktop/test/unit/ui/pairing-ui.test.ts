// identity-sync P5 in the UI (§3.4, one pairing flow, two codes; replaces the Eine-ID source checks of 22.11.2026):
// Settings › Devices shows the devices, who asks to join and the join code; My ID stands in the profile menu (28.12.2026,
// test/ui/my-id-menu.test.mjs), the Company ID under Team's "+", each with its QR on show and Copy; the field
// "Enter a code" is the first run's "Connect to an existing company" card; a device asking here is accepted with the
// code it shows – an account of the company or "New person", no typed name on either side (CEO 16.12.2026); Remove is
// offered to every user (CEO 23.12.2026), Communication only per device. Gone everywhere: the nearby list, connecting by address, the phone QR of one device, the browser pairing a
// device served (pwa.link / pwa.exchange, people.invite / people.join, phone.pairLink) and Team's invite card.
// Owns: these assertions on the sources (a .tsx file cannot run under node --test). Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { giveBackText, giveText } from '../../../src/ui/settings/connect-text.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(UI, file), 'utf8');
const code = (file: string) => read(file).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*\*[\s\S]*?\*\//g, '');

const PAIRING_FILES = [
  'App.tsx', 'lib/session.ts', 'pwa/install.ts', 'pwa/person-access.ts',
  'settings/DevicesGroup.tsx', 'settings/AddPanel.tsx', 'settings/connect-rows.tsx', 'settings/connect-incoming.tsx', 'settings/connect-text.ts',
  'onboarding/ConnectCard.tsx', 'onboarding/ChoiceCard.tsx', 'onboarding/FirstRun.tsx',
  'team/TeamNav.tsx', 'team/PersonView.tsx', 'team/menus.ts',
];

test('the old ways are gone: no nearby list, no address, no phone QR of one device, no browser pairing, no invite card', () => {
  for (const file of ['team/PersonJoin.tsx', 'pwa/AccessRequest.tsx', 'pwa/JoinRequest.tsx', 'pwa/join.ts', 'pwa/access.ts']) {
    assert.equal(existsSync(path.join(UI, file)), false, `${file} is deleted`);
  }
  for (const file of PAIRING_FILES) {
    assert.doesNotMatch(code(file), /remote\.nearby|phone\.pairLink|pwa\.link|pwa\.exchange|people\.invite|people\.closeInvite|people\.join|people\.awaitJoin|NearbyRows|NearbyPc|PersonJoin|AccessRequest|remoteId\b/, file);
  }
  assert.doesNotMatch(code('team/menus.ts'), /Invite a device|Invite again|inviteDevice/);
  assert.doesNotMatch(code('team/TeamNav.tsx'), /IncomingRow|useConnectState|qrDataUrl|Copy link/, 'Team holds no pairing code of its own');
});

test('Team "+" and a person\'s "Add a device": one small window (AddPanel) built from Devices\' own rows; separate from New agent, no name-only person', () => {
  const nav = code('team/TeamNav.tsx');
  assert.match(nav, /props\.showAdd && !query && <NewAgentRow \/>/);
  assert.doesNotMatch(nav, /New person|people\.save/, 'a person comes through the Company ID');
  assert.match(nav, /const adds = props\.showAdd && can\('remote\.state'\) && \(!query \|\| asksToAddPerson\(query\)\);[\s\S]*\{adds && <AddPerson \/>\}/);
  assert.match(nav, /<AddPanel kind="person" onClose=\{\(\) => setOpen\(false\)\} \/>/);
  assert.match(nav, /<Icon name="plus"/);
  assert.match(nav, /\{teamAddHelp\(myIdHere\(\)\)\}/);
  const view = code('team/PersonView.tsx');
  assert.match(view, /\{person\?\.owner && can\('remote\.state'\) && <AddDevice \/>\}/, 'only on your own entry');
  assert.match(view, /<AddPanel kind="device" onClose=\{\(\) => setOpen\(false\)\} \/>/);
  const panel = code('settings/AddPanel.tsx');
  assert.match(panel, /<Panel open onClose=\{props\.onClose\} title=\{person \? 'Add a person' : 'Add a device'\}/, 'the one fixed area, not a dialog');
  assert.match(panel, /request\.kind === \(person \? 'company' : 'personal'\)/, 'a new person sees the Company ID requests, a device the My ID ones');
  assert.match(panel, /<IncomingRow key=\{request\.id \+ ':' \+ \(request\.left \?\? 3\)\} request=\{request\} \/>/, 'accepted right there, by the same row Devices uses');
  assert.doesNotMatch(panel, /remote\.decide|remote\.qr|rpc\.call/, 'no pairing code of its own');
  assert.match(code('settings/connect-rows.tsx'), /props\.only !== 'my'/);
  assert.match(code('settings/connect-rows.tsx'), /props\.only !== 'company'/);
  const text = read('settings/connect-text.ts');
  assert.match(text, /COMPANY_ID_HINT = 'For new people/);
  assert.match(text, /MY_ID_HINT = 'For more devices of the same person/);
  assert.match(text, /ADD_OWN_HINT = 'Your own phone or PC joins with the device code in the profile menu'/, 'Devices says where the code is');
});

test('"Enter a code" is the first run\'s Connect card (and the "+" of a running company, profile-sheet.test.ts), not the Devices page', () => {
  assert.doesNotMatch(code('settings/DevicesGroup.tsx'), /JoinCode|remote\.connect/);
  assert.match(code('settings/DevicesGroup.tsx'), /const invites = [^;]*&& can\('remote\.invite'\);[\s\S]*\{invites && <InviteRows ceo=/, 'it makes join codes for a cloud PC (2.1.87); entering one stays on the Connect card');
  const card = code('onboarding/ConnectCard.tsx');
  assert.match(card, /\{can\('remote\.connect'\) && <JoinCode outgoing=\{remote\.data\?\.outgoing\} code=\{remote\.data\?\.enter\} hint=\{home \? HOME_CODE_HINT : undefined\} home=\{home\}/, 'the code typed under "+" › Connect comes along');
  assert.match(card, /title="Connect to an existing company"/);
  assert.doesNotMatch(card, /goStep|IncomingRow|IdRows/, 'no step written here; a company being set up has no codes and takes no requests');
  assert.match(card, /const done = settings\.value\?\.onboarding\.step === 'done';\n\s*useEffect\(\(\) => \{ if \(done\) props\.onClose\(\); \}, \[done\]\);/);
  assert.match(code('onboarding/ChoiceCard.tsx'), /title="Connect to an existing company"/);
  assert.match(code('onboarding/FirstRun.tsx'), /if \(preset === 'connect'\) connecting\.value = true;/, 'join opens the Connect card (startPreset, tour-step.test.ts)');
  const rows = code('settings/connect-rows.tsx');
  assert.match(rows, /await rpc\.call\('remote\.connect', \{ code: code\.code!?, \.\.\.\(name \? \{ name \} : \{\}\) \}\);/, 'the checked 9 digits or the whole link, my profile name as the name I propose');
  assert.match(rows, /disabled=\{!code\.code\}/, 'Join only with a whole code');
  assert.match(rows, /rpc\.call\('remote\.checkCode', \{ code: typed \}\)/, 'an older device there shows its own code: typed here');
  assert.match(rows, /rpc\.call\('remote\.confirm'\)/);
  assert.match(rows, /rpc\.call\('remote\.cancel'\)/);
  assert.doesNotMatch(rows, /remote\.name|Your name|TextField/, 'CEO 16.12.2026: nobody types a name on the joining side');
  assert.match(rows, /<span class="remote-code-big"/, 'the code big');
  assert.match(rows, /useLive\(can\('remote\.state'\), \(\) => \(codes \? rpc\.call\('remote\.state'\) : rpc\.call\('remote\.state', \{ codes: false \}\)\), \(set\) => rpc\.on\('remote\.updated', set\), wait\)/, 'live');
});

test('the codes: Company ID and the device code, each with its QR on show and Copy; no button makes a new Company ID', () => {
  const rows = code('settings/connect-rows.tsx');
  assert.match(rows, /<IdRow label="Company ID" id=\{self\.companyId\}/);
  assert.match(rows, /<IdRow label="Device code" id=\{self\.myId\}/);
  assert.match(rows, /useAsync\(\(\) => \(can\('remote\.qr'\) \? rpc\.call\('remote\.qr'\) : Promise\.resolve\(undefined\)\)/, 'the QR is asked for with the rows');
  assert.doesNotMatch(rows, /remote\.newCompanyId|onQr|confirm\(\{/);
  assert.match(code('settings/AddPanel.tsx'), /<IdRows self=\{remote\.data\?\.self\} relay=\{relay\.data\} only=/, 'both small windows of Team show the same rows');
  assert.doesNotMatch(code('settings/DevicesGroup.tsx'), /<IdRows?\b|rpc\.call\('remote\.qr'/, 'Devices shows no code of its own: it is in the profile menu and under Team');
  assert.match(code('styles/remote.css'), /\.remote-qr\b[^{]*\{[^}]*(width|height)/, 'the QR box reserves its size before the image loads');
});

// CEO 17.12.2026: the accepting side only accepts or declines; the joining device picks whom it joins as – one of the
// company's people or a new person (connect-rows.tsx JoinAs, remote.joinAs). Title, role and manager are set later in Team.
test('a device asking here: one field for the code it shows, Accept with it, Decline at once, no person to pick – the joining side picks', () => {
  const incoming = code('settings/connect-incoming.tsx');
  assert.match(incoming, /rpc\.call\('remote\.decide', \{ id: request\.id, accept: false \}\)/);
  assert.match(incoming, /rpc\.call\('remote\.decide', \{ id: request\.id, accept: true, code: codeDigits\(typed\), \.\.\.who, \.\.\.\(request\.as !== undefined \? \{ as: request\.as \} : \{\}\), \.\.\.\(ends \? \{ replace: true \} : \{\}\) \}\)/);
  assert.equal(incoming.match(/<input (?!type="checkbox")/g)?.length, 1, 'the code is the only thing to type');
  assert.match(incoming, /<input ref=\{field\} class="set-input remote-typed-input" aria-label=\{`Code \$\{request\.name\} shows`\} placeholder="Code it shows"/);
  assert.match(incoming, /const whole = wholeCode\(request, typed\);/);
  assert.equal(incoming.match(/disabled=\{!whole\}/g)?.length, 3, 'every Accept is off until the code is whole');
  assert.match(incoming, /const takes = decides && request\.types === true && !nameless;/, 'a request an older device holds is accepted there');
  assert.match(incoming, /const wrong = form\.error \|\| \(takes && request\.left \? wrongCodeLine\(request\.left\) : ''\);/, 'after a wrong code the row says so, also when it came back');
  assert.match(incoming, /<span class=\{wrong \? 'remote-error' : undefined\} role="status" title=\{wrong \|\| words\.hint\}>\{wrong \|\| words\.hint\}<\/span>/);
  assert.doesNotMatch(incoming, /remote-code-big|request\.code/, 'this side never shows a code to copy');
  assert.doesNotMatch(incoming, /PersonFields|newPersonOf|Segmented|Select|personId|newPerson/, 'no name, no person pick');
  assert.match(incoming, /const named = \(request\.proposedName \?\? ''\)\.trim\(\);\s*const as = named \|\| request\.name\.trim\(\);/, 'the person the joining device named, else a new one called like the device');
  assert.match(incoming, /const called = \(request\.user\?\.name \?\? \(request\.as === undefined \? as : ''\)\)[\s\S]{0,120}company && called \? people\.value\.find/, 'who it is comes from the device holding the request; a device name counts only with a holder before 0.3.67, which picks by it');
  assert.match(incoming, /request\.deviceKind !== 'pc' \? ownPhoneHint\(myIdHere\(\)\) : ''/, 'a phone with the Company ID: the row says which code the own phone takes');
  assert.match(incoming, /person \? existingPersonHint\(person\.name\) : ''/, 'a name that is someone\'s here: the row says what that opens');
  const rows = code('settings/connect-rows.tsx');
  assert.match(rows, /rpc\.call\('remote\.joinAs', \{ name: name\.trim\(\) \}\)/, 'the joining device picks a person or names a new one');
  assert.match(rows, /props\.out\.people \?\? \[\]\)\.map/, 'the company\'s people as buttons');
  // main 9b75c069: a phone that joins again offers to end its older rows – ticked only on the first attempt
  assert.match(incoming, /const \[replace, setReplace\] = useState\(request\.left === undefined\);/, 'a retry never restores a tick the person cleared');
  assert.match(incoming, /\{shown\.length > 0 && \(/);
  assert.match(code('settings/AddPanel.tsx'), /\{incoming\.map\(\(request\) => <IncomingRow key=\{request\.id \+ ':' \+ \(request\.left \?\? 3\)\} request=\{request\} \/>\)\}/);
});

test('no person form anywhere: a person is named by their own device, title, role and manager are set later in Team', () => {
  assert.equal(existsSync(path.join(UI, 'team/person-fields.tsx')), false, 'the person form is deleted (CEO 16.12.2026)');
  assert.doesNotMatch(code('team/people-model.ts'), /newPersonOf/, 'and the form\'s model part with it');
  assert.match(code('team/PersonView.tsx'), /label="Reports to"/, 'the org picker and the role stay on the person page');
});

test('the device list: Remove on every user\'s device, Agents off per device with the runtime\'s refusal in the row', () => {
  const group = code('settings/DevicesGroup.tsx');
  assert.match(group, /const ceo = remote\.data\?\.self\.ceo === true;/);
  // the account view of the profile menu lists the same devices (CEO 23.12.2026), so the rule and the question are one for both
  assert.match(group, /export const canRemove = \(device: Device\): boolean => \(device\.status !== 'revoked' \|\| device\.held\?\.pair !== undefined\) && can\('devices\.revoke'\);/, 'also the PC this page is connected to (5.1.20), and one that is out while a person is asked about it');
  assert.match(group, /const removable = \(!here \|\| device\.self\) && canRemove\(device\) && !\(device\.self && held\?\.pair\);/, 'not on the phone in hand, but on the PC in its own window, unless that one is out itself');
  assert.match(code('shell/AccountView.tsx'), /removing: RemoveHere \| undefined = here \? props\.removeHere : canRemove\(device\) \? \(ask\) => ask\(removeQuestion\(device\)\) : undefined;/, 'no second rule there; on the device in use the company goes off it');
  const question = code('settings/remove-question.tsx');
  assert.match(question, /yes: 'Remove',\s*run: async \(\) => \{[\s\S]*?rpc\.call\('devices\.revoke', \{ id: device\.id, \.\.\.\(companies\.length \? \{ companies \} : \{\}\) \}\)/, 'Remove asks once, in its row, before it revokes that device');
  assert.match(question, /wait: \(\) => asked\.where\.value === undefined/, 'the yes waits until the person\'s other companies have answered');
  assert.match(question, /also: signal\(false\)/, 'the box for the person\'s other companies is not ticked');
  assert.match(question, /const companies = asked\.also\.value \? /, 'and without it no other company is named');
  assert.match(question, /if \(!companies\.length\) return null;/, 'no box where no other company has the device');
  assert.match(group, /const remove = \(\) => inline\.ask\(removeQuestion\(device\)\);/);
  assert.match(group, /menu=\{sections\}\s+inline=\{start\.error && !inline\.asking && !inline\.error \? \{ \.\.\.inline, error: start\.error \} : inline\}/, 'the right click and the "…" button share one menu; the question and errors stay in the row');
  assert.match(group, /inline\.run\(\(\) => rpc\.call\('devices\.commOnly', \{ id: device\.id, on \}\)\)/);
  assert.match(group, /label: commOnly \? COMM_ONLY_OFF : COMM_ONLY/);
});

test('"Belongs to…" stands in the same menu, only on a computer of a CEO; its form says what changes before Give', () => {
  const group = code('settings/DevicesGroup.tsx');
  assert.match(group, /const givable = platform === 'desktop' && props\.ceo && can\('devices\.give'\) && device\.status !== 'revoked' && device\.kind !== 'browser';/, 'a browser belongs to whoever signed in there');
  assert.match(group, /givable \? \[\{ label: BELONGS_TO/);
  const form = code('settings/BelongsTo.tsx');
  assert.match(form, /giveText\(/, 'one sentence of what changes');
  assert.match(form, /rpc\.call\('devices\.giveBack', \{ id: device\.id \}\)/, 'and the way back');
  assert.equal(giveText({ devices: ['Tower', 'Galaxy'], to: 'Anna', ceo: true, name: 'Kim' }), 'Tower and Galaxy will belong to Anna, who becomes a CEO. The person who is left will be called Kim.');
  assert.equal(giveText({ devices: ['Pixel'], to: 'Anna', ceo: false }), 'Pixel will belong to Anna.');
  assert.equal(giveBackText({ to: 'Kim', at: 1, devices: ['Tower', 'Galaxy'], member: true }, 'Anna', () => '14:02'), 'Given 14:02. Tower and Galaxy go back to Kim; Anna is a member again.');
  assert.equal(giveBackText({ to: 'Kim', at: 1, devices: ['Pixel'] }, 'Anna', () => '14:02'), 'Given 14:02. Pixel goes back to Kim.');
  assert.match(form, /person\.status !== 'revoked'/, 'an invited person can be chosen');
  assert.equal(giveText({ devices: ['Pixel'], to: 'Anna', ceo: false, joins: true }), 'Pixel will belong to Anna, who joins the company.');
  assert.equal(giveText({ devices: ['Tower'], to: 'Anna', ceo: true, joins: true }), 'Tower will belong to Anna, who joins the company and becomes a CEO.');
  assert.equal(giveBackText({ to: 'Kim', at: 1, devices: ['Pixel'], invited: true }, 'Anna', () => '14:02'), 'Given 14:02. Pixel goes back to Kim; Anna is only invited again.');
  assert.equal(giveBackText({ to: 'Kim', at: 1, devices: ['Tower'], member: true, invited: true }, 'Anna', () => '14:02'), 'Given 14:02. Tower goes back to Kim; Anna is a member again and no longer joined.');
});

// Einfach-Runde 2 (point 20): what needs a secure transport is each method's own rule (session.info tells the UI), so
// lib/session.ts keeps no list of its own – the pairing methods say it at their registration.
test('the phone reaches every pairing method on a secure transport – the methods\' own rule, no list in lib/session.ts', () => {
  const table = createHandlerTable();
  for (const method of ['remote.qr', 'remote.newCompanyId', 'devices.commOnly', 'remote.connect', 'remote.checkCode', 'remote.decide', 'devices.revoke']) assert.equal(table.get(method)?.rule.secure, true, method);
  assert.equal(table.get('remote.name'), undefined, 'the typed name is gone, so its method is too (CEO 16.12.2026)');
  assert.doesNotMatch(code('lib/session.ts'), /'remote\.|'devices\./, 'no second list');
});

test('texts say "a device" – never "your PC", "the PC" or "Choose PC"', () => {
  for (const file of ['settings/connect-rows.tsx', 'settings/connect-incoming.tsx', 'onboarding/ConnectCard.tsx', 'onboarding/ChoiceCard.tsx', 'team/PersonView.tsx', 'App.tsx']) {
    assert.doesNotMatch(code(file), /your PC|the PC\b|Choose PC/i, file);
  }
});

// A plain remote.state lets devices in for a while and so asks the home router (rpc/join-codes.test.ts), in "Set up team again" too
test('the first run asks whether its company is being added without saying that codes are on screen; the pages with codes still say so', () => {
  const adding = code('onboarding/AddingCard.tsx');
  assert.match(adding, /useConnectState\(undefined, false\)/);
  assert.deepEqual(adding.match(/rpc\.call\('remote\.state'[^)]*\)/g), ["rpc.call('remote.state', { codes: false })"]);
  const rows = code('settings/connect-rows.tsx');
  assert.match(rows, /useConnectState\(wait\?: number, codes = true\)/);
  for (const file of ['settings/AddPanel.tsx', 'settings/DevicesGroup.tsx']) assert.match(code(file), /useConnectState\(\)/, file);
});
