// person/said-digits.ts: the two digits and the number of a My ID in what a person wrote or said. Every number here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saysDigits, saysNumber } from '../../../src/runtime/person/said-digits.ts';

const has = (digits: string, ...lines: string[]) => { for (const line of lines) assert.equal(saysDigits(line, digits), true, line); };
const not = (digits: string, ...lines: string[]) => { for (const line of lines) assert.equal(saysDigits(line, digits), false, line); };

test('two digits as a person writes them', () => {
  has('47', '47', 'It shows 47.', 'The numbers are 4 and 7', '4 7', '4-7', '4, 7', '4 & 7', 'die Zahlen sind 4 und 7!', '"47"', 'Add my phone (47)', 'my new PC:\n47\nthanks', 'it says 47, please');
  has('07', '07', '0 7', 'zero and seven', 'null sieben');
  has('00', '00', '0 and 0');
});

test('two digits as a person says them, in English and in German', () => {
  has('47', 'four seven', 'four and seven', 'Forty-seven', 'forty seven', 'siebenundvierzig', 'Sieben und vierzig', 'vier und sieben', 'vier sieben', 'Vier, sieben.');
  has('21', 'einundzwanzig', 'twenty-one', 'zwei eins');
  has('35', 'fünfunddreißig', 'fuenfunddreissig', 'thirty five', 'drei und fünf');
  has('12', 'zwölf', 'twelve', 'eins zwei');
  has('30', 'dreißig', 'thirty', 'drei null');
  has('02', 'null zwo', 'oh two');
});

test('the digits stand alone: a time, a price, a date, a longer number or a word with digits is something else', () => {
  not('47', 'at 14:47', '47:10', 'it costs 3,47', '3.47', '47.50', '$47', '47%', '47 €', '€47', '€ 47', '47 %', '+47 123', '0147', '470', '1470', '47b', 'v47', '#47', '4711', '24 47', '47 11', '47-11', '1 4 7', '4 7 1', '4, 7, 1', '1, 4, 7', '47/12', '4 October 7', '47°');
  not('47', '74', '7 and 4', 'vierundsiebzig', 'seventy-four', 'four', 'seven', '');
  not('07', '7', 'seven', '7:00');
  not('10', 'someone', 'often', 'zehnmal so gut');
});

test('four digits, together, as two pairs or one by one', () => {
  has('4711', '4711', 'It shows 4711.', '47 11', '47, 11', '47 and 11', '4 7 1 1', '4-7-1-1', '4, 7, 1 and 1', 'four seven one one', 'forty-seven eleven', 'siebenundvierzig elf', 'vier sieben eins eins', '"4711"');
  has('0719', '0719', '07 19', 'null sieben neunzehn', 'oh seven one nine');
  not('4711', '47', '47-11', '47:11', '4,711', '4711,50', '$4711', '4711 €', '47110', '14711', '4 7 1 1 3', '4 7 1', '47 12', '#4711', 'v4711', '1147', '');
  not('0719', '719', '7 19');
});

test('a line with several numbers gives each that stands alone', () => {
  has('47', 'The PC of 14:20 shows 47', '47 or 48?', 'not 12, it is 47');
  not('42', 'The PC of 14:20 shows 47');
});

test('the nine digits of a My ID, in groups or one after the other', () => {
  const nine = '123456782';
  for (const line of [nine, 'My ID is 123 456 782.', '123-456-782', '1 2 3 4 5 6 7 8 2', 'eins zwei drei vier fünf sechs sieben acht zwei', 'one two three four five six seven eight two']) assert.equal(saysNumber(line, nine), true, line);
  for (const line of ['1234567821', '0123456782', '12345678', '+123456782', '123 456 783', 'x123456782', '123 456 782 1', '']) assert.equal(saysNumber(line, nine), false, line);
});
