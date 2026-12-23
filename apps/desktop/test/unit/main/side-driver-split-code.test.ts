// A one-time code split over one-digit fields in a side tab (23.12.2026): the whole SideDriver on the small page of
// test/unit/browser/split-code-page.ts, whose documents run the driver's real page script and answer its DevTools commands.
// No digit of the code in the act's changes, a snapshot, the page's text, title and address, console, network, eval or a
// step's error, all boxes named for the screenshot, and the text around stays.
// Owns: these assertions only. Never: Electron, a real page or a real code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BINDING } from '../../../src/main/side-driver/cdp.ts';
import { hiddenNodes } from '../../../src/main/side-driver/codes.ts';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { pageScript } from '../../../src/main/side-driver/page-script.ts';
import { evaluate, takeLook } from '../../../src/main/side-driver/read.ts';
import { coveredNodes, type DomNode } from '../../../src/main/side-driver/redact.ts';
import { axTree, CODE, El, h, Doc, filled, leak, PAGES, SECOND, TEXT } from '../browser/split-code-page.ts';
import { snapshotLines } from '../../../src/main/side-driver/snapshot.ts';
import type { SideTab } from '../../../src/main/side-driver/tab.ts';
import { FakeContents, fakeBrowser, pageHandlers } from './side-driver-fakes.ts';

const agent = { id: 'ag_ada', name: 'Ada' };

async function open(make: () => Doc) {
  const doc = make();
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  contents.url = doc.url; contents.title = doc.title;
  const dbg = contents.debugger;
  pageHandlers(dbg, { tree: [] });
  doc.win[BINDING] = (payload: string) => dbg.report(JSON.parse(payload));
  doc.run(`${pageScript(BINDING)};0`);
  const nodes = new Map<string, number>();
  dbg.handlers['Runtime.evaluate'] = ({ expression }) => {
    if (!String(expression).startsWith('__wfSide.passwords(')) return { result: { value: doc.run(expression) } };
    (doc.win as any).held = undefined;
    doc.run(`globalThis.held = ${expression}; 0`);
    [...doc.win.held].forEach((item: any, i: number) => nodes.set(`held-${i}`, item instanceof El ? item.node : item.id));
    return { result: { objectId: `list-${doc.win.held.length}` } };
  };
  dbg.handlers['Runtime.getProperties'] = ({ objectId }) => ({ result: Array.from({ length: Number(objectId.slice(5)) }, (_, i) => ({ name: String(i), value: { objectId: `held-${i}` } })) });
  dbg.handlers['DOM.describeNode'] = ({ objectId }) => ({ node: { backendNodeId: nodes.get(objectId) } });
  dbg.handlers['Accessibility.getFullAXTree'] = () => ({ nodes: axTree(doc.body) });
  const resolve = dbg.handlers['DOM.resolveNode']!;
  dbg.handlers['DOM.resolveNode'] = (p) => { doc.focused = doc.fields().find((field) => field.node === p.backendNodeId) ?? doc.focused; return resolve(p); };
  dbg.handlers['Input.insertText'] = ({ text }) => { doc.type(text); return {}; };
  dbg.handlers['Input.dispatchKeyEvent'] = (p) => {
    if (p.type === 'keyUp') return {};
    if (p.key === 'Backspace') doc.backspace(); else if (p.text) doc.type(p.text);
    return {};
  };
  const browser = fakeBrowser({ 'web-1': contents });
  const driver = new SideDriver({ browser: () => browser, pointer: () => {}, person: () => ({ kind: 'person', id: 'owner', name: 'Lukas' }), now: () => clock.now, sleep: async (ms) => { clock.now += ms; } });
  driver.tab('web-1', contents as never);
  const tab: SideTab = (driver as any).tabs.get('web-1');
  const call = (input: object) => driver.call({ agent, ...input } as never);
  await call({ action: 'snapshot' });
  const type = (value: string, nth = 0, secret = true) => call({ action: 'act', steps: [{ action: 'type', ref: `s${doc.fields()[nth]!.node}`, value, ...(secret ? { secret: true } : {}) }] });
  /** Everything an agent reads after a step, checked. */
  const clean = async (acted: Awaited<ReturnType<typeof type>>, where: string, stays = TEXT) => {
    assert.equal(acted.ok, true, `${where}: ${acted.error}`);
    assert.equal(leak(JSON.stringify(acted.changes ?? '').replaceAll('\\n', '\n').replaceAll('\\"', '"')), undefined, `${where}: the change list`);
    const look = await call({ action: 'snapshot', full: true });
    assert.equal(look.ok, true, `${where}: ${look.error}`);
    const fresh = look.text!;
    assert.equal(leak(fresh), undefined, `${where}: a snapshot`);
    assert.ok(fresh.includes(TEXT), `${where}: the text on the page stays`);
    const page = await call({ action: 'text' });
    assert.equal(page.ok, true, `${where}: ${page.error}`);
    const read = page.text!;
    assert.equal(leak(read), undefined, `${where}: the page's text`);
    assert.ok(read.includes(stays), `${where}: the text on the page stays in its text`);
    return fresh;
  };
  const held = () => doc.fields().map((field) => field.value).join('');
  return { doc, contents, dbg, browser, tab, call, type, clean, held, hidden: async () => (await hiddenNodes(tab)).ids };
}
const masked = (snapshot: string) => (snapshot.match(/\[hidden\]/g) ?? []).length;

test('six one-digit fields, named or not, a code typed from a secret: all six hidden and covered, the text stays', async () => {
  for (const name of ['six', 'bare', 'plain'] as const) {
    const rig = await open(PAGES[name]);
    const fresh = await rig.clean(await rig.type(CODE), name);
    assert.equal(rig.held(), CODE, name);
    assert.equal(masked(fresh), 6, name);
    const ids = await rig.hidden();
    assert.ok(rig.doc.fields().every((field) => ids.has(field.node)), `${name}: every box is named for the screenshot`);
    assert.equal(ids.size, 6, `${name}: and nothing else`);
  }
});

test('half typed, taken back, a second code; two codes on one page', async () => {
  const rig = await open(PAGES.six);
  await rig.clean(await rig.type('4', 0, false), 'one digit');
  await rig.clean(await rig.type('81', 1, false), 'half');
  assert.equal(rig.held(), '481');
  for (let i = 0; i < 4; i++) await rig.call({ action: 'act', steps: [{ action: 'press', key: 'Backspace' }] });
  assert.equal(rig.held(), '');
  await rig.clean(await rig.type(SECOND), 'the second code');
  assert.equal(rig.held(), SECOND);

  const two = await open(PAGES.two);
  await two.type(CODE);
  assert.equal(masked(await two.clean(await two.type(SECOND, 6), 'two')), 12);
});

test('fields in the shadow roots of web components, typed by hand: hidden from the first digit on', async () => {
  for (const name of ['shadow', 'digits', 'shadowDrawn'] as const) {
    const rig = await open(PAGES[name]);
    await rig.clean(await rig.type('48', 0, false), `${name}, half typed`);
    const ids = await rig.hidden();
    assert.ok(rig.doc.fields().every((field) => ids.has(field.node)), `${name}: every box is named for the screenshot`);
    await rig.clean(await rig.type('1516', name === 'shadowDrawn' ? 0 : 2, false), name, 'You have 6 new letters since 2026');
  }
});

test('title, address, the list of tabs, console, network and eval show no digit of a typed code', async () => {
  const rig = await open(PAGES.six);
  await rig.type(CODE);
  rig.contents.url = `https://id.example/sign-in?code=${CODE}`;
  rig.contents.title = `Code ${CODE}`;
  Object.assign(rig.browser.pages[0]!, { url: rig.contents.url, title: rig.contents.title });
  rig.dbg.emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: `code ${CODE} boxes ${JSON.stringify([...CODE])}` }] });
  rig.dbg.emit('Runtime.consoleAPICalled', { type: 'log', args: [{ type: 'string', value: '6 letters in 2026' }] });
  rig.dbg.emit('Network.requestWillBeSent', { requestId: 'r1', type: 'Fetch', timestamp: 1, request: { url: `https://id.example/check?code=${CODE}`, method: 'POST' } });
  for (const action of ['snapshot', 'tabs', 'console', 'network']) {
    const out = await rig.call({ action, full: true });
    assert.equal(out.ok, true, `${action}: ${out.error}`);
    assert.equal(leak(JSON.stringify(out)), undefined, action);
  }
  assert.match(JSON.stringify(await rig.call({ action: 'console' })), /6 letters in 2026/);
  for (const expression of ['Array.from(document.querySelectorAll("input"), (box) => box.value).join("")', 'Array.from(document.querySelectorAll("input"), (box) => box.value)']) assert.equal(leak(await evaluate(rig.tab, expression)), undefined, expression);
  assert.match(await evaluate(rig.tab, '"6 of 2026"'), /6 of 2026/);
});

test('one see-through field over six drawn boxes: the field, the boxes and their text are hidden', async () => {
  const rig = await open(PAGES.drawn);
  const half = await rig.clean(await rig.type('48', 0, false), 'half');
  assert.doesNotMatch(half.replace(TEXT, ''), /4 ?8/, 'the drawn digits, joined to one text line');
  rig.doc.fields()[0]!.value = '';
  await rig.clean(await rig.type(CODE), 'drawn', 'You have 6 new letters since 2026, room ');
  const ids = await rig.hidden();
  assert.ok(rig.doc.body.querySelectorAll('[class="box"]').every((box) => ids.has(box.node)));
  const nodes = [{ nodeId: '1', role: { value: 'RootWebArea' }, name: { value: '' }, childIds: ['2', '3'] }, ...['2', '3'].map((nodeId) => ({ nodeId, parentId: '1', backendDOMNodeId: Number(nodeId), role: { value: 'listitem' }, name: { value: '4' } }))];
  assert.deepEqual(snapshotLines(nodes, { secret: new Set([3]) }).lines, ['- listitem "4" [ref=s2]', '- listitem "[hidden]" [ref=s3]'], 'a box named by its digit; another "4" stays');
});

test('a code the page filled in itself is known from the first look on: its fields gone, and in the title and address a step changed', async () => {
  const rig = await open(() => filled(PAGES.bare(), CODE));
  rig.doc.body.childNodes = [];
  rig.doc.body.append(h('p', {}, TEXT));
  rig.doc.body.append(h('p', {}, `Your code ${CODE} was accepted.`));
  const { text } = await rig.call({ action: 'snapshot', full: true });
  assert.ok(text!.includes('was accepted') && text!.includes(TEXT));
  assert.equal(leak(text!), undefined);
  // the look a change list is made from
  rig.contents.url = `https://id.example/done/${CODE}`;
  rig.contents.title = `Code ${CODE}`;
  const { look } = await takeLook(rig.tab);
  assert.equal(leak(`${look.url}\n${look.title}`), undefined);
});

test('a page that does not tell what is on it: its secret fields are looked for all the same', async () => {
  const rig = await open(PAGES.six);
  const answer = rig.dbg.handlers['Runtime.evaluate']!;
  rig.dbg.handlers['Runtime.evaluate'] = (p) => { if (String(p.expression).startsWith('__wfSide.facts()')) throw new Error('no answer'); return answer(p); };
  await rig.clean(await rig.type('481', 0, false), 'half');
});

test('a page that never names its secret fields shows no value of any field, and its text stays', async () => {
  for (const fail of [() => { throw new Error('no answer'); }, () => ({ result: { objectId: 'error' }, exceptionDetails: { text: 'Uncaught' } })]) {
    const rig = await open(PAGES.six);
    rig.doc.fields().forEach((field, at) => { field.value = CODE[at]!; });
    const answer = rig.dbg.handlers['Runtime.evaluate']!;
    rig.dbg.handlers['Runtime.evaluate'] = (p) => (String(p.expression).startsWith('__wfSide.passwords(') ? fail() : answer(p));
    const { text, error } = await rig.call({ action: 'snapshot', full: true });
    assert.equal(error, undefined);
    assert.equal(masked(text!), 6);
    assert.ok(text!.includes('2026'));
  }
});

test('a grid of one-digit fields stays readable, also after a code was typed in this tab', async () => {
  const rig = await open(PAGES.grid);
  rig.tab.hidden.typed(SECOND);
  const { text, error } = await rig.call({ action: 'snapshot', full: true });
  assert.equal(error, undefined);
  assert.equal(masked(text!), 0);
  assert.equal((text!.match(/textbox[^\n]*: \d$/gm) ?? []).length, 54);
  assert.equal((await rig.hidden()).size, 0);
});

test('a field that does not take a stored code: the error does not repeat it', async () => {
  const rig = await open(() => new Doc(h('body', {}, h('input', { type: 'date', 'aria-label': 'Day' }))));
  const before = rig.dbg.handlers['Runtime.callFunctionOn']!;
  rig.dbg.handlers['Runtime.callFunctionOn'] = (p) => (String(p.functionDeclaration).includes('editable') ? { result: { value: { editable: true, disabled: false, readonly: false, direct: true } } } : String(p.functionDeclaration).includes('isConnected') ? before(p) : { result: { value: false } });
  const out = await rig.call({ action: 'act', steps: [{ action: 'fill', ref: `s${rig.doc.fields()[0]!.node}`, value: 'Tr0ub4dor', secret: true }] });
  assert.match(JSON.stringify(out), /did not take the stored secret/);
  assert.doesNotMatch(JSON.stringify(out), /Tr0ub/);
});

let next = 10;
const el = (name: string, attrs: Record<string, string> = {}, extra: Partial<DomNode> = {}): DomNode => ({ nodeType: 1, nodeName: name.toUpperCase(), localName: name, backendNodeId: next++, attributes: Object.entries(attrs).flat(), ...extra });
const page = (...children: DomNode[]): DomNode => ({ nodeType: 9, nodeName: '#document', backendNodeId: 1, children });
const six = (attrs: Record<string, string>, first: Record<string, string> = {}) => Array.from({ length: 6 }, (_, i) => el('input', { ...attrs, ...(i ? {} : first) }));

test('the screenshot covers a split code in a shadow root box by box, in a frame as a whole; quantities stay', () => {
  const boxes = six({ maxlength: '1', inputmode: 'numeric' }, { 'aria-label': 'Verification code, digit 1' });
  const shadow = el('otp-field', {}, { shadowRoots: [{ ...page(...boxes), nodeType: 11, shadowRootType: 'closed' }] });
  assert.deepEqual(coveredNodes(page(shadow)), boxes.map((box) => box.backendNodeId));
  const frame = el('iframe', {}, { contentDocument: page(...six({ maxlength: '1', inputmode: 'numeric' })) });
  assert.deepEqual(coveredNodes(page(frame)), [frame.backendNodeId]);
  const wide = el('iframe', {}, { contentDocument: page(...six({ type: 'number' })) });
  assert.deepEqual(coveredNodes(page(wide)), [], 'number fields may be quantities');
  assert.deepEqual(coveredNodes(page(wide), true), [wide.backendNodeId], 'until a code was typed in this tab');
});
