// 0.3.19, the masked engine shell (tools/builtin/shell-output.ts ShellOutput): a command's output is kept whole per pipe up to its
// budget and masked only as a whole – beyond it its start and its end, each masked whole and cut by a margin at the inner
// edge, so no part of a value the cut split in two shows. Ported from the
// reviewed draft's fixture tests (managed-shell-private-integration/fixture-tests/shell-output.test.mjs), unchanged in substance.
// Owns: these assertions only. Never: a real key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EDGE, MARGIN, openKey, ShellOutput, WITHHELD } from '../../../src/runtime/tools/builtin/shell-output.ts';

const value = 'synthetic-catalog-test-value-not-a-key';
const marked = (text: string) => text.replaceAll(value, 'secret://fixture');

test('a value split across two reads at the visible cap is masked before the cap', () => {
  const capture = new ShellOutput();
  capture.append('x'.repeat(65520) + value.slice(0, 22));
  capture.append(value.slice(22) + '\n');
  const shown = capture.view(true, marked);
  assert.ok(shown.includes('secret://fixture'));
  assert.ok(!shown.includes(value.slice(0, 17)));
  assert.match(shown, /\n… \[output capped\] …\n/);
  assert.ok(shown.endsWith('secret://fixture\n'), 'the end stays visible');
});

test('unfinished or a failing redactor cannot release a raw prefix, also over budget', () => {
  const capture = new ShellOutput();
  capture.append(value.slice(0, 22));
  assert.equal(capture.view(false, marked), WITHHELD);
  assert.equal(capture.view(true, () => { throw new Error('fixture redactor failed'); }), WITHHELD);
  capture.append('x'.repeat(1024 * 1024));
  assert.equal(capture.view(false, marked), WITHHELD);
  assert.equal(capture.view(true, () => { throw new Error('fixture redactor failed'); }), WITHHELD);
});

// 0.3.19 (Noah's review 24.11.2026): over budget a pipe keeps its start and its end – a long build log's error is at the end –
// each masked whole, and the inner edges cut by the margin, so a value the cut split in two never shows in part.
test('the margin outlasts the longest spelling of the longest stored value (URL-encoded, 4096 three-byte characters)', () => {
  const longest = '€'.repeat(4096); // MAX_FIELD_VALUE characters of 3 UTF-8 bytes each
  assert.equal(encodeURIComponent(longest).length, 36_864);
  assert.ok(MARGIN > encodeURIComponent(longest).length);
  assert.ok(MARGIN > Buffer.from(longest).toString('hex').length && MARGIN > Buffer.from(longest).toString('base64').length);
});

// A visible cut never leaves half of a surrogate pair: no valid UTF-8, a strict provider could refuse the text (Noah, 24.11.).
const halfPair = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
test('over budget and over the visible cap: every cut keeps whole characters', () => {
  const pairs = (n: number) => '😀'.repeat(n);
  const capture = new ShellOutput();
  capture.append('x' + pairs(400 * 1024) + 'y'); // odd offsets: each cut would otherwise fall inside a pair
  const shown = capture.view(true, (text) => text);
  assert.match(shown, /\[output too long/);
  assert.ok(!halfPair.test(shown), 'no half pair at the cuts of start and end');
  const capped = ShellOutput.cap('x' + pairs(40 * 1024) + 'y');
  assert.match(capped, /\[output capped\]/);
  assert.ok(!halfPair.test(capped), 'no half pair at the visible cap');
  assert.ok(capped.startsWith('x😀') && capped.endsWith('😀y'));
});

test('over budget: the start and the end remain, masked, with the middle left out', () => {
  const capture = new ShellOutput();
  capture.append('START ' + value + '\n');
  for (let i = 0; i < 20; i++) capture.append('log line ' + 'x'.repeat(64 * 1024) + '\n');
  capture.append('ERROR: build failed with ' + value + '\n');
  const shown = capture.view(true, marked);
  assert.ok(shown.startsWith('START secret://fixture\n'), 'the start, masked');
  assert.ok(shown.endsWith('ERROR: build failed with secret://fixture\n'), 'the end with the error, masked');
  assert.match(shown, /\[output too long: \d+ characters, the middle left out\]/);
  assert.ok(!shown.includes(value), 'no raw value');
  assert.ok(shown.length < 70 * 1024, 'within the visible cap');
});

test('over budget: a value cut at the inner edge of the start or of the end never shows in part', () => {
  const atHead = new ShellOutput();
  atHead.append('a'.repeat(EDGE - 11) + value + 'b'.repeat(600 * 1024)); // the start ends 11 characters into the value
  const head = atHead.view(true, marked);
  assert.ok(!head.includes(value.slice(0, 11)) && !head.includes(value.slice(-12)), 'neither part of the value');
  const atTail = new ShellOutput();
  atTail.append('c'.repeat(600 * 1024));
  atTail.append(value + 'd'.repeat(EDGE - 12)); // the end begins 12 characters before the value's end
  const tail = atTail.view(true, marked);
  assert.ok(!tail.includes(value.slice(-12)) && !tail.includes(value.slice(0, 11)), 'neither part of the value');
  assert.ok(tail.endsWith('d'.repeat(EDGE - 12 - MARGIN)), 'the end after the margin');
});

test('over budget: the margin holds where masking shortened a side, so the cut part would come close', () => {
  const short = (text: string) => text.replaceAll(value, '#'); // each whole value becomes one character
  const whole = Math.floor((EDGE - 11) / value.length);
  const atHead = new ShellOutput();
  atHead.append('a'.repeat(EDGE - 11 - whole * value.length) + value.repeat(whole) + value + 'b'.repeat(600 * 1024));
  const head = atHead.view(true, short);
  assert.ok(!head.includes(value.slice(0, 11)), 'not the start of the cut value');
  const atTail = new ShellOutput();
  atTail.append('c'.repeat(600 * 1024));
  atTail.append(value + value.repeat(whole) + 'd'.repeat(EDGE - 12 - whole * value.length));
  const tail = atTail.view(true, short);
  assert.ok(!tail.includes(value.slice(-12)), 'not the end of the cut value');
  assert.match(tail, /\[output too long: \d+ characters, the middle left out\]/);
});

test('over budget: the end is the newest output, however small the reads', () => {
  const capture = new ShellOutput();
  capture.append('y'.repeat(600 * 1024));
  for (let i = 0; i < 50_000; i++) capture.append(`line ${i}\n`);
  const shown = capture.view(true, (text) => text);
  assert.ok(shown.endsWith('line 49999\n'));
  assert.ok(shown.includes('line 49000\n'), 'the end holds the last lines');
});

// 6.1.14: the end of a silent command shows, but silence does not prove its last word whole – a program that writes in blocks
// keeps the rest of it to itself.
test('at rest: a question or a prompt shows to its end; a last word or a private key that may be half does not', () => {
  const rest = (text: string, line = false) => { const capture = new ShellOutput(); capture.append(text); return capture.atRest(marked, line); };
  for (const end of ['Overwrite? (y/n) ', 'Overwrite? (y/n)', 'Continue [Y/n]', 'Password:', 'node>', 'all done\n', '100 %\n...', `Use ${value}`]) assert.equal(rest(`one\n${end}`), marked(`one\n${end}`));
  const half = value.slice(0, 22);
  assert.equal(rest(`one\nUse ${half}`), 'one\nUse \n… [its last 22 characters not shown: they may be part of a secret]');
  assert.equal(rest('one\ntwo? (y/n)', true), 'two? (y/n)');
  assert.equal(rest(`one\nUse ${half}`, true), 'Use \n… [its last 22 characters not shown: they may be part of a secret]');
  const pem = `${['-----BEGIN', 'PRIVATE KEY-----'].join(' ')}\n${'QUJD\n'.repeat(3)}`;
  assert.match(rest(`one\n${pem}`)!, /^one\n\n… \[its last \d+ characters not shown/);
  assert.equal(rest(''), '');
  const failing = new ShellOutput();
  failing.append('Overwrite? ');
  assert.equal(failing.atRest(() => { throw new Error('fixture redactor failed'); }), null);
});

test('a private key without its last line stays out however long it is, also cut in its first or last line; what only names one does not', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `QUJD${index}`.padEnd(64, 'x')).join('\n');
  for (const begin of ['-----BEGIN PRIVATE KEY-----\n', '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-256-CBC,00\n\n', '-----BEGIN PGP PRIVATE KEY BLOCK-----\nComment: my own key, not in use\n\n']) {
    for (const count of [3, 240, 400, 4_000]) {
      for (const last of ['', '\n', '\n-----EN', '\n-----END PRIVATE KEY----']) {
        const key = `${begin}${lines(count)}${last}`;
        assert.equal(openKey(`step 1\n${key}`), key.length, `${begin}${count} lines, then ${JSON.stringify(last)}`);
      }
      const capture = new ShellOutput();
      capture.append(`${'step 1\n'.repeat(100)}${begin}${lines(count)}\n`); // more than stopped cuts anyway
      for (const shown of [capture.atRest((text) => text)!, capture.stopped((text) => text)!]) {
        assert.ok(shown.startsWith('step 1\n'));
        assert.doesNotMatch(shown, /QUJD/);
      }
    }
    assert.equal(openKey(`${begin}${lines(3)}\n-----END PRIVATE KEY-----`), 0);
    assert.equal(openKey(`${begin}${'a line of a manual\n'.repeat(1_000)}`), 0);
  }
  for (const [text, open] of [['-----BEGIN PRIVATE KEY-', 23], ['-----BEGIN PRIVATE KEY- no', 0], ['-----BEGIN CERTIFICATE-', 0]] as const) assert.equal(openKey(text), open, text);
});

test('a mask that fails leaves the next part of a log without what stood before it, and ends nothing', () => {
  const capture = new ShellOutput();
  capture.append('PIN:\n');
  assert.equal(capture.lead(0, () => { throw new Error('fixture mask failed'); }), '');
});

test('at rest over budget: the margin at the inner edge holds, and the end shows', () => {
  const capture = new ShellOutput();
  capture.append('c'.repeat(600 * 1024));
  const end = ' Overwrite? (y/n)';
  capture.append(value + 'd'.repeat(EDGE - 12 - end.length) + end); // the end begins 12 characters before the value's end
  const shown = capture.atRest(marked)!;
  assert.ok(shown.endsWith(`d${end}`));
  assert.ok(!shown.includes(value.slice(-12)) && !shown.includes(value.slice(0, 11)), 'neither part of the value');
});

test('at rest: a very long last word takes no time', () => {
  const capture = new ShellOutput();
  capture.append('x'.repeat(500 * 1024));
  const begun = performance.now();
  capture.atRest((text) => text);
  assert.ok(performance.now() - begun < 1_000);
});
