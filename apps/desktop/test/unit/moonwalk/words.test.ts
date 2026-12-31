// Moonwalk's words: every command the standing text tells the model can be read, what changed on a page, and one meaning per address.
// Owns: parse, changes, bare, un, web and address. Never: running a command.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RULES } from '../../../src/runtime/moonwalk/rules.ts';
import { inGerman, address, bare, changes, parse, un, web } from '../../../src/runtime/moonwalk/words.ts';

test('the lines of the model as commands', () => {
  for (const [line, want] of [
    ['923', { do: 'press', n: 923 }], ['pick 923', { do: 'press', n: 923 }], ['k 923', { do: 'press', n: 923 }], ['923 Edit', { do: 'press', n: 923, tail: 'Edit' }],
    ['!923 "delete the draft"', { do: 'press', n: 923, final: 'delete the draft' }], ['! 923', { do: 'press', n: 923, final: '' }],
    ['? "Which of the two?"', { do: 'ask', text: 'Which of the two?' }],
    ['t 923 "a \\"b\\"\\nc"', { do: 'type', n: 923, text: 'a "b"\nc', enter: false }],
    ['s 923 "Graz"', { do: 'type', n: 923, text: 'Graz', enter: true }], ['a 923 "x"', { do: 'add', n: 923, text: 'x', enter: false }],
    ['c 923 "old" "new"', { do: 'change', n: 923, old: 'old', text: 'new' }],
    ['p 923 @name.user', { do: 'secret', n: 923, ref: '@name.user' }], ['p 923 "name.password"', { do: 'secret', n: 923, ref: '@name.password' }],
    ['w "x"', { do: 'write', text: 'x' }], ['k ctrl+s', { do: 'key', keys: 'ctrl+s' }], ['!k enter "send it"', { do: 'key', keys: 'enter', final: 'send it' }],
    ['o 923', { do: 'double', n: 923 }], ['r 923', { do: 'right', n: 923 }], ['h 923', { do: 'hover', n: 923 }],
    ['d 923 941', { do: 'drag', n: 923, to: 941, side: undefined }], ['d 923 before 941', { do: 'drag', n: 923, to: 941, side: 'before' }],
    ['m circle 270,600 80', { do: 'touch', text: 'circle 270,600 80' }], ['m "10,50 40,20"', { do: 'touch', text: '10,50 40,20' }],
    ['z', { do: 'wait' }], ['z 300', { do: 'wait', ms: 300 }], ['i', { do: 'picture' }], ['e', { do: 'full' }],
    ['f 923 "a.pdf"', { do: 'upload', n: 923, text: 'a.pdf' }], ['v 923', { do: 'scroll', n: 923 }], ['v', { do: 'scroll' }],
    ['l "words"', { do: 'lines', text: 'words' }], ['b', { do: 'back' }], ['u "/a"', { do: 'address', text: '/a' }], ['u shop.example', { do: 'address', text: 'shop.example' }],
    ['= "Done." "Total 38.00"', { do: 'done', text: 'Done.', shown: 'Total 38.00' }], ['= "It is "blue" now"', { do: 'done', text: 'It is "blue" now', shown: '' }],
    ['x "why"', { do: 'stop', text: 'why', shown: '' }],
  ] as const) assert.deepEqual(parse(line), want, line);
});

test('a line that is no command is none, never the nearest one', () => {
  for (const line of ['', 'I press 923', 't 923', 't 923 "open', 'k ctrl+s "why"', 'o 923 "why"', 'd 923', 'g 923 circle', 'm', 'i 923', '12', '92345', 'z soon', 'p 923 name']) {
    assert.equal(parse(line), null, line);
  }
});

test('every command of the standing text can be read', () => {
  const table = RULES.split('\n\n')[1].split('\n').map((l) => l.split(/ {3}/)[0]);
  assert.ok(table.length >= 20);
  for (const line of table) assert.ok(parse(line), line);
});

test('what changed between two looks', () => {
  const page = (...lines: string[]) => ({ lines });
  const ten = 'abcdefghij'.split('');
  assert.equal(changes(page(...ten), page(...ten)), null);
  assert.equal(changes(page(...ten), page(...ten.slice(0, 9), 'k')), '- j\n+ k');
  assert.equal(changes(page(...ten), page('x', 'y', 'z')), '', 'so much that the whole page is shorter');
  assert.equal(changes(page(...ten), page('a', 'c', 'b', ...ten.slice(3))), 'In a new order now:\nc\nb');
});

test('words without numbers, brackets and quotes', () => {
  assert.equal(bare('[923 Edit] | [field 924 Name] “Ben”  #2'), 'edit name ben 2');
  assert.equal(un('a\\nb\\"c\\\\'), 'a\nb"c\\');
  assert.equal(un(undefined), '');
  // A path as a person writes it, and the same one escaped.
  assert.equal(un('C:\\notes\\new list.txt'), 'C:\\notes\\new list.txt');
  assert.equal(un('C:\\\\notes\\\\new list.txt'), 'C:\\notes\\new list.txt');
  assert.equal(un('\\\\server\\notes'), '\\\\server\\notes');
  assert.equal(un('see C:\\nBen'), 'see C:\nBen');
});

test('an address has one meaning for the check and for the browser', () => {
  assert.equal(web('shop.example'), 'https://shop.example');
  assert.equal(web('localhost:3000/x'), 'http://localhost:3000/x');
  const here = 'https://shop.example/a/b';
  for (const [typed, from, want] of [
    ['shop.example', '', 'https://shop.example/'], ['/c', here, 'https://shop.example/c'], ['/c', '', null], ['?q=1', here, 'https://shop.example/a/b?q=1'],
    ['//other.example/x', here, 'https://other.example/x'], ['\\\\other.example', here, 'https://other.example/'], ['sh\nop.example', '', 'https://shop.example/'],
    ['shop.example/x', 'http://shop.example/', 'http://shop.example/x'], ['javascript:alert(1)', here, null], ['file:///c:/x', here, null],
    ['about:blank', here, null], ['', here, null], [null, null, null],
  ] as const) assert.equal(address(typed, from), want, String(typed));
});

test('an order is taken for German only by a word no other language has', () => {
  for (const order of ['Wähle die große Größe und klicke auf Speichern', 'Schreib Tom, dass ich mit dem Zug komme', 'Öffne bitte den Kalender', 'Geh zu den Einstellungen', 'Lies mir den Text vor',
    'Such den Film mit Tom Hanks', 'Kauf das Buch mit dem roten Einband', 'Spiel das Lied von Adele', 'Lad den Film herunter']) assert.equal(inGerman(order), true, order);
  for (const order of ['Choose the large size and click Save', 'Write to Tom that the die is cast', 'Open the mail from Müller im Büro', 'Speichern', 'Find the last speech of Ursula von der Leyen', 'Send den til dem i morgen', 'Skicka den till dem', 'Lad den ligge hos dem', 'Stuur de foto naar Jan van den Berg']) assert.equal(inGerman(order), false, order);
});
