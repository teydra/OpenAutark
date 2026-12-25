// apps/android/tools/first-scan: which tap follows on which screen, and when a file counts as scanned. The screens are those three
// emulated Android 16 phones showed on 24.12.2026 (runs 51656157232, 51664171015 and 51667452369); no phone takes part here.

import test from 'node:test';
import assert from 'node:assert/strict';
import { answersIn, nextTap, outcome, readScreen, wantsCopy } from '../../../../android/tools/first-scan/next-tap.mjs';

const FILE = 'autark-android-lite.apk';
const INSTALLER = 'com.google.android.packageinstaller', STORE = 'com.android.vending', CHROME = 'com.android.chrome', SETTINGS = 'com.android.settings', FILES = 'com.google.android.documentsui';
type Part = string | { text: string; checkable?: boolean; id?: string };
const dump = (app: string, ...parts: Part[]) => `<?xml version='1.0'?><hierarchy rotation="0">${parts.map((part, row) => {
  const { text, checkable = false, id = '' } = typeof part === 'string' ? { text: part } : part;
  return `<node index="${row}" text="${text}" resource-id="${id}" class="android.view.View" package="${app}" content-desc="" checkable="${checkable}" checked="false" enabled="true" bounds="[0,${row * 100}][700,${row * 100 + 80}]" />`;
}).join('')}</hierarchy>`;
const fresh = () => ({ asked: false, safe: false, sent: false, blocked: false, allowed: '' });
/** The words tapped on each screen in turn. */
function taps(screens: string[], seen = fresh()) {
  return screens.map((screen) => { const next = nextTap(readScreen(screen), FILE, seen); return next === null ? null : 'back' in next ? 'BACK' : next.tap.text; });
}

const ASKS = dump(STORE, 'Google Play Protect', 'App scan recommended', 'Autark', 'Play Protect hasn’t seen this app before. To protect your device and data, send this app to Google for a security scan.', 'More details', 'Scan app', "Don't install app");
const SAFE = dump(STORE, 'This app looks safe', 'Autark', 'You can continue to install it', 'Install', "Don't install");
const INSTALL = dump(INSTALLER, 'Autark', 'Do you want to install this app?', 'Cancel', 'Install');
const NOT_ALLOWED = (source: string) => dump(INSTALLER, source, 'For your security, your phone currently isn’t allowed to install unknown apps from this source. You can change this in Settings.', 'Cancel', 'Settings');
const SOURCE = (source: string) => dump(SETTINGS, source, '133.0.6943.137', { text: '', checkable: true }, 'Allow from this source', 'Your phone and personal data are more vulnerable to attack by unknown apps.');

test('a phone that is asked: from Chrome over the switch and the scan to the installed app', () => {
  const seen = fresh();
  assert.deepEqual(taps([
    dump(CHROME, 'Make Chrome your own', 'Add account to device', 'Use without an account'),
    dump(CHROME, 'Chrome notifications make things easier', 'No thanks', 'Continue'),
    dump(CHROME, 'Open the home page', 'New tab', 'File downloaded', '(12.23 MB) github.com', 'Open'),
    dump(CHROME, 'Downloads', 'Settings', 'Just now', FILE, '12.82 MB • github.com', `${FILE} Options`),
    NOT_ALLOWED('Chrome'), SOURCE('Chrome'), INSTALL,
    dump(INSTALLER, 'Autark', 'Installing…', 'Cancel'),
    ASKS,
    dump(STORE, 'Scanning…', 'Autark', 'Scanning the app may take a little while. You’ll see results on this screen.', "Cancel and don't install"),
    SAFE,
    dump(INSTALLER, 'Autark', 'App installed.', 'Done', 'Open'),
  ], seen), ['Use without an account', 'No thanks', 'Open', FILE, 'Settings', '', 'Install', null, 'Scan app', null, 'Install', null]);
  assert.deepEqual(seen, { asked: true, safe: true, sent: false, blocked: false, allowed: 'Chrome' });
});

test('the switch is tapped once per source; the page that stays open is left, and a lost tap is made up for', () => {
  assert.deepEqual(taps([SOURCE('Chrome'), SOURCE('Chrome'), INSTALL, SOURCE('Download Manager')]), ['', 'BACK', 'Install', '']);
  assert.deepEqual(taps([SOURCE('Chrome'), SOURCE('Chrome'), NOT_ALLOWED('Chrome'), SOURCE('Chrome')]), ['', 'BACK', 'Settings', '']);
});

test('only this file is opened, also under the name a second download gets', () => {
  assert.deepEqual(taps([
    dump(FILES, 'Files in Downloads', 'autark-android.apk', FILE), dump(FILES, 'Files in Downloads', 'autark-android-lite (1).apk'), dump(FILES, 'Files in Downloads', 'autark-android.apk'),
  ]), [FILE, 'autark-android-lite (1).apk', null]);
});

test('an app that is slow is waited for, and Google’s sign-in page is left', () => {
  assert.deepEqual(taps([
    dump('android', "Google Play Store isn't responding", { text: 'Close app', id: 'android:id/aerr_close' }, { text: 'Wait', id: 'android:id/aerr_wait' }),
    dump('com.google.android.gms', 'Google Accounts', 'Sign in with ease', 'Continue'),
  ]), ['Wait', 'BACK']);
});

test('Google’s second question gets this one copy, never a standing yes; it is not the scan', () => { // run 51694886535
  const seen = fresh();
  assert.deepEqual(taps([dump(STORE, 'Google Play Protect', 'Send app for a security check?', 'Autark', 'This app is unknown to Play Protect. To protect yourself and others, send it to Google for a security check.', 'Always send unknown apps', 'Send this time', "Don't send")], seen), ['Send this time']);
  assert.deepEqual(seen, { ...fresh(), sent: true });
  assert.equal(outcome({ installed: true, same: true, answers: [], ...seen }).ok, false);
});

test('that Google wants a copy is read for the app asked about alone, and the result says what became of it', () => {
  const line = (app: string, wants: boolean) => `12-25 00:53:49.704  5183  7144 I Finsky  : [204] VerifyApps: Verification package=${app}, id=1, response=15, upload_requested=${wants}, enable_ecm=true`;
  const app = 'com.teydralab.autark.android';
  assert.deepEqual([wantsCopy(line(app, true), app), wantsCopy(line(app, false), app), wantsCopy(`${line('com.example.other', true)}\n${line(app, false)}`, app)], [true, false, false]);
  const let15 = { installed: true, same: true, asked: false, safe: false, blocked: false, answers: [15] };
  const says = [outcome({ ...let15, copy: true, sent: true }), outcome({ ...let15, copy: true }), outcome(let15)];
  assert.deepEqual(says.map(({ ok }) => ok), [true, true, true]);
  assert.match(says[0]!.says, /answered "Send this time"/); assert.match(says[1]!.says, /never came/); assert.match(says[2]!.says, /asked for nothing/);
});

test('a file Google blocks is tapped no further and is red', () => {
  const seen = fresh();
  assert.deepEqual(taps([dump(STORE, 'App blocked to protect your device', 'Autark', 'Got it', 'Install')], seen), [null]);
  assert.equal(seen.blocked, true);
  assert.match(outcome({ installed: false, same: false, answers: [], ...seen }).says, /BLOCKS/);
});

test('Google’s answers are read for the app asked about alone', () => {
  const log = 'I Finsky: Verification package=com.example.other, id=3, response=15\nI Finsky: Verification package=com.teydralab.autark.android, id=4, response=9\n';
  assert.deepEqual(answersIn(log, 'com.teydralab.autark.android'), [9]);
});

test('a phone that never writes Google’s answer down counts only when it was asked and scanned; else the next new phone decides', () => {
  const log = [ // run 51664171013; three of thirteen phones wrote it like this
    'I/Finsky  ( 5177): [204] Installer app: com.google.android.packageinstaller',
    'I/Finsky  ( 5177): [201] VerifyApps: Starting APK Analysis scan for com.teydralab.autark.android.',
    'I/Finsky  ( 5177): [204] VerifyApps: Reported VerifyApps verification result: ALLOW',
    'I/Finsky  ( 5177): [106] VerifyApps: Returning package verification result id=2, result=ALLOW',
  ].join('\n');
  const answers = answersIn(log, 'com.teydralab.autark.android'), silent = { installed: true, same: true, asked: false, safe: false, blocked: false, answers };
  assert.deepEqual(answers, []);
  assert.deepEqual([outcome(silent).ok, outcome({ ...silent, asked: true, safe: true }).ok], [false, true]);
});
test('Google’s 0 lets a file through like 15, and an unknown code is named instead of being called missing', () => {
  // Run 51721934547, 25.12.2026: beta.8's Lite on three new phones, each installed without a question.
  const log = '12-25 04:25:10.698  6010  6171 I Finsky  : [89] VerifyApps: Verification package=com.teydralab.autark.android, id=3, response=0, upload_requested=false, enable_ecm=true';
  const installed = { installed: true, same: true, asked: false, safe: false, blocked: false }, answers = answersIn(log, 'com.teydralab.autark.android');
  assert.deepEqual(answers, [0]);
  assert.equal(outcome({ ...installed, answers }).ok, true);
  const unknown = outcome({ ...installed, answers: [4] }), silent = outcome({ ...installed, answers: [] });
  assert.deepEqual([unknown.ok, silent.ok], [false, false]);
  assert.match(unknown.says, /code 4/); assert.match(silent.says, /not in the phone/);
});

test('green only when the next phone is known to be spared the question', () => {
  const installed = { installed: true, same: true, asked: false, safe: false, blocked: false, answers: [] as number[] };
  assert.deepEqual([
    outcome({ ...installed, asked: true, safe: true, answers: [9] }), outcome({ ...installed, answers: [15] }),
  ].map(({ ok }) => ok), [true, true]);
  for (const red of [installed, { ...installed, answers: [9] }, { ...installed, asked: true, answers: [9] }, { ...installed, same: false, answers: [15] }, { ...installed, installed: false },
    { ...installed, answers: [15, 9] }, { ...installed, asked: true, safe: true, blocked: true, answers: [9] }]) {
    assert.equal(outcome(red).ok, false, JSON.stringify(red));
  }
});
