// Node unit tests: a cell's number reads as in its program (24.12.2026). Every line is a stored value, its format and the text a
// person sees in Excel for it, in German or in American English. A wrong number in somebody's accounts is the worst this view
// could do, so this is its longest list.
// Owns: the pairs of stored and shown. Never: files (sheet.test.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { momentOf } from '../../../../src/ui/workspace/file-view/sheet/dates.ts';
import { decimalOf, general, rounded } from '../../../../src/ui/workspace/file-view/sheet/digits.ts';
import { builtin, errorWord, languageOf, truthWord } from '../../../../src/ui/workspace/file-view/sheet/language.ts';
import { numberFormat } from '../../../../src/ui/workspace/file-view/sheet/number-format.ts';

const de = languageOf('de-DE');
const us = languageOf('en-US');
const BLANK = '\u2007';

type Line = [code: string, value: number, shown: string];
const check = (lines: Line[], language = us, date1904 = false) => {
  for (const [code, value, shown] of lines) {
    assert.equal(numberFormat(code, language, date1904).number(value).text, shown, `${value} as ${code}`);
  }
};
const byId = (id: number, value: number, language = us) => numberFormat(builtin(id, language), language).number(value).text;

test('a number without a format keeps what eleven characters hold', () => {
  const lines: [number, string][] = [
    [0, '0'], [5, '5'], [-5, '-5'], [1234.5, '1234.5'], [0.1 + 0.2, '0.3'], [1 / 3, '0.333333333'], [2 / 3, '0.666666667'], [100 / 3, '33.33333333'],
    [12345678901, '12345678901'], [123456789012, '1.23457E+11'], [100000000000, '1E+11'], [1234567890.123, '1234567890'], [123456.789, '123456.789'],
    [0.0001, '0.0001'], [0.00001, '0.00001'], [0.000012345678, '1.23457E-05'], [1e-10, '1E-10'], [-1e15, '-1E+15'], [1.005, '1.005'], [4.35 * 100, '435'],
  ];
  for (const [value, shown] of lines) check([['General', value, shown]]);
  check([['General', 1234.5, '1234,5'], ['General', 1.5e20, '1,5E+20'], ['General" kg"', 2.5, '2,5 kg'], ['General', -0.25, '-0,25']], de);
  assert.equal(general(7, '.'), '7');
});

test('decimals are rounded on the digits a cell holds, a five away from zero', () => {
  check([
    ['0.00', 1.005, '1.01'], ['0.00', 2.675, '2.68'], ['0.00', -1.005, '-1.01'], ['0.0', 0.25, '0.3'], ['0', 0.5, '1'], ['0', 1.5, '2'], ['0', 2.5, '3'], ['0', 0.4999, '0'],
    ['0.00', 1.115, '1.12'], ['0.00', 0.285, '0.29'], ['0.00', 8.325, '8.33'], ['0.00', 9.995, '10.00'], ['0.0', 0.05, '0.1'], ['0.0', 0.04, '0.0'], ['0.00', 1.1 * 1.1, '1.21'],
    ['0.000', 1234.0005, '1234.001'], ['#,##0', 999.5, '1,000'], ['0.00', 1e-7, '0.00'], ['#,##0.00', 1e15, '1,000,000,000,000,000.00'], ['0.00', 0.005, '0.01'],
  ]);
  assert.deepEqual(rounded(decimalOf(99.96), 1), { whole: '100', part: '0' });
  assert.deepEqual(rounded(decimalOf(0.0096), 2), { whole: '', part: '01' });
  assert.deepEqual(rounded(decimalOf(0.5), 0), { whole: '1', part: '' });
});

test('thousands, places for digits, percent and shortened thousands', () => {
  check([
    ['#,##0', 1234567, '1,234,567'], ['#,##0', 999, '999'], ['#,##0.00', 1234.5, '1,234.50'], ['#,##0.00', -1234.5, '-1,234.50'], ['#,##0', 0, '0'], ['#,###', 0, ''],
    ['0000', 7, '0007'], ['0,000', 5, '0,005'], ['00-00-00', 123456, '12-34-56'], ['000-0000', 5551234, '555-1234'], ['(000) 000-0000', 2025550123, '(202) 555-0123'],
    ['0.##', 5, '5.'], ['0.##', 5.1, '5.1'], ['0.0#', 5, '5.0'], ['0.0#', 5.678, '5.68'], ['#.##', 0.5, '.5'], ['.00', 12.5, '12.50'], ['0.0?', 1.5, `1.5${BLANK}`], ['??0', 5, `${BLANK}${BLANK}5`],
    ['0%', 0.19, '19%'], ['0.0%', 0.0725, '7.3%'], ['0.00%', 1.5, '150.00%'], ['0%', 0.285, '29%'], ['0%', -0.05, '-5%'], ['0 %', 0.2, '20 %'],
    ['0.0,', 12345, '12.3'], ['#,##0,', 1234567, '1,235'], ['0.0,,"M"', 12345678, '12.3M'], ['0.00,,', 1500000, '1.50'], ['#,##0.00,', 1234567, '1,234.57'],
  ]);
  check([
    ['#,##0.00', 1234.5, '1.234,50'], ['#,##0.00', -1234567.891, '-1.234.567,89'], ['0.0%', 0.125, '12,5%'], ['0.000', 3.14159, '3,142'], ['#,##0.00 %', 0.1, '10,00 %'],
  ], de);
  assert.equal(numberFormat('#,##0.00', languageOf('de-CH')).number(1234.5).text, '1’234.50'.replace('’', languageOf('de-CH').group));
});

test('money: the sign of the currency, brackets, red and the four sections', () => {
  check([
    ['#,##0.00 [$€-407]', 1234.5, '1.234,50 €'], ['#,##0.00\\ "€"', 0, '0,00 €'], ['[$€-2] #,##0.00', 5, '€ 5,00'], ['#,##0.00 [$CHF]', -5, '-5,00 CHF'], ['[$kr.-406] #,##0', 1500, 'kr. 1.500'],
    ['#,##0.00 "€";[Red]-#,##0.00 "€"', -99.9, '-99,90 €'], ['_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-', 1234.5, '  1.234,50 € '],
    ['_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-', -1234.5, '- 1.234,50 € '], ['_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-', 0, `  -${BLANK}${BLANK} € `],
  ], de);
  check([
    ['$#,##0.00', -5, '-$5.00'], ['"$"#,##0.00_);("$"#,##0.00)', -1234.5, '($1,234.50)'], ['"$"#,##0.00_);("$"#,##0.00)', 1234.5, '$1,234.50 '], ['#,##0;(#,##0);"-"', 0, '-'],
    ['0;-0;;@', 0, ''], [';;;', 5, ''], ['0.00;;', -3, ''], ['+0;-0;0', 3, '+3'], ['+0;-0;0', -3, '-3'], ['"up" 0;"down" 0', -3, 'down 3'], ['0;(0)', 0, '0'],
  ]);
  const red = numberFormat('#,##0.00;[Red]-#,##0.00', de);
  assert.deepEqual(red.number(-1), { text: '-1,00', ink: 'red' });
  assert.deepEqual(red.number(1), { text: '1,00' });
  assert.equal(numberFormat('[Color10]0', us).number(1).ink, 10);
});

test('conditions choose the section, and a minus is never lost by them', () => {
  check([
    ['[>=1000]#,##0,"K";0', 12000, '12K'], ['[>=1000]#,##0,"K";0', 12, '12'], ['[>=1000]#,##0,"K";0', -5, '-5'], ['[<1000]0;0.0,"K"', -5, '-5'], ['[<1000]0;0.0,"K"', 1500, '1.5K'],
    ['[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', 2500000, '2.5M'], ['[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', 2500, '2.5K'], ['[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', -2500, '-2500'],
    ['[=1]"yes";[=0]"no";0', 1, 'yes'], ['[=1]"yes";[=0]"no";0', 0, 'no'], ['[=1]"yes";[=0]"no";0', 7, '7'], ['[<0]"("0")";0', -4, '(4)'], ['[>100]0', 5, '5'], ['[>0]0;-0', -4, '-4'],
  ]);
});

test('powers of ten and fractions', () => {
  check([
    ['0.00E+00', 12345, '1.23E+04'], ['0.00E+00', 0.00012345, '1.23E-04'], ['0.00E+00', 0, '0.00E+00'], ['##0.0E+0', 12345, '12.3E+3'], ['0.0E-0', 1200, '1.2E3'], ['0.00E+00', 9.999, '1.00E+01'],
    ['# ?/?', 2.25, '2 1/4'], ['# ?/?', 0.5, ' 1/2'], ['# ??/??', 5.3, `5 ${BLANK}3/10`], ['# ??/??', 3.14159, '3 14/99'], ['?/?', 1.5, '3/2'], ['# ?/8', 1.375, '1 3/8'], ['# ?/16', 0.5, `  8/16`.replace('  ', ` ${BLANK}`)],
    ['# ?/?', 4, `4 ${BLANK}${BLANK}${BLANK}`], ['# ?/?', 0, `0 ${BLANK}${BLANK}${BLANK}`], ['# ?/?', -1.5, '-1 1/2'], ['# ?/?', 0.9999, `1 ${BLANK}${BLANK}${BLANK}`],
  ]);
});

test('days and hours', () => {
  check([
    ['dd.mm.yyyy hh:mm', 45285.5, '25.12.2023 12:00'], ['dd/mm/yyyy', 45285, '25.12.2023'], ['dd\\/mm\\/yyyy', 45285, '25/12/2023'], ['d. mmmm yyyy', 45285, '25. Dezember 2023'],
    ['dddd, d. mmm yy', 45285, 'Montag, 25. Dez 23'], ['ddd', 45285, 'Mo'], ['mmm yy', 44986, 'Mär 23'], ['yyyy\\-mm\\-dd', 45285, '2023-12-25'], ['mmmmm', 45285, 'D'],
    ['[$-409]d-mmm-yy;@', 45285, '25-Dec-23'], ['[$-F800]dddd, mmmm dd, yyyy', 45285, 'Montag, 25. Dezember 2023'], ['[$-F400]h:mm:ss AM/PM', 0.5, '12:00:00'], ['[$-de-AT]mmmm', 44927, 'Jänner'],
    ['mm:ss.0', 0.000729166666, '01:03,0'], ['ss.000', 0.5 / 86400, '00,500'], ['m/d/yyyy', 45285, '12.25.2023'],
  ], de);
  check([
    ['h:mm', 0.354166666666667, '8:30'], ['hh:mm:ss', 0.999988425925926, '23:59:59'], ['h:mm AM/PM', 0.5, '12:00 PM'], ['h:mm AM/PM', 0, '12:00 AM'], ['h:mm a/p', 0.75, '6:00 P'], ['hh:mm AM/PM', 0.875, '09:00 PM'],
    ['m/d/yyyy h:mm', 45285.999999999, '12/26/2023 0:00'], ['h "o\'clock"', 0.25, "6 o'clock"], ['hh"h"mm', 0.25, '06h00'], ['mm/yyyy', 45285, '12/2023'], ['h:mm', 0.04166666666666, '1:00'],
    ['h:mm:ss', 0.5 + 29.6 / 86400, '12:00:30'], ['h:mm', 0.5 + 59 / 86400, '12:00'], ['yyyy-mm-dd', 45285.99999999999, '2023-12-26'], ['yyyy-mm-dd', 45285.999, '2023-12-25'],
  ]);
});

test('hours that count on past a day', () => {
  check([
    ['[h]:mm:ss', 1.5, '36:00:00'], ['[h]:mm', 30.25 / 24, '30:15'], ['[hh]:mm', 0.125, '03:00'], ['[mm]:ss', 0.0625, '90:00'], ['[ss]', 0.001, '86'], ['[h]:mm', -0.5, '-12:00'], ['[h]:mm', 0.1 + 0.2, '7:12'],
    ['[h]:mm:ss', 2.9999999999, '72:00:00'],
  ]);
});

test('the two calendars, and the day that never was', () => {
  check([
    ['yyyy-mm-dd', 1, '1900-01-01'], ['yyyy-mm-dd', 59, '1900-02-28'], ['yyyy-mm-dd', 60, '1900-02-29'], ['yyyy-mm-dd', 61, '1900-03-01'], ['yyyy-mm-dd', 2958465, '9999-12-31'], ['yyyy-mm-dd', 45351, '2024-02-29'],
    ['yyyy-mm-dd', 0, '1900-01-00'], ['yyyy-mm-dd', -5, '-5'], ['yyyy-mm-dd', 3000000, '3000000'],
  ]);
  check([['yyyy-mm-dd', 0, '1904-01-01'], ['yyyy-mm-dd', 43823, '2023-12-25'], ['yyyy-mm-dd', 60, '1904-03-01'], ['dddd', 43823, 'Monday']], us, true);
  assert.equal(momentOf(1, false)?.weekday, 0, 'Excel calls the first day of 1900 a Sunday');
  assert.equal(momentOf(Number.NaN, false), undefined);
});

test('the formats a file only names by a number follow the country', () => {
  const pairs: [number, number, string, string][] = [
    [14, 45285, '12/25/2023', '25.12.2023'], [22, 45285.5, '12/25/2023 12:00', '25.12.2023 12:00'], [20, 0.354166666666667, '8:30', '08:30'], [21, 0.5, '12:00:00', '12:00:00'], [15, 45285, '25-Dec-23', '25. Dez 23'],
    [17, 45285, 'Dec-23', 'Dez 23'], [4, 1234.5, '1,234.50', '1.234,50'], [10, 0.125, '12.50%', '12,50%'], [38, -5, '(5)', '-5'], [40, -1234.5, '(1,234.50)', '-1.234,50'], [7, 5, '$5.00 ', '5,00 €'],
    [44, 1234.5, ' $ 1,234.50 ', '  1.234,50 € '], [49, 12, '12', '12'], [0, 1.5, '1.5', '1,5'], [46, 1.5, '36:00:00', '36:00:00'], [18, 0.75, '6:00 PM', '6:00 PM'], [999, 3, '3', '3'],
  ];
  for (const [id, value, american, german] of pairs) {
    assert.equal(byId(id, value), american, `${id} in English`);
    assert.equal(byId(id, value, de), german, `${id} in German`);
  }
  assert.equal(numberFormat(builtin(38, us), us).number(-5).ink, 'red');
  assert.equal(byId(14, 45285, languageOf('en-GB')), '25/12/2023');
  assert.equal(byId(14, 45285, languageOf('sv-SE')), '2023-12-25');
});

test('words, true and false, errors', () => {
  assert.equal(numberFormat('0.00', us).words('7 pieces').text, '7 pieces');
  assert.equal(numberFormat('@', us).words('007').text, '007');
  assert.equal(numberFormat('0;-0;0;"Mr "@', us).words('Fox').text, 'Mr Fox');
  assert.equal(numberFormat(';;;', us).words('hidden').text, '');
  assert.equal(numberFormat('0;-0;0', us).words('here').text, 'here');
  assert.equal(numberFormat('@', us).number(1.5).text, '1.5');
  assert.equal(numberFormat('@" pcs"', us).words('5').text, '5 pcs');
  assert.deepEqual([truthWord(true, de), truthWord(false, us), errorWord('#N/A', de), errorWord('#N/A', us), errorWord('#DIV/0!', de)], ['WAHR', 'FALSE', '#NV', '#N/A', '#DIV/0!']);
});

test('a format nobody could mean shows the number, and never throws', () => {
  for (const code of ['', '[', '"', '\\', '_', '*', '[$', '[$-', '0.0.0', 'E+', '/', '?/', '#,', ',', ';', '[<]0', '[h', 'x'.repeat(5000), '0'.repeat(900), '%%%', '@@', 'yyyyyyyyyy', '[>1e999]0', '0/0/0', 'E+0', '.']) {
    for (const value of [0, 1.5, -1234.567, 1e300, -1e-300, 45285.5]) assert.equal(typeof numberFormat(code, de).number(value).text, 'string', code);
    assert.equal(typeof numberFormat(code, de).words('a').text, 'string');
  }
  assert.equal(numberFormat('x'.repeat(5000), us).number(5).text, '5');
  assert.equal(numberFormat('', us).number(5.5).text, '5.5');
});
