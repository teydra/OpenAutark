// The number on a pad's display against the one that was typed (moonwalk/display.ts).
// Owns: which differences stop a Call or Send. Never: the press itself (phone/moon-pad.test.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namesNumber, sameNumber, Typed, type Verdict } from '../../../src/runtime/moonwalk/display.ts';

const after = (typed: string, before: string[], now: string[], job = '', name = 'Send'): Verdict => {
  const pad = new Typed();
  pad.start(before);
  pad.text = typed;
  return pad.verdict(now, name, job);
};
const goes = (v: Verdict): string | null | undefined => ('go' in v ? v.shown : undefined);

test('the same number, written another way', () => {
  for (const [typed, shown] of [['20', '20.00 EUR'], ['264.90', '264,90 €'], ['1240,5', '1.240,50'], ['1240', '$1,240'], ['0302312', '030 23-12'], ['+4366412', '+43 664 12'], ['*100#', '*100#'], ['0.5', '0,50']]) {
    assert.ok(sameNumber(typed!, shown!), `${typed} = ${shown}`);
  }
});

test('another number, however near', () => {
  for (const [typed, shown] of [['0302312', '302312'], ['20', '200'], ['20', '0.20'], ['264.90', '364.90'], ['264.90', '26490'], ['4366412', '+4366412'], ['100', '*100#']]) {
    assert.ok(!sameNumber(typed!, shown!), `${typed} is not ${shown}`);
  }
});

test('typed and shown agree: it goes, and the number on the screen is kept', () => {
  assert.equal(goes(after('20', ['0 EUR', 'Balance 1,240.00 EUR'], ['20.00 EUR', 'Balance 1,240.00 EUR'])), '20.00 EUR');
  assert.equal(goes(after('0302312', [], ['030 2312'], '', 'Call')), '030 2312');
});

test('a missed tap and digits from before: never', () => {
  assert.match(JSON.stringify(after('0302312', [], ['030 212'], '', 'Call')), /"no":"the display shows 030 212, but you typed 0302312/);
  assert.match(JSON.stringify(after('0302312', ['12'], ['1203 02312'], '', 'Call')), /"no"/);
  assert.match(JSON.stringify(after('20', ['0 EUR'], ['0 EUR'])), /"no":"the display still shows 0 EUR/);
});

test('an old text with the right number does not hide a wrong display', () => {
  assert.ok('no' in after('20', ['0 EUR', '20 EUR'], ['200 EUR', '20 EUR']));
});

test('nothing typed: an empty amount never goes, an empty dial pad only after a look, a number that stood there does', () => {
  assert.ok('no' in after('', [], ['0,00 €']));
  assert.ok('look' in after('', [], [], '', 'Call'));
  assert.equal(goes(after('', [], ['030 2312'], '', 'Call')), '030 2312');
});

test('a display nobody can read costs one look', () => {
  assert.ok('look' in after('4711', ['Enter 4 digits'], ['Enter 4 digits'], '', 'OK'));
});

test('a display that fills from the cents', () => {
  assert.equal(goes(after('2000', ['0.00'], ['20.00'], 'Send 20 EUR to Anna')), '20.00');
  assert.match(JSON.stringify(after('20', ['0.00'], ['0.20'], 'Send 20 EUR to Anna')), /"no":.*type the cents too/);
  assert.ok('look' in after('20', ['0.00'], ['0.20'], 'Pay the bill'));
});

test('typed in cents where the display counts whole euros: never, however the person says the amount', () => {
  for (const job of ['Send Lena 37.50 euros.', 'Schick Lena 37,50 €', 'Send Lena 37 euros 50']) {
    assert.match(JSON.stringify(after('3750', ['0 EUR'], ['3750 EUR'], job)), /"no":"the display shows 3750 EUR, and the JOB says 37/, job);
    assert.equal(goes(after('37.50', ['0 EUR'], ['37.50 EUR'], job)), '37.50 EUR');
    assert.equal(goes(after('3750', ['0.00'], ['37.50'], job)), '37.50', 'a pad that fills from the cents');
  }
  assert.ok('no' in after('2000', ['0 EUR'], ['2000 EUR'], 'Send 20 EUR to Anna'));
  assert.ok('no' in after('', [], ['2000 EUR'], 'Send 20 EUR to Anna'), 'also when it stood there');
  assert.equal(goes(after('1000', ['0 EUR'], ['1,000 EUR'], 'Schick Anna 1.000 Euro')), '1,000 EUR');
});

test('a number the job does not name costs one look: it may be worked out', () => {
  assert.ok('look' in after('47.50', ['0 EUR'], ['47.50 EUR'], 'Send Lena 37.50 euros.'));
  assert.ok('look' in after('20', ['0 EUR'], ['20 EUR'], 'Send Lena 1 percent of 2000 euros'));
  assert.ok('go' in after('0302312', [], ['030 2312'], 'Call the dentist', 'Call'));
});

test('the amount on the button itself counts', () => {
  assert.ok('no' in after('264.90', [], [], '', 'Send 364.90 EUR'));
  assert.ok('go' in after('264.90', [], [], '', 'Send 264.90 EUR'));
});

test('after a ⌫ the display says what is left, and a wrong digit stays wrong', () => {
  const pad = new Typed();
  pad.start([]);
  pad.text = '1234';
  pad.other();
  pad.start(['123']);
  assert.equal(pad.text, '123');
  pad.text += '5';
  assert.ok('go' in pad.verdict(['1235'], 'Call', ''));
  pad.other();
  assert.ok('no' in pad.verdict(['1935'], 'Call', ''));
  pad.other();
  pad.start([]);
  assert.equal(pad.text, '', 'cleared');
});

test('another pad: a sum from the calculator does not count there, the same pad keeps what was typed', () => {
  const pad = new Typed();
  const put = (on: string, before: string[], signs: string): void => { pad.on(on); pad.start(before); for (const sign of signs) pad.key(sign); pad.on(on); };
  put('calculator', ['0'], '3*12.50=');
  pad.other();
  put('pay', ['€0', '€735.10'], '37.50');
  assert.equal(pad.text, '37.50');
  assert.match(JSON.stringify(pad.verdict(['€3.50', '€735.10'], 'Send', 'work out 3 times 12.50 and send the result to Ben')), /"no":"the display shows €3.50, but you typed 37.50/);
});

test('does the answer name what went out', () => {
  assert.ok(namesNumber('I sent 364,90 € to Anna.', '364.90 EUR'));
  assert.ok(!namesNumber('I sent 264.90 EUR to Anna.', '364.90 EUR'));
  assert.ok(namesNumber('Calling 030 23 12.', '0302312'));
  assert.ok(namesNumber('Calling 030.23.12.', '0302312'));
  assert.ok(!namesNumber('37.50 euros were sent to Lena.', '3750 EUR'));
});
