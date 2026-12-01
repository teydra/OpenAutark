// 01.12.2026: examples in this public repository are invented. A real account's address, and the name in it, stand in
// no tracked file – code, comment, test, fixture, document or file name. The guard knows what it looks for only as
// SHA-256 of its letters, so the words stand nowhere here either: every run of letters a–z (lower case, accents aside),
// and two or three neighbours joined across spaces, dots, hyphens, underscores or plus signs, is hashed and compared.
// Where a test needs an account, invent one (jane.example@example.org).
// Owns: these assertions and the scan of the tracked files. Never: prints what it found (file and line only) or
// changes a file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');

/** SHA-256 of the letters that must stand in no tracked file. */
const GUARDED: ReadonlySet<string> = new Set([
  'd7af28de4d4a16000f7337068bff60c488848c9428578c0824ad509d2393c513',
  '46e6346e8f2733f3063b06a2b0b673ee44236e66d921b80bff156fdd08db9abc',
  '34b2f08bb22211a87134815411f9a55a71fd42aed453af169c39d85db0e7c2d3',
]);
/** Only candidates of this many letters are hashed: a guarded entry has to be within it. */
const MIN_LETTERS = 8;
const MAX_LETTERS = 24;
/** What may stand between two words of one name: "first.second", "first_second", "First - Second". */
const JOINT = /^[ \t._+-]{1,3}$/;

/** The numbers of the lines of `text` on which guarded letters stand. `clean` remembers candidates already cleared. */
function guardedLines(text: string, guarded: ReadonlySet<string>, clean = new Set<string>()): number[] {
  // NULs out: a UTF-16 file reads like any other. An escaped line break in a string is no letter of the next word.
  const plain = text.replaceAll('\0', '').replace(/\\[nrt]/g, ' ').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
  const parts = plain.split(/([^a-z]+)/); // words at the even places, what stands between them at the odd ones
  const found = new Set<number>();
  const isGuarded = (before: string, word: string): boolean => {
    const length = before.length + word.length;
    if (length < MIN_LETTERS || length > MAX_LETTERS) return false;
    const letters = before + word;
    if (clean.has(letters)) return false;
    if (guarded.has(hash('sha256', letters, 'hex'))) return true;
    clean.add(letters);
    return false;
  };
  // the word before, and the two before as one – each only while joints hold them to the next word
  let one = '';
  let two = '';
  for (let at = 0; at < parts.length; at += 2) {
    const word = parts[at];
    if (one && !JOINT.test(parts[at - 1])) one = two = '';
    if (isGuarded('', word) || (one && isGuarded(one, word)) || (two && isGuarded(two, word))) {
      found.add(parts.slice(0, at).join('').split('\n').length);
    }
    two = one && one + word;
    one = word;
  }
  return [...found];
}

test('the guard finds a name part in every written form, here with an invented one', () => {
  const invented = new Set(['werkstatt', 'werkstattmuster', 'musterwerkstatt'].map((letters) => hash('sha256', letters, 'hex')));
  const found = (text: string) => guardedLines(text, invented);
  assert.deepEqual(found('write to werkstattmuster@example.com'), [1], 'in an address');
  assert.deepEqual(found('Werkstatt.Muster@example.com'), [1], 'with a dot in the address');
  assert.deepEqual(found('a line\nowner: "Muster Werkstatt." stood there'), [2], 'spoken, as two words');
  assert.deepEqual(found('MusterWerkstatt'), [1], 'as one word');
  assert.deepEqual(found('muster_werk-statt'), [1], 'split by joints');
  assert.deepEqual(found('Wérkstatt'), [1], 'accents aside');
  assert.deepEqual(found("'one\\nWerkstatt'"), [1], 'after an escaped line break');
  assert.deepEqual(found([...'Werkstatt'].join('\0')), [1], 'in UTF-16');
  assert.deepEqual(found('Muster Wien, jane.example@example.org, Werk, statt, Werk/statt'), [], 'other words are not it');
});

test('no tracked file or file name holds a guarded account address or name', { skip: !existsSync(path.join(repo, '.git')) && 'no git checkout: nothing is tracked here' }, () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  assert.ok(tracked.includes('apps/desktop/package.json'), 'the list of tracked files is this repository\'s');
  const clean = new Set<string>();
  const found: string[] = [];
  tracked.forEach((file, index) => {
    if (guardedLines(file, GUARDED, clean).length) found.push(`the name of tracked file number ${index + 1}`);
    const full = path.join(repo, file);
    if (!existsSync(full) || !lstatSync(full).isFile()) return; // deleted in the work tree, a link or a submodule
    for (const line of guardedLines(readFileSync(full, 'utf8'), GUARDED, clean)) found.push(`${file}:${line}`);
  });
  assert.deepEqual(found, [], 'a real account stands here – use an invented name or an example.com address instead');
});
