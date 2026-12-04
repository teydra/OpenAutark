// Defensive checks for the two eval hosts (own runtime/browser/inspect.ts, side main/side-driver/read.ts).
// Every field value below is invented. No browser, account, frame or network is involved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HiddenFields } from '../../../src/shared/secrets/hidden-fields.ts';
import { evaluate as ownEval } from '../../../src/runtime/browser/inspect.ts';
import { evaluate as sideEval } from '../../../src/main/side-driver/read.ts';

const MASK = '[hidden field value]';
const learned = '7100200030004000'; // invented 16-digit field value
const control = '7100200030004001'; // looks alike, was never a field value
const password = 'Zx"9\\q test'; // quote and backslash: JSON escapes both
const short = '482'; // invented short field value
const bare = (text: string) => text.split(control).join(''); // the look-alike removed, so a leftover piece of the learned value shows

interface Run { value?: unknown; throws?: Error; url?: string }

/** Own host. Fields are learned by the first refresh (`before`) and the second one (`after`, a field the expression made). */
async function own(before: string[], after: string[], run: Run, expression: string) {
  const hidden = new HiddenFields();
  let refreshes = 0;
  const seen: string[] = [];
  const page = { url: () => run.url ?? 'https://example.test/', evaluate: async (expr: string) => { seen.push(expr); if (run.throws) throw run.throws; return run.value; } };
  const browser = { tabOf: async () => ({ page, tab: 't1', session: { hidden } }), refreshHidden: async () => { refreshes++; hidden.learn(refreshes === 1 ? before : after); } };
  const out = await ownEval(browser as never, 'agent', { expression });
  assert.deepEqual(seen, [expression], 'own: the expression reaches the page exactly as given');
  return out;
}

/** Side host, same shape. */
async function side(before: string[], after: string[], result: unknown, expression: string) {
  const hidden = new HiddenFields();
  let refreshes = 0;
  const seen: string[] = [];
  const tab = {
    hidden,
    refreshHidden: async () => { refreshes++; hidden.learn(refreshes === 1 ? before : after); },
    cdp: { send: async (method: string, args: { expression?: string }) => { if (method !== 'Runtime.evaluate') return {}; seen.push(args.expression ?? ''); return result; } },
  };
  const settled = await sideEval(tab as never, expression).then((text) => ({ text }), (error: Error) => ({ error }));
  assert.deepEqual(seen, [expression], 'side: the expression reaches the page exactly as given');
  return settled;
}

test('nested JSON output: learned values are masked at every depth, a look-alike number stays readable, the input is untouched', async () => {
  const value = { order: { payment: { number: learned, note: `paid with ${learned}` }, secret: password, lines: [{ ref: control }, { ref: 'A-98765' }] } };
  const snapshot = structuredClone(value);
  const expression = `JSON.stringify(order) // ${control}`;
  const url = `https://example.test/pay?card=${learned}`;

  const o = await own([learned], [password], { value, url }, expression);
  assert.ok(o.text.includes(control), 'the look-alike control number stays readable');
  assert.ok(o.text.includes('A-98765'));
  assert.ok(!o.text.includes(learned) && !o.text.includes('7100200030004000'));
  assert.ok(!o.text.includes('Zx') && !o.text.includes('q test'), `password (also JSON-escaped) is masked: ${o.text}`);
  assert.ok(o.text.includes(MASK));
  assert.ok(!o.url.includes(learned) && o.url.startsWith('https://example.test/pay?card='), `url is masked: ${o.url}`);
  assert.deepEqual(value, snapshot, 'own: the evaluated object is not changed');

  const s = await side([learned], [password], { result: { value } }, expression);
  assert.ok('text' in s, 'side resolves');
  const text = (s as { text: string }).text;
  assert.ok(text.includes(control));
  assert.ok(text.includes('A-98765'));
  assert.ok(!text.includes(learned));
  assert.ok(!text.includes('Zx') && !text.includes('q test'), `password (also JSON-escaped) is masked: ${text}`);
  assert.ok(text.includes(MASK));
  assert.deepEqual(value, snapshot, 'side: the evaluated object is not changed');
  assert.equal(text, JSON.stringify(snapshot, null, 1).split(learned).join(MASK).replace(JSON.stringify(password).slice(1, -1), MASK), 'only the learned values differ from the plain output');
});

test('multi-line error text: learned values are masked on every line that is shown and before the clip', async () => {
  const expression = 'throw new Error("x")';
  // own: the first line only, 300 characters (+7 for a mask that cut across the edge)
  const edge = await own([learned], [], { throws: new Error(`ref ${control} ${'x'.repeat(271)}${learned}\nsecond ${learned}`) }, expression);
  assert.ok(edge.text.startsWith(`Error: ref ${control} `), 'readable control number on the first line');
  assert.ok(!bare(edge.text).includes('71002'), `no part of the value survives the clip: ${edge.text.slice(-60)}`);
  assert.ok(!edge.text.includes('second'), 'own shows the first line only');
  const inside = await own([learned], [], { throws: new Error(`ref ${control} ${'x'.repeat(100)} ${learned}\nsecond ${learned}`) }, expression);
  assert.ok(inside.text.includes(MASK) && !bare(inside.text).includes('71002') && !inside.text.includes('second'));
  const late = await own([], [learned], { throws: new Error(`bad ${learned} ${control}`) }, expression);
  assert.equal(late.text, `Error: bad ${MASK} ${control}`, 'a value that appeared during the run is masked too');

  // side: four lines of `exception.description`, 1000 characters
  const description = ['Error: first', `  at one ${learned}`, `  at two ${control}`, `  at three ${learned}`, `  at four ${learned} dropped line`].join('\n');
  const four = await side([learned], [], { exceptionDetails: { text: 'Uncaught', exception: { description } } }, expression);
  assert.ok('error' in four, 'side rejects');
  const message = (four as { error: Error }).error.message;
  assert.ok(message.startsWith('The expression threw: Error: first'));
  assert.ok(!bare(message).includes('71002'), `masked on lines 2 and 4: ${message}`);
  assert.ok(message.includes(`at two ${control}`), 'the look-alike on line 3 stays readable');
  assert.ok(!message.includes('dropped line'), 'the fifth line stays cut');
  assert.equal(message.split(MASK).length - 1, 2);
  const edgeSide = await side([learned], [], { exceptionDetails: { exception: { description: `${'y'.repeat(990)}${learned}` } } }, expression);
  const edgeText = (edgeSide as { error: Error }).error.message;
  assert.ok(!edgeText.includes('71002'), 'a value across the 1000-character edge is masked before the clip');
  const lateSide = await side([], [learned], { exceptionDetails: { text: `bad ${learned}` } }, expression);
  assert.match((lateSide as { error: Error }).error.message, new RegExp(`bad \\[hidden field value\\]$`));
});

test('short learned value next to ordinary digits: the collision stays masked, an unrelated control number stays readable', async () => {
  const value = `cvc ${short} card ${learned} ref ${control} order 14829 total 3482 plain 98765`;
  const expression = 'document.title';
  const own1 = await own([short], [learned], { value }, expression);
  const side1 = await side([short], [learned], { result: { value } }, expression);
  const text1 = [own1.text, JSON.parse((side1 as { text: string }).text) as string];
  for (const text of text1) {
    assert.ok(!text.includes(short), `no ${short} survives: ${text}`);
    assert.ok(!text.includes(learned));
    assert.ok(text.includes(control), 'unrelated 16-digit control number readable');
    assert.ok(text.includes('plain 98765'), 'ordinary digits without a collision readable');
    assert.ok(text.includes(`order 1${MASK}9`) && text.includes(`total 3${MASK}`), `collisions are masked (over-masking is the safe side): ${text}`);
    assert.equal(text, `cvc ${MASK} card ${MASK} ref ${control} order 1${MASK}9 total 3${MASK} plain 98765`);
  }
});

test('own error text with a learned multi-line value: the whole value is masked before the first line is cut', async () => {
  const multi = '6200300\n4000'; // invented multi-line field value; its first line is a prefix of the value
  const o = await own([multi], [], { throws: new Error(`ref ${multi} end\nsecond line`) }, 'throw new Error("x")');
  assert.ok(!o.text.includes('6200300'), `no part of the multi-line value survives in the first line: ${o.text}`);
  assert.equal(o.text, `Error: ref ${MASK} end`);
});

test('own error text: a multi-line value learned only by the second refresh is masked before the first line is cut', async () => {
  const multi = '6200300\n4000'; // invented; learned after the error was caught, so the first line alone is a prefix
  const o = await own([], [multi], { throws: new Error(`ref ${multi} end\nsecond line`) }, 'throw new Error("x")');
  assert.equal(o.text, `Error: ref ${MASK} end`, `late multi-line value masked on the first line: ${o.text}`);
  assert.ok(!o.text.includes('6200300') && !o.text.includes('second line'));
});

test('side error text: a multi-line value learned only by the second refresh is masked before the four-line cap', async () => {
  const multi = '6200300\n4000'; // invented; the value crosses from line 4 into line 5 of the exception
  const lines = ['Error: first', '  at one 14829', `  at two ${control}`, `  at three ${multi}`, 'tail five 98765', 'six'];
  const s = await side([], [multi], { exceptionDetails: { exception: { description: lines.join('\n') } } }, 'throw new Error("x")');
  assert.ok('error' in s, 'side rejects');
  const message = (s as { error: Error }).error.message;
  assert.equal(message, `The expression threw: Error: first\n  at one 14829\n  at two ${control}\n  at three ${MASK}`, 'four lines, late value masked, ordinary digits and look-alike kept');
  assert.ok(!message.includes('6200300') && !message.includes('tail five'));
});
