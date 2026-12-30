// Which app somebody asks for while they still speak (src/runtime/moonwalk/app-said.ts).
// Owns: which names of a real start menu stand in the words, and what counts as sure. Never: a real model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appBody, appSaid, askable, namedApps } from '../../../src/runtime/moonwalk/app-said.ts';

const APPS = askable(['Editor', 'Google Chrome', 'Google Drive', 'Windows Media Player', 'Paint', 'Python 3.12 Manuals (64-bit)', 'Git Release Notes', 'Uninstall Paint', 'Übersetzer', 'Uhr', ' Paint ', 'X']);

test('what stands beside a program in the start menu is none, and each is there once', () => {
  assert.deepEqual(APPS, ['Editor', 'Google Chrome', 'Google Drive', 'Windows Media Player', 'Paint', 'Übersetzer', 'Uhr', 'X']);
});

test('only an app whose name was said is asked about, the one said last first', () => {
  for (const [words, want] of [
    ['Paint', []], ['open the', []], ['Open Paint', ['Paint']], ['please open chrome', ['Google Chrome']], ['open google', []], ['open the media', []],
    ['open Paint no wait Chrome', ['Google Chrome', 'Paint']], ['mach den übersetzer auf', ['Übersetzer']], ['stell die Uhr', ['Uhr']], ['paint-by-numbers and repainting', ['Paint']], ['repainting the wall', []], ['open x', []],
  ] as [string, string[]][]) assert.deepEqual(namedApps(APPS, words), want, words);
});

test('words that point at the screen name no app, so what they mean stays in front', () => {
  const asked = ['WhatsApp', 'Maps', 'Telegram'];
  for (const words of ['Teile das Bild hier über WhatsApp', 'Share this photo on WhatsApp', 'Copy these and open Maps', 'Schick diesen Link per Telegram', 'Dieses Bild auf WhatsApp']) assert.deepEqual(namedApps(asked, words), [], words);
  for (const words of ['Where is there Diesel, look in Maps', 'Schau in Maps nach Paradies']) assert.deepEqual(namedApps(asked, words), ['Maps'], words);
});

test('an answer counts from nine in ten on, for an app that was asked about', () => {
  const asked = ['Paint', 'Uhr'];
  const answer = (choice: unknown, confidence: unknown) => ({ answers: [{ choice, confidence }] });
  assert.deepEqual(appSaid(answer('1', 0.95), asked), { app: 'Uhr', sure: 0.95 });
  for (const other of [answer('1', 0.89), answer('none', 1), answer('2', 1), answer('0', '1'), {}, null, { answers: {} }]) assert.equal(appSaid(other, asked), undefined);
  assert.deepEqual((appBody('open Paint', asked, 'pc') as { questions: { choices: { value: string }[] }[] }).questions[0]!.choices.map(({ value }) => value), ['0', '1', 'none']);
});
