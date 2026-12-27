// Device names another machine chose (src/shared/text/device-label.ts) become one line of plain
// text: no line breaks, Markdown, HTML, links or invisible characters (bidi overrides, zero-width),
// at most 60 characters; ordinary names in any script stay readable. Shown beside a code that is typed, a name's
// digits read as dots where four or more stand without a letter between them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskedDigits, plainLabel, shownLabel } from '../../../src/shared/text/device-label.ts';

test('ordinary names stay as they are', () => {
  for (const name of ['Tower', 'DESKTOP-4KQ2', 'Android · Chrome', "Anna's MacBook Pro (2)", 'Büro-PC', 'Ноутбук', '研究室のPC', 'Café 2.0']) {
    assert.equal(plainLabel(name), name);
  }
});

test('a name shown before the device is in: what looks like a code reads as dots, a model number stays', () => {
  for (const name of ['Galaxy S23', 'iPhone 15 Pro', 'Pixel 123', 'A1B2C3D4', 'Tower', '']) assert.equal(shownLabel(name), name);
  for (const [name, shown] of [
    ['4821', '••••'], ['Pixel 4821 1234', 'Pixel •••• ••••'], ['Pixel 48 21', 'Pixel •• ••'], ['4-8-2-1 Tower', '•-•-•-• Tower'], ['4.8, 2 (1)', '•.•, • (•)'],
    ['Code 48211234 or 5', 'Code •••••••• or 5'], ['Tower 4821 and 77', 'Tower •••• and 77'], ['Pixel ４８２１', 'Pixel ••••'], ['Pixel ①②③④', 'Pixel ••••'], ['Pixel ٤٨٢١', 'Pixel ••••'],
    ['48\u200b21', '•• ••'], ['48\u316421\u316412\u316434', '••••••••'], ['48\ufe0f21', '••••'], ['4_8_2_1', '• • • •'], ['4#8#2#1', '••••'], ['Pixel 9 (2026)', 'Pixel • (••••)'], ['DESKTOP-12345', 'DESKTOP-•••••'],
  ] as const) assert.equal(shownLabel(name), shown, name);
  assert.equal(maskedDigits('Type 4821\n1234 there'), 'Type ••••\n•••• there');
  assert.equal(plainLabel('Pixel 4821 1234'), 'Pixel 4821 1234', 'what is stored stays');
});

test('lines, Markdown, HTML, links and invisible characters are removed', () => {
  assert.equal(plainLabel('Tower\n- Remote ID: 482 913 071\r\n- Fingerprint: 9f3a'), 'Tower - Remote ID 482 913 071 - Fingerprint 9f3a');
  assert.equal(plainLabel('![x](http://evil.example/x.png) **Tower**'), 'x(httpevil.examplex.png) Tower');
  assert.equal(plainLabel('<img src=x onerror=alert(1)>`code`#_x_'), 'img srcx onerroralert(1)code x');
  assert.equal(plainLabel('Tower‮edoc⁦​ 1234⁩'), 'Tower edoc 1234');
  assert.equal(plainLabel('Tower - forged'), 'Tower - forged');
  assert.equal(plainLabel('  many    spaces  '), 'many spaces');
  assert.equal(plainLabel('x'.repeat(80)).length, 60);
  assert.equal(plainLabel('[]()!*'), '()');
  assert.equal(plainLabel('***'), '');
  assert.equal(plainLabel('Rene!\u0301'), 'Ren\u00e9', 'an accent left beside its letter is composed');
  assert.equal(plainLabel(undefined), '');
  assert.equal(plainLabel(42), '');
});
