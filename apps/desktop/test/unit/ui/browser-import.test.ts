// Find browser passwords, the panel's pure rules (owner 09.12.2026; settings/browser-import.ts): which sources start ticked,
// what a row says, which ids "Import all" and "Import selected" send, the summary lines (the existing importLine, one per source)
// and the reasons a browser gave; plus the first-run order – the new card comes after About you.
// Owns: these assertions only. Never: renders or calls the runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserSource } from '../../../src/shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../../src/shared/model/security.ts';
import { deletedLine, fileLine, leftLine, QUIET_LINE, QUIET_MS, reasonLines, sourceText, startTicks, takeIds, takenFileLines, takenLines, timeoutLine } from '../../../src/ui/settings/browser-import.ts';
import { CARDS, nextStep, previousStep, stepText } from '../../../src/ui/onboarding/first-run-model.ts';

const sources: BrowserSource[] = [
  { id: 'chrome:Default', browser: 'chrome', label: 'Chrome (Person 1)', method: 'direct' },
  { id: 'chrome:Profile_1', browser: 'chrome', label: 'Chrome (Work)', method: 'direct' },
  { id: 'firefox', browser: 'firefox', label: 'Firefox', method: 'guided', page: 'about:logins' },
];
const summary = (patch: Partial<SecretImportSummary>): SecretImportSummary => ({ format: 'Chrome (Work)', added: 0, cards: 0, keys: 0, unchanged: 0, differing: 0, skipped: 0, failed: 0, tag: 't', ...patch });

test('every direct source starts ticked, a guided one has an Export… button instead of a tick', () => {
  assert.deepEqual([...startTicks(sources)], ['chrome:Default', 'chrome:Profile_1']);
  assert.equal(sourceText(sources[0]), 'Chrome (Person 1)', 'a direct source whose count failed shows its name only');
  assert.equal(sourceText({ ...sources[0], logins: 12 }), 'Chrome (Person 1) · 12 logins');
  assert.equal(sourceText({ ...sources[1], logins: 1 }), 'Chrome (Work) · 1 login');
  assert.equal(sourceText(sources[2]), 'Firefox · export needed');
  assert.equal(sourceText({ ...sources[2], logins: 0 }), 'Firefox · 0 logins');
});

test('Import all sends every direct source, Import selected the ticked ones; a guided source is never sent', () => {
  assert.deepEqual(takeIds(sources, new Set(['chrome:Profile_1']), true), ['chrome:Default', 'chrome:Profile_1']);
  assert.deepEqual(takeIds(sources, new Set(['chrome:Profile_1']), false), ['chrome:Profile_1']);
  assert.deepEqual(takeIds(sources, new Set(['firefox']), false), []);
});

test('the lines after Import all: one import summary per source, no "export file" sentence, and the keyring reason in the browser\'s words', () => {
  const lines = takenLines([
    summary({ added: 142, format: 'Chrome (Person 1)' }),
    summary({ skipped: 9, notImported: [{ name: 'Chrome (Work)', outcome: 'skipped', reason: "Found Chrome logins but couldn't unlock them – the keyring on this PC may differ from where Chrome saved them" }] }),
  ]);
  assert.deepEqual(lines, [
    '142 logins added (Chrome (Person 1)).',
    '9 skipped (Chrome (Work)).',
    "Found Chrome logins but couldn't unlock them – the keyring on this PC may differ from where Chrome saved them",
  ]);
  assert.deepEqual(reasonLines([summary({ notImported: [{ name: 'a.test', outcome: 'failed', reason: 'the vault could not store it' }] })]), ['a.test: the vault could not store it']);
});

test('after a cancel or timeout the panel names the exported files still on this PC', () => {
  assert.equal(leftLine(undefined), undefined);
  assert.equal(leftLine([]), undefined);
  // the reason first, then the path, then the two things the buttons do
  assert.equal(leftLine(['Chrome Passwords.csv']), 'A password file is still on this PC, and anyone can read it: Chrome Passwords.csv. Import and delete it, or just delete it.');
  assert.equal(leftLine(['a.csv', 'b.csv']), 'Password files are still on this PC, and anyone can read them: a.csv, b.csv. Import and delete them, or just delete them.');
  assert.equal(timeoutLine('Firefox', false), 'No export file from Firefox was found. Click Export… to try again, or choose the file.');
  assert.equal(timeoutLine('Firefox', true), 'Nothing was imported from Firefox');
});

test('before the import the panel says that logins sync to linked PCs, and offers the sign-in test unticked', () => {
  const panel = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'settings', 'BrowserImportPanel.tsx'), 'utf8');
  assert.match(panel, /SYNC_NOTE = 'Imported logins are also copied to your other linked PCs, like every saved login'/);
  assert.match(panel, /<p class="browser-note">\{MERGE_NOTE\}\. \{SYNC_NOTE\}\.<\/p>/);
  assert.match(panel, /\[check, setCheck\] = useState\(false\)/);
  assert.match(panel, /<input type="checkbox" checked=\{check\}.*\{CHECK_LABEL\}<\/label>/);
  assert.match(panel, /'secrets\.browserImport', \{ ids, check \}[\s\S]*'secrets\.browserExport', \{ id: source\.id, check \}/);
});

test('first run: the saved-passwords card comes after About you and is the last one', () => {
  assert.deepEqual([...CARDS], ['ai', 'about', 'browsers']);
  assert.equal(nextStep('about'), 'browsers');
  assert.equal(nextStep('browsers'), 'done');
  assert.equal(previousStep('browsers'), 'about');
  assert.equal(stepText('browsers'), 'Step 3 of 3');
});

test('Export… copies the address a Chromium browser would drop before it waits for the file', () => {
  const panel = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'settings', 'BrowserImportPanel.tsx'), 'utf8');
  assert.match(panel, /!opensExportPage\(source\.browser\) && await navigator\.clipboard\.writeText\(source\.page!\)[\s\S]*exportInstruction\(source\.browser, copied, \/\^de\\b\/i\.test\(navigator\.language\)\)[\s\S]*'secrets\.browserExport'/);
});

test('the summary line says the logins are checked only when the person ticked the sign-in test', () => {
  const result = { format: 'Chrome', added: 1, updated: 0, unchanged: 0, differing: 0, skipped: 0, failed: 0, reviewer: 'Manager' } as never;
  assert.match(takenLines([result])[0], /Manager now names and describes them\./);
  assert.match(takenLines([result], true)[0], /Manager now names, describes and checks them\./);
});


test('after the import the panel says where the exported file was – or that it is still there', () => {
  assert.equal(fileLine({ path: 'C:\\Users\\probe\\Desktop\\Passwords.csv', kept: false }), 'The exported file was C:\\Users\\probe\\Desktop\\Passwords.csv – Autark imported and deleted it.');
  assert.equal(fileLine({ path: 'a.csv', kept: true }), 'The exported file is still at a.csv – delete it, it holds passwords as plain text.');
  const panel = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'settings', 'BrowserImportPanel.tsx'), 'utf8');
  assert.match(panel, /const \{ outcome, result, file, refused, left, cloud \}[\s\S]*importLine\(result, 'browser', check\)[\s\S]*fileLine\(file\)/);
});

test('a file that was in a cloud folder: every line about it says to empty it there too', () => {
  assert.match(fileLine({ path: 'a.csv', kept: false, cloud: 'OneDrive' }), /imported and deleted it\. It was in OneDrive: also empty the OneDrive recycle bin online\.$/);
  assert.match(fileLine({ path: 'a.csv', kept: false, cloud: 'iCloud' }), /It was in iCloud Drive: also remove it from Recently Deleted on iCloud\.com\.$/);
  assert.match(fileLine({ path: 'a.csv', kept: true, cloud: 'OneDrive' }), /plain text\. It is in OneDrive: after you delete it, also empty the OneDrive recycle bin online\.$/);
  assert.match(leftLine(['a.csv'], 'OneDrive')!, /delete it\. It is in OneDrive: after you delete it, also empty the OneDrive recycle bin online\.$/);
});

test('after two minutes without a file the panel says so and offers the file picker; the chosen file or the named ones are imported and deleted', () => {
  assert.equal(QUIET_MS, 120_000);
  assert.equal(QUIET_LINE, "Can't find the file – choose it.");
  const panel = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'settings', 'BrowserImportPanel.tsx'), 'utf8');
  assert.match(panel, /setTimeout\(\(\) => setQuiet\(true\), QUIET_MS\)/);
  assert.match(panel, /\{waiting && quiet && <p class="browser-line error">\{QUIET_LINE\}<\/p>\}/);
  assert.match(panel, /bridge\?\.files\.pickFolder[\s\S]*pick\('password-file'\)[\s\S]*secrets\.browserCancel/, 'the picker is the native dialog; the wait ends first, then the file is taken');
  assert.match(panel, /rpc\.call\('secrets\.browserTake', \{ \.\.\.\(path \? \{ path \} : \{\}\), check \}\)/);
  assert.match(panel, /rpc\.call\('secrets\.browserLeft'\)/, 'asked when the panel opens: a file an earlier export left behind');
  assert.match(panel, />Import and delete<\/Button>[\s\S]*>Delete<\/Button>/);
  const taken = takenFileLines({ results: [summary({ added: 2, format: 'Chrome' })], files: [{ path: 'D:\\Music\\export.csv', kept: false }], left: ['x.csv'] });
  assert.deepEqual(taken.map((line) => line.tone), ['ok', 'muted', 'error']);
  assert.equal(taken[1].text, 'The exported file was D:\\Music\\export.csv – Autark imported and deleted it.');
  assert.match(taken[2].text, /^A password file is still on this PC, and anyone can read it/);
});

test('a refused file is named once, with why; the other left files keep their line', () => {
  const refused = [{ path: 'big.csv', line: 'Autark could not read big.csv.' }];
  const one = takenFileLines({ results: [summary({ added: 1 })], files: [{ path: 'good.csv', kept: false }], refused, left: ['big.csv'] });
  assert.deepEqual([one.map((line) => line.tone), one[2].text], [['ok', 'muted', 'error'], 'Autark could not read big.csv.']);
  const two = takenFileLines({ results: [], files: [], refused, left: ['big.csv', 'other.csv'] });
  assert.ok(two[1].text.includes('other.csv') && !two[1].text.includes('big.csv'));
});

test('after Delete it the panel says it is gone, or names what is still there', () => {
  assert.deepEqual(deletedLine({ deleted: ['a.csv'], left: [] }), { text: 'Deleted', tone: 'ok' });
  assert.deepEqual(deletedLine({ deleted: ['a.csv'], left: [], cloud: 'OneDrive' }), { text: 'Deleted. It was in OneDrive: also empty the OneDrive recycle bin online.', tone: 'ok' });
  assert.deepEqual(deletedLine({ deleted: [], left: ['b.csv'] }), { text: leftLine(['b.csv']), tone: 'error' });
  const panel = readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'settings', 'BrowserImportPanel.tsx'), 'utf8');
  assert.match(panel, /'secrets\.browserDeleteLeft'[\s\S]*deletedLine/);
});
