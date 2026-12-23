// A one-time code split over one-digit fields in the agent's own browser (23.12.2026: only its first digit was masked, and
// that digit then hid every like digit on the page). The whole BrowserService on a small page (split-code-page.ts): what a
// step answers, the change list, a fresh snapshot, the page's text, title and address, console, network and eval hold no
// digit of the code, and the text around it stays. The same in a real browser: test/e2e/browser-split-code.test.mjs.
// Owns: these assertions only. Never: a real browser, page or code.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrowserService } from '../../../src/runtime/browser/service.ts';
import { consoleOf, evaluate, networkOf } from '../../../src/runtime/browser/inspect.ts';
import { maskCodes, PASSWORD_MASK } from '../../../src/runtime/browser/page-secrets.ts';
import { holdsCode, spelledAt } from '../../../src/shared/secrets/code-boxes.ts';
import { HiddenFields } from '../../../src/shared/secrets/hidden-fields.ts';
import { MemoryLogger } from '../fakes.ts';
import { asContext, CODE, h, Doc, filled, leak, PAGES, SECOND, SplitContext, TEXT } from './split-code-page.ts';

const dirs: string[] = [];
after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

const AG = 'ag_1';

async function open(make: () => Doc) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'wf-split-'));
  dirs.push(data);
  const context = new SplitContext(make);
  const browser = new BrowserService({ paths: { data, workspace: path.join(data, 'work') }, log: new MemoryLogger(), channel: () => 'msedge', settleMs: 0, launcher: async () => asContext(context) });
  await browser.open(AG, { url: 'https://id.example/sign-in' });
  const fields = () => context.page.docs().flatMap((doc) => doc.fields());
  /** Types a stored code into the `nth` field, as `browser.act type secret://phone-code` does. */
  const type = (code: string, nth = 0) => browser.batch(AG, { steps: [{ action: 'type', target: { ref: `e${fields()[nth]!.node}` }, secretId: 'phone-code' }], secret: async () => code });
  const byHand = (text: string, nth = 0) => browser.batch(AG, { steps: [{ action: 'type', target: { ref: `e${fields()[nth]!.node}` }, value: text }] });
  /** Everything an agent reads after a step, checked: no digit gets out, the page's text stays. */
  const clean = async (acted: Awaited<ReturnType<typeof type>>, where: string, stays = TEXT) => {
    assert.equal(acted.failure, undefined, where);
    assert.equal(leak(acted.snapshot), undefined, `${where}: the step's snapshot`);
    assert.equal(leak(acted.changes.text), undefined, `${where}: the change list`);
    const fresh = (await browser.snapshot(AG)).snapshot;
    assert.equal(leak(fresh), undefined, `${where}: a fresh snapshot`);
    assert.ok(fresh.includes(TEXT), `${where}: the text on the page stays`);
    const read = (await browser.extract(AG, {})).text;
    assert.equal(leak(read), undefined, `${where}: the page's text`);
    assert.ok(read.includes(stays), `${where}: the text on the page stays in extract`);
    return fresh;
  };
  /** The elements a screenshot paints over. */
  const covered = async () => {
    await browser.screenshot(AG);
    return context.page.painted;
  };
  return { browser, page: context.page, fields, type, byHand, clean, covered, held: () => fields().map((field) => field.value).join('') };
}
const masked = (snapshot: string) => snapshot.split(PASSWORD_MASK).length - 1;

test('six one-digit fields, only the first one named: all six are hidden, a "6" and a "2026" in the text stay', async () => {
  const rig = await open(PAGES.six);
  const fresh = await rig.clean(await rig.type(CODE), 'six');
  assert.equal(rig.held(), CODE, 'the page jumped on by itself, the code is in the fields');
  assert.equal(masked(fresh), 6, 'the six fields and nothing else');
  assert.deepEqual(await rig.covered(), rig.fields(), 'a screenshot covers all six');
});

test('six one-digit fields nothing names, a code typed from a secret: hidden with and without a field length', async () => {
  for (const name of ['bare', 'plain'] as const) {
    const rig = await open(PAGES[name]);
    const fresh = await rig.clean(await rig.type(CODE), name);
    assert.equal(masked(fresh), 6, name);
    assert.deepEqual(await rig.covered(), rig.fields(), name);
    rig.page.doc = filled(PAGES[name](), CODE); // drawn anew by the page, and no snapshot since
    assert.deepEqual(await rig.covered(), rig.fields(), `${name}, drawn anew`);
  }
});

test('a code nobody typed here (the page or a password manager filled it in) is found by the fields alone', async () => {
  // digits in boxes nothing names; letters where one field, or the group's heading, names the code
  for (const [name, code] of [['bare', CODE], ['six', 'KTQXWB'], ['legend', 'KTQXWB']] as const) {
    const rig = await open(PAGES[name]);
    filled(rig.page.doc, code); // no key, no event: only a look at the page tells
    const fresh = (await rig.browser.snapshot(AG)).snapshot;
    assert.equal(masked(fresh), 6, name);
    assert.doesNotMatch(fresh, /textbox[^\n]*: "?\w"?$/m, name);
    assert.deepEqual(await rig.covered(), rig.fields(), name);
    // it is known from that look on, also when its fields are gone
    rig.page.doc = new Doc(h('body', {}, h('p', {}, TEXT), h('p', {}, `Your code ${code} was accepted.`)));
    const later = (await rig.browser.snapshot(AG)).snapshot;
    assert.ok(!later.includes(code) && later.includes('was accepted') && later.includes(TEXT), name);
  }
  // two codes on one page are two: each is known by itself
  const two = await open(PAGES.two);
  filled(two.page.doc, CODE + SECOND);
  await two.browser.snapshot(AG);
  two.page.doc = new Doc(h('body', {}, h('p', {}, `Backup code ${SECOND}, code ${CODE}.`)));
  assert.equal(leak((await two.browser.snapshot(AG)).snapshot), undefined);
});

test('a page full of narrow fields is searched once per field, not each against all: its password and its code stay hidden', async () => {
  for (const legend of ['', 'Verification code']) {
    const rig = await open(() => PAGES.sheet(legend));
    const [password, ...boxes] = rig.fields();
    password!.value = 'made-up-Pass-77';
    boxes.slice(0, 6).forEach((box, i) => { box.value = CODE[i]!; });
    const fresh = (await rig.browser.snapshot(AG)).snapshot;
    assert.ok(!fresh.includes('made-up-Pass-77'), `${legend || 'no legend'}: the password`);
    assert.equal(masked(fresh), 7, `${legend || 'no legend'}: the password and the six boxes`);
    boxes[300]!.value = '7';
    rig.page.doc.fire('input', boxes[300]); // a key in the sheet, as the page's listener hears it
  }
});

test('a page full of short passwords: what is drawn around them is searched once, not once per field, and they stay hidden', async () => {
  const rig = await open(PAGES.vault);
  const fresh = (await rig.browser.snapshot(AG)).snapshot; // cut at its length, the screenshot is not
  assert.ok(!fresh.includes('pin-') && fresh.includes(TEXT) && masked(fresh) > 100);
  assert.equal((await rig.covered()).length, 2_000);
});

test('fields in the shadow roots of web components: typed by hand, by the page or from a secret, all hidden and covered', async () => {
  for (const name of ['shadow', 'digits', 'shadowDrawn'] as const) {
    const rig = await open(PAGES[name]);
    await rig.clean(await rig.byHand('48'), `${name}, half typed`);
    const drawn = rig.page.doc.body.deep('.box');
    assert.deepEqual(new Set(await rig.covered()), new Set([...rig.fields(), ...drawn.slice(0, 2)]), `${name}, the screenshot`);
    await rig.clean(await rig.byHand('1516', name === 'shadowDrawn' ? 0 : 2), name, 'You have 6 new letters since 2026'); // "481" was a whole value of the one field for a moment
  }
  // no key and no known code: only the fields' rule tells, across the edge of the shadow root
  for (const [name, code, fields] of [['digits', CODE + SECOND, 12], ['shadowLegend', 'KTQXWB', 6], ['shadowLabel', 'KTQXWB', 1]] as const) {
    const rig = await open(PAGES[name]);
    if (fields === 1) rig.fields()[0]!.value = code; else filled(rig.page.doc, code);
    const fresh = (await rig.browser.snapshot(AG)).snapshot;
    assert.equal(masked(fresh), fields, name);
    assert.doesNotMatch(fresh, /textbox[^\n]*: "?\w+"?$/m, name);
    assert.deepEqual(await rig.covered(), rig.fields(), name);
  }
});

test('a code half typed, taken back with backspace, and a second code', async () => {
  const rig = await open(PAGES.six);
  await rig.clean(await rig.byHand('4'), 'one digit');
  await rig.clean(await rig.byHand('81', 1), 'half');
  assert.equal(rig.held(), '481');
  await rig.clean(await rig.browser.batch(AG, { steps: Array.from({ length: 4 }, () => ({ action: 'press' as const, key: 'Backspace' })) }), 'backspace');
  assert.equal(rig.held(), '');
  const fresh = await rig.clean(await rig.type(SECOND), 'the second code');
  assert.equal(rig.held(), SECOND);
  assert.equal(masked(fresh), 6);
  // the same with fields nothing names: a part of the typed code is known too
  const plain = await open(PAGES.plain);
  await plain.type(CODE);
  for (const field of plain.fields().slice(2)) field.value = '';
  const half = (await plain.browser.snapshot(AG)).snapshot;
  assert.equal(leak(half), undefined);
  assert.ok(half.includes(TEXT));
});

test('the page puts the code into its title, address, console, a request and its answer: none of them shows it', async () => {
  const rig = await open(PAGES.six);
  await rig.type(CODE);
  const { page } = rig;
  page.emit.get('console')!({ type: () => 'log', text: () => `code ${CODE} boxes ${JSON.stringify([...CODE])}` });
  page.emit.get('console')!({ type: () => 'log', text: () => '6 letters in 2026' });
  const request = { url: () => `https://id.example/check?code=${CODE}`, method: () => 'POST', resourceType: () => 'fetch' };
  page.emit.get('request')!(request);
  page.emit.get('response')!({ request: () => request, status: () => 200, headers: () => ({ 'content-type': 'application/json' }), text: async () => JSON.stringify({ boxes: [...CODE], left: 6 }) });
  page.doc.title = `Code ${CODE}`;
  page.doc.url = `https://id.example/sign-in?code=${CODE}`;
  const state = await rig.browser.snapshot(AG);
  assert.equal(leak(`${state.title}\n${state.url}`), undefined, 'title and address');
  const [tab] = (await rig.browser.tabs(AG)).tabs;
  assert.equal(leak(`${tab!.title}\n${tab!.url}`), undefined, 'the list of tabs');
  const shot = await rig.browser.screenshot(AG);
  assert.equal(leak(`${shot.title}\n${shot.url}`), undefined, 'beside a screenshot');
  const logged = (await consoleOf(rig.browser, AG, {})).lines;
  assert.equal(leak(logged.join('\n')), undefined, 'console');
  assert.ok(logged.some((line) => line.includes('6 letters in 2026')), 'other log lines stay');
  const [listed] = (await networkOf(rig.browser, AG, {})).lines;
  assert.equal(leak(listed!), undefined, 'network');
  const answer = (await networkOf(rig.browser, AG, { requestId: listed!.split(' ')[0] })).lines.join('\n');
  assert.equal(leak(answer), undefined, 'a request\'s body');
  assert.ok(answer.includes('"left":6'), 'the rest of the body stays');
  const all = 'Array.from(document.querySelectorAll("input"), (box) => box.value)';
  for (const expression of [`${all}.join("")`, all]) assert.equal(leak((await evaluate(rig.browser, AG, { expression })).text), undefined, expression);
  assert.equal((await evaluate(rig.browser, AG, { expression: '"6 of 2026"' })).text, '6 of 2026');
  page.doc.url = `https://id.example/done/${CODE}`;
  assert.equal(leak((await evaluate(rig.browser, AG, { expression: '1' })).url), undefined, 'the address beside eval');
});

test('two codes on one page, and a code in a frame', async () => {
  const two = await open(PAGES.two);
  await two.clean(await two.type(CODE), 'the first');
  const fresh = await two.clean(await two.type(SECOND, 6), 'the second');
  assert.equal(two.held(), CODE + SECOND);
  assert.equal(masked(fresh), 12);
  assert.equal((await two.covered()).length, 12);

  const frame = await open(PAGES.frame);
  assert.equal(masked(await frame.clean(await frame.type(CODE), 'frame')), 6);
  assert.deepEqual(await frame.covered(), frame.fields());
});

test('one see-through field over six drawn boxes: the field and the boxes are hidden, half typed and whole', async () => {
  const rig = await open(PAGES.drawn);
  for (const part of ['4', '48']) {
    await rig.browser.batch(AG, { steps: [{ action: 'fill', target: { ref: `e${rig.fields()[0]!.node}` }, value: '' }] });
    await rig.clean(await rig.byHand(part), `drawn ${part}`);
  }
  await rig.browser.batch(AG, { steps: [{ action: 'fill', target: { ref: `e${rig.fields()[0]!.node}` }, value: '' }] });
  // one field typed key by key is remembered from its third character on (a card's check number is no longer), so "room 481" goes here
  await rig.clean(await rig.type(CODE), 'drawn', 'You have 6 new letters since 2026, room ');
  assert.equal((await rig.covered()).length, 7);
  // a label around field and boxes makes the digits part of the field's name
  const label = await open(() => PAGES.drawn(true));
  assert.doesNotMatch((await label.byHand('48')).snapshot, /textbox[^\n]*4 ?8/);
  // one digit stands elsewhere too: only the box beside the field is the code's
  const near = maskCodes(['- generic [ref=e1]: "4"', '- paragraph [ref=e2]: Stars', '- textbox "Code" [ref=e3]: "4"', '- generic [ref=e4]: "4"'].join('\n'), { groups: [], shown: ['4'] }).split('\n');
  assert.deepEqual(near.map((line) => line.endsWith(PASSWORD_MASK)), [false, false, true, true]);
});

test('a puzzle\'s grid of one-digit fields stays readable, also after a code was typed elsewhere', async () => {
  const rig = await open(PAGES.grid);
  const { session } = await rig.browser.tabOf(AG);
  session.hidden.typed(SECOND);
  const { snapshot } = await rig.browser.snapshot(AG);
  assert.equal((snapshot.match(/textbox[^\n]*: "\d"$/gm) ?? []).length, 54);
  assert.equal(masked(snapshot), 0);
  assert.deepEqual(await rig.covered(), []);
});

test('a page that leaves on the last digit: the code is known from the fields before they went', async () => {
  const rig = await open(PAGES.six);
  await rig.byHand(CODE);
  rig.page.doc = new Doc(h('body', {}, h('p', {}, TEXT), h('p', {}, `Your code ${CODE} was accepted.`)));
  const { snapshot } = await rig.browser.snapshot(AG);
  assert.equal(leak(snapshot), undefined);
  assert.ok(snapshot.includes('was accepted') && snapshot.includes(TEXT));
  // gone before the step's own look: what the observer told while the fields still stood is all there is
  const next = () => new Doc(h('body', {}, h('p', {}, TEXT), h('p', {}, `Your code ${CODE} was accepted.`)));
  for (const name of ['six', 'shadow'] as const) {
    const quick = await open(PAGES[name]);
    quick.fields()[5]!.onInput = () => { quick.page.doc = next(); };
    const acted = await quick.byHand(CODE);
    assert.ok(acted.snapshot.includes('was accepted'), name);
    assert.equal(leak(acted.snapshot), undefined, name);
    // filled in without a key and sent off at once
    const sent = await open(PAGES[name]);
    filled(sent.page.doc, CODE).fire('submit');
    sent.page.doc = next();
    assert.equal(leak((await sent.browser.snapshot(AG)).snapshot), undefined, `${name}, sent off`);
  }
});

test('fields that only look alike stay: a quantity each, one letter each of a name, a rating', async () => {
  const shop = () => { const doc = new Doc(h('body', {}, ...['Apples', 'Pears', 'Plums'].map((name) => h('div', {}, h('input', { type: 'number', 'aria-label': name }))))); doc.fields().forEach((field, i) => { field.value = String(i + 2); }); return doc; };
  const cross = () => { const doc = new Doc(h('body', {}, ...[...'CLOUD'].map(() => h('input', { maxlength: '1' })))); doc.fields().forEach((field, i) => { field.value = 'CLOUD'[i]!; }); return doc; };
  for (const make of [shop, cross]) assert.equal(masked((await (await open(make)).browser.snapshot(AG)).snapshot), 0);
});

test('maskCodes hides a box only as its own line\'s value, in a one-line change list too', () => {
  const group = { groups: [['4', '8', '1', '', '', '']], shown: [] };
  const text = ['- text: "4"', '- paragraph [ref=e1]: 8 of 1', ...['4', '8', '1'].map((char, i) => `- textbox "Digit ${i + 1}" [ref=e${i + 2}]: "${char}"`), '- textbox "Digit 4" [ref=e5]', '- textbox "Digit 5" [ref=e6]', '- textbox "Digit 6" [ref=e7]', '- button "8" [ref=e8]'].join('\n');
  const out = maskCodes(text, group).split('\n');
  assert.deepEqual([out[0], out[1], out[8]], ['- text: "4"', '- paragraph [ref=e1]: 8 of 1', '- button "8" [ref=e8]']);
  assert.equal(out.slice(2, 5).filter((line) => line.endsWith(PASSWORD_MASK)).length, 3);
  assert.equal(maskCodes('+ textbox "Digit 2" [ref=e3]: "8"', group), `+ textbox "Digit 2" [ref=e3]: ${PASSWORD_MASK}`);
  assert.equal(maskCodes('+ text: "8"', group), '+ text: "8"');
});

test('what a session remembers of a code: the whole one is looked for everywhere, never one of its digits', () => {
  const hidden = new HiddenFields();
  hidden.learn(['6', '20', ['4', '8', '1', '', '', '']]);
  assert.equal(hidden.redact(TEXT), TEXT, 'one digit, two digits and half a code are no pattern');
  assert.deepEqual(hidden.known(), []);
  hidden.learn([[...CODE]]);
  assert.deepEqual(hidden.known(), [CODE]);
  assert.equal(hidden.redact(TEXT), TEXT);
  for (const spelled of [CODE, [...CODE].join(' '), [...CODE].join('\n'), JSON.stringify([...CODE]), [...CODE].map((char, i) => `b${i}=${char}`).join('&'), JSON.stringify(Object.fromEntries([...CODE].map((char, i) => [`b${i}`, char])))]) {
    assert.equal(leak(hidden.redact(spelled)), undefined, spelled);
    assert.equal(leak(hidden.redactCodes(spelled)), undefined, spelled);
  }
  const typed = new HiddenFields();
  typed.typed('Springfield');
  typed.typed('Berlin 5');
  assert.equal(typed.redact('Springfield, Berlin 5'), 'Springfield, Berlin 5', 'a stored town or name is no code');
});

test('where a known code stands in boxes: whole or in part, never a grid', () => {
  assert.deepEqual(spelledAt(['4', '8', '1', '', '', ''], CODE), [0, 1, 2]);
  assert.deepEqual(spelledAt(['4', '8', '', '', '', ''], CODE), [], 'two alike may be quantities');
  assert.deepEqual(spelledAt(['4', '8', '', '', '', ''], CODE, true), [0, 1], 'boxes for one character each: any part');
  assert.deepEqual(spelledAt([...'48123481', ...'9348122'], CODE), [], 'a grid needs the whole code');
  assert.equal(holdsCode(['4', '8', '', ''], false, [CODE]), true);
  assert.equal(holdsCode(['2', '3', '', ''], false, [CODE]), false);
});
