// Keys typed by the signs on them (moonwalk/pad.ts): the program finds each key, and a digit by its row number does not go.
// Owns: that no wrong or half-typed number stands before a Call or Send. Never: whether the worker writes the right signs (measured).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '../../../src/runtime/moonwalk/words.ts';
import { button, ROOT, work, words, type Aim } from './moon-job.ts';
import type { PretendPhone, Row } from './pretend-phone.ts';

const LETTERS: Record<string, string> = { 2: 'ABC', 3: 'DEF', 0: '+' };
const key = (text: string, i: number, more: Row = {}): Row => ({
  in: 0, cls: 'Button', text, ...(LETTERS[text] ? { desc: `${text}, ${LETTERS[text]}` } : {}), clickable: true,
  bounds: [(i % 3) * 330, 700 + Math.floor(i / 3) * 200, (i % 3) * 330 + 330, 900 + Math.floor(i / 3) * 200], ...more,
});
const DIAL = [...'123456789*0#'];
const dial = (signs = DIAL): Row[] => [ROOT, ...signs.map((sign, i) => key(sign, i)), button('Call', { bounds: [300, 1700, 700, 1850] })];
const taps = (phone: PretendPhone): string => phone.did.map((one) => one.replace(/^tap (\S).*$/, (all, sign: string) => (/[\d*#+×=−]/.test(sign) ? sign : all))).join(' ');

test('a number is typed key by key and then called, in one answer', async () => {
  const dialer = app('Call');
  const { phone, seen } = await work(dialer.rows, [(n: Aim) => `n "030 23*#"\n${n('Call')}`, 'x "enough"'], {}, dialer.onAct);
  assert.equal(taps(phone), '0 3 0 2 3 * # tap Call');
  assert.match(seen[0]!, /\[\d+ #\]/, 'the # has a name');
});

test('a display that cannot be read: Call waits for one look, then goes', async () => {
  const { phone, seen } = await work(dial(), [(n: Aim) => `n "030"\n${n('Call')}`, (n: Aim) => n('Call'), 'x "enough"']);
  assert.equal(taps(phone), '0 3 0 tap Call');
  assert.match(seen[1]!, /you typed 030, but it can't be read on the screen/);
});

test('a digit by its row number does not go, nor the Call behind it', async () => {
  const { phone, seen } = await work(dial(), [(n: Aim) => `${n('1')}\n${n('Call')}`, 'x "enough"']);
  assert.deepEqual(phone.did, []);
  assert.match(seen[1]!, /is the key 1 of a pad: type there with n/);
});

test('a prepared step presses no key of a pad', async () => {
  const { phone } = await work([ROOT, button('Phone')], [(n: Aim) => `${n('Phone')}\n> "2, ABC"`, 'x "enough"'], {}, (one, act) => { if (act === 'tap') one.show(dial()); });
  assert.deepEqual(phone.did, ['tap Phone']);
});

test('a sign without a key: nothing is typed and nothing called', async () => {
  const { phone, seen } = await work(dial(), [(n: Aim) => `n "212-555"\n${n('Call')}`, 'x "enough"']);
  assert.deepEqual(phone.did, []);
  assert.match(seen[1]!, /no key here for -, so nothing was typed/);
});

test('the pad goes away on the way: the rest does not go, nor the Call, and the worker hears how far it came', async () => {
  const { phone, seen } = await work(dial(), [(n: Aim) => `n "123"\n${n('Call')}`, 'x "enough"'], {}, (one) => { if (one.did.length === 2) one.show([ROOT, words('Incoming call'), button('Decline')]); });
  assert.equal(taps(phone), '1 2');
  assert.match(seen[1]!, /only the first 2 of 3 keys went/);
});

test('the + of a dial pad is the 0 held long', async () => {
  const { phone } = await work(dial(), ['n "+43"', 'x "enough"']);
  assert.match(phone.did[0]!, /^hold 0/);
  assert.equal(phone.did.length, 3);
});

test('a calculator: its own signs for times and minus, and the point for a comma', async () => {
  const signs = [...DIAL.slice(0, 9), '×', '0', '−', '.', '='];
  const { phone } = await work([ROOT, ...signs.map((sign, i) => key(sign, i, sign === '×' ? { desc: 'multiply' } : {}))], ['n "2*3-1,5="', 'x "enough"']);
  assert.equal(phone.did.length, 8);
  assert.match(phone.did.join(' '), /tap 2.* tap ×.* tap 3.* tap − tap 1 tap \. tap 5 tap =/);
});

// ---- the display against what was typed ----

/** A pay app or a dialer that works: what is tapped stands on its display. `miss`: this tap does not land. */
function app(kind: 'Send' | 'Call', left = '', miss = 0) {
  let sum = left;
  let taken = 0;
  const signs = kind === 'Send' ? [...'123456789.0'] : DIAL;
  const rows = (): Row[] => [
    ROOT, words(kind === 'Send' ? `${sum || '0'} EUR` : sum), ...signs.map((sign, i) => key(sign, i)),
    button('Delete', { bounds: [700, 1500, 1000, 1690] }), button(kind, { bounds: [300, 1700, 700, 1850] }),
  ];
  const sent: string[] = [];
  const onAct = (phone: PretendPhone, act: string): void => {
    if (act !== 'tap') return;
    const what = phone.did.at(-1)!.slice(4);
    if (what.startsWith(kind)) {
      sent.push(sum);
      phone.show([ROOT, words(kind === 'Send' ? 'Sent to Lena.' : 'Ringing'), button('Close')]);
      return;
    }
    if (what.startsWith('Delete')) sum = sum.slice(0, -1);
    else if (++taken !== miss) sum += what[0];
    phone.show(rows());
  };
  return { rows: rows(), onAct, sent };
}

test('the display shows what was typed: it is sent, and the agent reads what it showed', async () => {
  const pay = app('Send');
  const { result } = await work(pay.rows, [(n: Aim) => `n "264.90"\n${n('Send')}`, '= "Sent 264.90 EUR to Lena." "Sent to Lena."'], {}, pay.onAct, { job: 'Send Lena 264.90 euros.' });
  assert.deepEqual(pay.sent, ['264.90']);
  assert.match(JSON.stringify(result.handed), /display showed .*264\.90 EUR/);
  assert.equal(result.plain, undefined, 'its own answer names it');
});

test('a tap that did not land: nothing is sent, and the worker hears both numbers', async () => {
  const pay = app('Send', '', 2);
  const { seen } = await work(pay.rows, [(n: Aim) => `n "148"\n${n('Send')}`, 'x "enough"'], {}, pay.onAct);
  assert.deepEqual(pay.sent, []);
  assert.match(seen[1]!, /was not pressed: the display shows 18 EUR, but you typed 148/);
});

test('digits from before: nothing is called until they are gone, and several deletes go in one answer', async () => {
  const dialer = app('Call', '12');
  const { result } = await work(dialer.rows, [
    (n: Aim) => `n "030"\n${n('Call')}`,
    (n: Aim) => `${Array(5).fill(n('Delete')).join('\n')}\nn "030"\n${n('Call')}`,
    '= "It rings." "Ringing"',
  ], {}, dialer.onAct);
  assert.deepEqual(dialer.sent, ['030']);
  assert.equal(result.plain, 'It rings. The screen showed 030 when Call was pressed.');
});

test('an answer without the Send is asked about once: the amount goes, or the answer says it did not', async () => {
  const pay = app('Send', '12');
  const { seen } = await work(pay.rows, [
    (n: Aim) => `n "264.90"\n${n('Send')}`,
    (n: Aim) => `${Array(8).fill(n('Delete')).join('\n')}\nn "264.90"\n= "Sending 264.90 euros to Lena."`,
    (n: Aim) => n('Send'),
    '= "Sent 264.90 EUR to Lena." "Sent to Lena."',
  ], {}, pay.onAct, { job: 'Send Lena 264.90 euros.' });
  assert.match(seen[2]!, /was not pressed, so nothing went out/);
  assert.deepEqual(pay.sent, ['264.90']);
  const typed = app('Send');
  const only = await work(typed.rows, ['n "148"\n= "148 is typed."', '= "148 is typed, Send is not pressed."'], {}, typed.onAct, { job: 'Type in 148 euros for Lena, but do not send it.' });
  assert.equal(only.result.end, 'answer');
  assert.deepEqual(typed.sent, []);
});

test('Call with nothing typed goes after one look, Send with an amount of 0 never', async () => {
  const dialer = app('Call');
  const { seen } = await work(dialer.rows, [(n: Aim) => n('Call'), 'x "enough"'], {}, dialer.onAct);
  assert.deepEqual(dialer.sent, []);
  assert.match(seen[1]!, /nothing was typed here with n/);
  const pay = app('Send');
  await work(pay.rows, [(n: Aim) => n('Send'), (n: Aim) => n('Send'), 'x "enough"'], {}, pay.onAct);
  assert.deepEqual(pay.sent, []);
});

test('the worker names another amount than the display: the person hears the one that went out', async () => {
  const pay = app('Send');
  const { result } = await work(pay.rows, [(n: Aim) => `n "364.90"\n${n('Send')}`, (n: Aim) => n('Send'), '= "264,90 Euro sind an Lena geschickt." "Sent to Lena."'], {}, pay.onAct, { job: 'Schick Lena bitte 264,90 Euro.' });
  assert.equal(result.plain, 'Als Send gedrückt wurde, stand 364.90 EUR auf dem Bildschirm.');
});

// ---- from one pad to the next ----

/** Pads one after another: what stands beside the display on each, the button that leads on, and the app where it is another one. `miss`: this tap of the last pad does not land. */
function pads(all: { show: (sum: string) => string[]; on: string; signs: string; pkg?: string }[], miss = 0) {
  let [at, sum, taken] = [0, '', 0];
  const gone: string[] = [];
  const rows = (): Row[] => {
    const pad = all[at];
    if (!pad) return [ROOT, words('All done.')];
    return [ROOT, ...pad.show(sum).map((text, i) => words(text, 100 + i * 100)), ...[...pad.signs].map((sign, i) => key(sign, i)), button('Delete', { bounds: [700, 1500, 1000, 1690] }), button(pad.on, { bounds: [300, 1700, 700, 1850] })];
  };
  const onAct = (phone: PretendPhone, act: string): void => {
    const pad = all[at];
    if (act !== 'tap' || !pad) return;
    const what = phone.did.at(-1)!.slice(4);
    if (what.startsWith(pad.on)) {
      gone.push(sum);
      [at, sum, taken] = [at + 1, '', 0];
    } else if (what.startsWith('Delete')) sum = sum.slice(0, -1);
    else if (at < all.length - 1 || ++taken !== miss) sum += what[0];
    phone.show(rows(), all[at]?.pkg ? { pkg: all[at]!.pkg! } : {});
  };
  return { rows: rows(), onAct, gone };
}
const PAY = '123456789.0';

test('an amount and then the PIN: the amount alone on the PIN page does not hold it back', async () => {
  const pay = pads([{ show: (sum) => [`€${sum || '0'}`, '€735.10'], on: 'Next', signs: PAY }, { show: () => ['€20.00', 'Enter your PIN'], on: 'Confirm', signs: PAY }]);
  await work(pay.rows, [
    (n: Aim) => `n "20"\n${n('Next')}`, (n: Aim) => `n "1234"\n${n('Confirm')}`, (n: Aim) => n('Confirm'), '= "Sent 20 euros to Ben." "All done."',
  ], {}, pay.onAct, { job: 'Send Ben 20 euros, my PIN is 1234.' });
  assert.deepEqual(pay.gone, ['20', '1234']);
});

test('two payments in one job, the balance alone on the page: both go, and both are told', async () => {
  const pay = pads(['€735.10', '€715.10'].map((balance) => ({ show: (sum: string) => [`€${sum || '0'}`, balance], on: 'Send', signs: PAY })));
  const { result, seen } = await work(pay.rows, [
    (n: Aim) => `n "20"\n${n('Send')}`, (n: Aim) => `n "30"\n${n('Send')}`, '= "Sent 20 euros to Ben and 30 euros to Anna." "All done."',
  ], {}, pay.onAct, { job: 'Send Ben 20 euros and Anna 30 euros.' });
  assert.deepEqual(pay.gone, ['20', '30']);
  assert.equal(seen.length, 3, 'nothing was held back');
  assert.equal(result.handed?.length, 2);
});

test('two payments, and the answer names only the second: it stays, and the first one is added', async () => {
  const pay = pads(['€735.10', '€715.10'].map((balance) => ({ show: (sum: string) => [`€${sum || '0'}`, balance], on: 'Send', signs: PAY })));
  const { result } = await work(pay.rows, [
    (n: Aim) => `n "20"\n${n('Send')}`, (n: Aim) => `n "30"\n${n('Send')}`, '= "Sent 30 euros to Anna." "All done."',
  ], {}, pay.onAct, { job: 'Send Ben 20 euros and Anna 30 euros.' });
  assert.equal(result.plain, 'Sent 30 euros to Anna. The screen showed €20 when Send was pressed.');
});

test('a question written behind the Send is not asked: the amount is out, and a yes could send it twice', async () => {
  const pay = pads(['€735.10', '€715.10'].map((balance) => ({ show: (sum: string) => [`€${sum || '0'}`, balance], on: 'Send', signs: PAY })));
  const { result, seen } = await work(pay.rows, [
    (n: Aim) => `n "20"\n${n('Send')}\n? "Ben is at 20 euros, do you want me to send it now?"`, (n: Aim) => `n "30"\n${n('Send')}`, '= "Sent 20 euros to Ben and 30 euros to Anna." "All done."',
  ], {}, pay.onAct, { job: 'Send Ben 20 euros and Anna 30 euros.' });
  assert.match(seen[1]!, /was not asked: the press before it went out/);
  assert.equal(result.end, 'answer');
  assert.deepEqual(pay.gone, ['20', '30']);
});

test('the second amount is typed and not sent: the worker is asked about it, also when the first one went', async () => {
  const pay = pads(['€735.10', '€715.10'].map((balance) => ({ show: (sum: string) => [`€${sum || '0'}`, balance], on: 'Send', signs: PAY })));
  const { seen } = await work(pay.rows, [
    (n: Aim) => `n "20"\n${n('Send')}`, 'n "30"\n= "Sent 20 euros to Ben and 30 euros to Anna."', (n: Aim) => n('Send'), '= "Sent 20 euros to Ben and 30 euros to Anna." "All done."',
  ], {}, pay.onAct, { job: 'Send Ben 20 euros and Anna 30 euros.' });
  assert.match(seen[2]!, /was not pressed, so nothing went out/);
  assert.deepEqual(pay.gone, ['20', '30']);
});

test('worked out in the calculator, then a tap in the pay app does not land: nothing is sent', async () => {
  const both = (miss: number) => pads([
    { show: (sum) => [sum || '0'], on: 'Open Easy Pay', signs: '123456789.0×=', pkg: 'com.calculator' }, { show: (sum) => [`€${sum || '0'}`, '€735.10'], on: 'Send', signs: PAY, pkg: 'com.example.pay' },
  ], miss);
  const lines = [(n: Aim) => `n "3*12.50="\n${n('Open Easy Pay')}`, (n: Aim) => `n "37.50"\n${n('Send')}`, 'x "enough"'];
  const job = 'Work out 3 times 12.50 and send the result to Ben.';
  const missed = both(2);
  const { seen } = await work(missed.rows, lines, { pkg: 'com.calculator' }, missed.onAct, { job });
  assert.deepEqual(missed.gone.slice(1), []);
  assert.match(seen[2]!, /the display shows €3\.50, but you typed 37\.50/);
});

test('a button that only begins with a digit is no key: the pad stays one', async () => {
  const more = [button('2 missed calls', { bounds: [0, 1900, 400, 2000] }), button('5 €', { bounds: [500, 1900, 900, 2000] })];
  const rows = [...dial(), ...more];
  const { phone, seen } = await work(rows, [(n: Aim) => `${n('2, ABC')}\n${n('Call')}`, 'x "enough"']);
  assert.deepEqual(phone.did, []);
  assert.match(seen[1]!, /is the key 2 of a pad/);
  const typed = await work(rows, [(n: Aim) => `n "0525"\n${n('Call')}`, (n: Aim) => n('2 missed calls'), 'x "enough"']);
  assert.match(typed.seen[1]!, /you typed 0525, but it can't be read/);
  assert.equal(taps(typed.phone), '0 5 2 5 2');
  assert.equal(typed.phone.did.at(-1), 'tap 2 missed calls');
});

test('without all ten digits it is no pad: a day of a calendar goes by its number', async () => {
  const { phone } = await work([ROOT, ...[...'123456789'].map((sign, i) => key(sign, i))], [(n: Aim) => n('4'), 'x "enough"']);
  assert.deepEqual(phone.did, ['tap 4']);
});

test('n is a command, and its text may stand with spaces', () => {
  assert.deepEqual(parse('n "731−486="'), { do: 'pad', text: '731−486=' });
});
