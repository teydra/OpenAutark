// 18.11.2026 (Mika, window check of the installed build) and 10.12.2026 (Sara, first setup as an older user): a chat whose
// newest line was a question showed the raw word "[choice]" in the chat list. previewText reads an ask block as what it
// asks, whatever its type; any other block stays a bracketed label.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewText } from '../../../src/shared/text/chat-names.ts';

const block = (json: string) => `\`\`\`ui\n${json}\n\`\`\``;
const line = (json: object) => previewText(block(JSON.stringify(json)));

test('a long question – the first setup\'s own – reads as the question, cut like any preview, never as its type', () => {
  const question = 'Soll ich die in deinem Browser gespeicherten Passwörter übernehmen? Sie landen ungelesen im Geheimnis-Katalog, und ich kann mich damit für dich auf Websites anmelden.';
  const out = line({ type: 'choice', question, options: ['Ja', 'Nein'] });
  assert.ok(out.startsWith('Soll ich die in deinem Browser gespeicherten Passwörter übernehmen?'), out);
  assert.ok(out.length <= 120 && out.endsWith('…'), out);
});

test('every ask type reads as what it asks; the title wins over the question', () => {
  assert.equal(line({ type: 'choice', question: 'Install local.2 at 13:30?', options: ['Yes', 'No'] }), 'Install local.2 at 13:30?');
  assert.equal(line({ type: 'choice', title: 'Window', question: 'Which one?', options: ['a'] }), 'Window');
  assert.equal(line({ type: 'yes_no', action: 'Send the invoice today?' }), 'Send the invoice today?');
  assert.equal(line({ type: 'confirm', instructions: 'Press the button on your router.' }), 'Press the button on your router.');
  assert.equal(line({ type: 'form', fields: [{ name: 'street', label: 'Your street' }] }), 'Your street');
  assert.equal(line({ type: 'form', title: 'Account', fields: [{ name: 'a', label: 'A' }] }), 'Account');
  assert.equal(line({ type: 'checklist', items: ['Bring your passport', 'Bring a photo'] }), 'Bring your passport');
  assert.equal(line({ type: 'upload', label: 'A photo of the bill' }), 'A photo of the bill');
  assert.equal(line({ type: 'timer', label: 'Take the pills', duration: '1h' }), 'Take the pills');
  assert.equal(line({ type: 'record', mode: 'audio' }), 'Recording');
  assert.equal(line({ type: 'review', src: 'a.png' }), 'Please take a look');
  assert.equal(line({ type: 'review', src: 'a.png', question: 'Does the photo look right?' }), 'Does the photo look right?');
});

test('an ask that is broken or half written still shows its question, else "A question"', () => {
  assert.equal(previewText(block('{"type":"choice","question":"Which day?"')), 'Which day?');
  assert.equal(previewText(block('{"type":"choice","options":["a","b"]}')), 'A question');
  assert.equal(previewText(block('{"type":"choice","question":"Say \\"yes\\" or no","options":["a"]}')), 'Say "yes" or no');
  assert.ok(previewText(block(`{"type":"choice","question":"${'long '.repeat(80)}","options":["a"]}`)).length <= 120);
});

test('only real markup goes: an operator, a filename, a tilde price and a backslash escape stay', () => {
  assert.equal(previewText('Total: 5 * 3 = 15'), 'Total: 5 * 3 = 15');
  assert.equal(previewText('2 * 3 * 4'), '2 * 3 * 4');
  assert.equal(previewText('see my_file_name.txt'), 'see my_file_name.txt');
  assert.equal(previewText('about ~$5 and ~~old~~ new'), 'about ~$5 and old new');
  assert.equal(previewText('real **bold**, *it*, _em_ and `code`'), 'real bold, it, em and code');
  assert.equal(previewText('- **Read** it'), 'Read it');
  assert.equal(previewText('Use \\* for all files'), 'Use \\* for all files');
  assert.equal(previewText('\\*not bold\\* and \\\\ and \\_x\\_'), '\\*not bold\\* and \\\\ and \\_x\\_');
});

test('the line is chosen and cut by its visible words: an image alone is no line, a link is its label', () => {
  assert.equal(previewText('![chart](chart.png)\nDo not ship yet.'), 'Do not ship yet.');
  assert.equal(previewText('![chart](chart.png) Caption'), 'Caption');
  assert.equal(previewText('![chart](chart.png)', [{ name: 'chart.png' }]), 'chart.png');
  assert.equal(previewText(`[Plan](https://example.test/${'x'.repeat(140)}) rejected`), 'Plan rejected');
  assert.equal(previewText(`[A](https://e.test/${'y'.repeat(140)}) and [B](https://e.test/${'z'.repeat(140)}) done`), 'A and B done');
  assert.equal(previewText('\\[18:21](x) ok'), '\\[18:21](x) ok');
  const label = 'L'.repeat(200);
  assert.equal(previewText(`[${label}](https://e.test/) end`).length, 120);
});

test('a mini app the person has to use reads as its title; other blocks stay bracketed labels', () => {
  assert.equal(previewText('```app title="Pick a seat" todo=true\n<p></p>\n```'), 'Pick a seat');
  assert.equal(previewText('```app title="Calculator"\n<p></p>\n```'), '[Calculator]');
  assert.equal(line({ type: 'chart', title: 'Sales', kind: 'bar', data: [{ a: 1 }], x: 'a', y: 'a' }), '[Sales]');
  assert.equal(line({ type: 'chart', kind: 'bar', data: [{ a: 1 }], x: 'a', y: 'a' }), '[chart]');
});
