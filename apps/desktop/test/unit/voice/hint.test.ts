// 08.12.2026 (owner: a dictation and a call line that were only "Muster Lernraum." – the Google name of the plan login
// lernraummuster@…): a transcript whose words only spell an account term counts as no speech (shared/voice/hint.ts
// isOnlyAccountName), and the calls read it through call-row.ts onlyAccountName.
// Owns: these assertions. Never: real accounts, recognizers or calls.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountTerms, fillTerms, isOnlyAccountName, withoutAccountFill, withoutAccounts } from '../../../src/shared/voice/hint.ts';
import { vocabularyPrompt } from '../../../src/shared/voice/vocabulary.ts';
import { heardWords, onlyAccountName } from '../../../src/runtime/calls/call-row.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const terms = accountTerms([{ label: 'Codex', email: 'lernraummuster@example.com' }, { label: 'Claude Code', email: 'jo@example.org' }]);

test('a transcript that only spells an account term, in any order and case, is only an account name', () => {
  for (const text of ['Muster Lernraum.', 'lernraum muster', 'Lernraum-Muster!', 'LernraumMuster', 'Codex.', 'claude code', 'Code Claude?']) {
    assert.equal(isOnlyAccountName(text, terms), true, text);
  }
});

test('real speech, a part of the name or no terms is not', () => {
  for (const text of ['', '  ', 'Lernraum.', 'Muster', 'Ich war bei Muster Lernraum.', 'Muster Lernraum heute', 'Codex, bitte', 'jo']) {
    assert.equal(isOnlyAccountName(text, terms), false, text);
  }
  assert.equal(isOnlyAccountName('Muster Lernraum.'), false, 'no accounts, nothing to match');
  assert.equal(isOnlyAccountName('Muster Lernraum.', ['jo']), false, 'a term shorter than 4 letters never matches');
});

test('the login name before or after real words goes: the dictation writes it for a pause (26.12.2026)', () => {
  const rest = 'Und diese Liste bitte.';
  for (const text of [`Muster Lernraum. ${rest}`, `${rest} Muster Lernraum.`, `Muster Lernraum.\n${rest}`, `Lernraum Muster. ${rest} Muster Lernraum. Muster Lernraum.`]) {
    assert.equal(withoutAccountFill(text, terms), rest, text);
  }
  assert.equal(withoutAccountFill('Muster Lernraum. Muster Lernraum.', terms), '');
});

test('the name the person means stays, and nothing else changes', () => {
  for (const text of [
    'Schick das an Muster Lernraum.', 'Muster Lernraum heute nicht.', 'Muster Lernraum?', 'Ist das fertig? Muster Lernraum. Dann weiter.',
    'Wir fragen Dr. Muster Lernraum.', 'Mein Name ist:\nMuster Lernraum', 'Viele Grüße,\nMuster Lernraum', 'Codex. Mach das.', 'Muster. Und weiter.', '  Hallo Welt.  ', '', 'Lernraummuster.',
  ]) assert.equal(withoutAccountFill(text, terms), text, text);
  assert.equal(withoutAccountFill('Muster Lernraum. Hallo.'), 'Muster Lernraum. Hallo.', 'no accounts, nothing to match');
  for (const last of ['Ja.', 'Schreib das in den Chat.', 'Das ist nur ein Test.']) assert.equal(withoutAccountFill(`${last} Muster Lernraum.`, terms), last, last);
  assert.equal(withoutAccountFill(`${'.'.repeat(100_000)}x`, terms).length, 100_001, 'a long run of marks costs no time');
  const signedIn = fillTerms([{ label: 'Claude Code', email: 'lernraummuster@example.com' } as { email: string }, { email: 'jo@example.org' }]);
  for (const text of ['Welches Programm? Claude Code.', 'Claude Code. Das nehmen wir.']) assert.equal(withoutAccountFill(text, signedIn), text, `${text}: a product name stays`);
});

test('a hint never keeps part of an account label, and a learned phrase holding one stays out whole', () => {
  const nora = accountTerms([{ email: 'nora@example.org', label: 'Nora Feld' }]);
  for (const order of [nora, [...nora].reverse()]) {
    assert.equal(withoutAccounts('Ask Nora Feld tomorrow.', order), 'Ask tomorrow.');
    assert.equal(withoutAccounts('Ask Nora tomorrow.', order), 'Ask tomorrow.');
  }
  assert.equal(withoutAccounts('Ask Feld tomorrow.', nora), 'Ask Feld tomorrow.', 'Feld alone is no account term');
  assert.equal(vocabularyPrompt(['Autark', 'Project Nora Feld'], 800, nora), 'Autark');
  assert.equal(vocabularyPrompt(['Autark', 'Nora Feld'], 800, nora), 'Autark');
  assert.equal(vocabularyPrompt(['Autark', 'Noranda', 'Feldspar'], 800, nora), 'Feldspar, Noranda, Autark');
});

test('the calls read the accounts here; a list that cannot be read drops nothing', () => {
  const services = (list: () => unknown[]) => ({ accounts: { list } }) as unknown as RuntimeServices;
  assert.equal(onlyAccountName(services(() => [{ label: 'Codex', email: 'lernraummuster@example.com' }]), 'Muster Lernraum.'), true);
  assert.equal(onlyAccountName(services(() => { throw new Error('closed'); }), 'Muster Lernraum.'), false);
  const signedIn = services(() => [{ label: 'Codex', email: 'lernraummuster@example.com' }]);
  assert.equal(heardWords(signedIn, 'Muster Lernraum. Ruf mich an.'), 'Ruf mich an.');
  assert.equal(heardWords(signedIn, 'Muster Lernraum.'), undefined);
  assert.equal(heardWords(signedIn, 'Ruf mich an.'), 'Ruf mich an.');
});
