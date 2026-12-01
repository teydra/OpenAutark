// The side tab's screenshot paints over password, card and code fields before it leaves (main/side-driver/redact.ts,
// feedback BFBC9813): a synthetic DOM (as DOM.getDocument gives it, with shadow roots and frames) on the fake debugger,
// and a real bitmap whose bytes are what the "JPEG" carries – so the assertions read the pixels that would go out.
// Fields: autocomplete, name, label, aria-label and labelledby; a frame that holds one or cannot be read is covered
// whole. Fail closed: no picture when fields cannot be read or placed, move meanwhile, or pixels cannot be reached.
// Owns: these assertions only. Never: Electron, a real browser, real pages or card data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenshot } from '../../../src/main/side-driver/read.ts';
import { coveredNodes, type DomNode, type FromBitmap } from '../../../src/main/side-driver/redact.ts';
import { SideTab } from '../../../src/main/side-driver/tab.ts';
import type { SideBrowserCall } from '../../../src/shared/model/side-browser.ts';
import { FakeContents, pageHandlers } from './side-driver-fakes.ts';

type Extra = Partial<Pick<DomNode, 'children' | 'shadowRoots' | 'shadowRootType' | 'contentDocument'>>;
const el = (backendNodeId: number, name: string, attrs: Record<string, string> = {}, extra: Extra = {}): DomNode =>
  ({ nodeType: 1, nodeName: name.toUpperCase(), localName: name, backendNodeId, attributes: Object.entries(attrs).flat(), ...extra });
const text = (value: string): DomNode => ({ nodeType: 3, nodeName: '#text', nodeValue: value, backendNodeId: 0 });
const doc = (...children: DomNode[]): DomNode => ({ nodeType: 9, nodeName: '#document', backendNodeId: 1, children });

test('which elements are covered: secret fields by attribute or label, closed shadow roots, frames that hold one or cannot be read', () => {
  const page = doc(el(2, 'html', {}, {
    children: [
      el(10, 'input', { autocomplete: 'cc-number' }),
      el(11, 'input', { name: 'cvc' }),
      el(12, 'label', { for: 'k' }, { children: [text('Kartennummer')] }),
      el(13, 'input', { id: 'k' }),
      el(14, 'label', {}, { children: [text('Gültig bis'), el(15, 'select')] }),
      el(16, 'span', { id: 'say' }, { children: [text('Sicherheitscode')] }),
      el(17, 'input', { 'aria-labelledby': 'say' }),
      el(18, 'input', { placeholder: 'MM / JJ' }),
      el(19, 'div', { role: 'textbox', 'aria-label': 'Card number' }),
      el(20, 'input', { type: 'password' }),
      el(30, 'input', { type: 'email', autocomplete: 'email', 'aria-label': 'E-Mail' }),
      el(31, 'input', { name: 'city', 'aria-label': 'Ort' }),
      el(32, 'input', { type: 'submit', name: 'cvc' }),
      el(33, 'p', {}, { children: [text('Kartennummer')] }),
      el(40, 'pay-field', {}, { shadowRoots: [{ ...doc(el(41, 'input', { autocomplete: 'cc-exp' })), nodeType: 11, shadowRootType: 'closed' }] }),
      el(42, 'input', { type: 'text' }, { shadowRoots: [{ ...doc(el(43, 'input', { type: 'password' })), nodeType: 11, shadowRootType: 'user-agent' }] }),
      el(50, 'iframe', { src: 'https://pay.example/card' }), // another process: no document to read
      el(51, 'iframe', {}, { contentDocument: doc(el(52, 'input', { autocomplete: 'cc-csc' })) }),
      el(53, 'iframe', {}, { contentDocument: doc(el(54, 'input', { name: 'city' })) }),
      el(55, 'iframe', {}, { contentDocument: doc(el(56, 'iframe', { src: 'https://other.example/' })) }),
      el(57, 'embed', { src: 'a.pdf', type: 'application/pdf' }),
      el(58, 'object', { data: 'https://other.example/widget' }),
      el(59, 'object', {}),
    ],
  }));
  assert.deepEqual(coveredNodes(page), [10, 11, 13, 15, 17, 18, 19, 20, 41, 50, 51, 55, 58]);
});

const W = 400, H = 300, GREY = 200;

/** A picture with real pixels (BGRA, all grey); its "JPEG" is those bytes, so a test reads what would leave. */
function picture(width: number, height: number, data: Buffer = Buffer.alloc(width * height * 4, GREY)): any {
  return {
    isEmpty: () => false, getSize: () => ({ width, height }), toBitmap: () => data, toJPEG: () => data,
    resize: (to: { width: number; height: number }) => picture(to.width, to.height),
  };
}

type Rects = Record<number, number[][]>;
interface Setup { fields?: DomNode[]; rects?: Rects; zoom?: number; scale?: number }

function rig(setup: Setup = {}) {
  const contents = new FakeContents({ now: 1000 });
  const dbg = contents.debugger;
  pageHandlers(dbg, { tree: [] });
  const state = { fields: setup.fields ?? [el(10, 'input', { autocomplete: 'cc-number' }), el(11, 'input', { name: 'city' })], rects: setup.rects ?? { 10: [[40, 50, 140, 70]], 11: [[40, 200, 140, 220]] } };
  dbg.handlers['DOM.getDocument'] = () => ({ root: doc(...state.fields) });
  dbg.handlers['DOM.resolveNode'] = (p) => ({ object: { objectId: `obj-${p.backendNodeId}` } });
  dbg.handlers['Runtime.callFunctionOn'] = (p) => ({ result: { value: state.rects[Number(String(p.objectId).slice(4))] ?? [] } });
  dbg.handlers['Page.getLayoutMetrics'] = () => ({ cssVisualViewport: { clientWidth: W, clientHeight: H, scale: setup.scale ?? 1 } });
  contents.getZoomFactor = () => setup.zoom ?? 1;
  const captured: unknown[] = [];
  contents.capturePage = async (rect?: { width: number; height: number }) => { captured.push(rect); return picture((rect?.width ?? W) * 2, (rect?.height ?? H) * 2); }; // a 2× screen
  const tab = new SideTab('web-1', contents, { now: () => 1000, person: () => {} });
  const made: Array<{ width: number; height: number }> = [];
  const fromBitmap: FromBitmap = async (data, size) => { made.push(size); return picture(size.width, size.height, data); };
  const shoot = (extra: Partial<SideBrowserCall> = {}) => screenshot(tab, { action: 'screenshot', agent: { id: 'ag_1', name: 'Ada' }, ...extra } as SideBrowserCall, fromBitmap);
  return { contents, dbg, state, tab, captured, made, shoot };
}

/** The pixel (x, y) of the picture that left: 'black', 'page' or the bytes. */
function pixel(shot: { image?: { data: string; width: number } }, x: number, y: number): string {
  const data = Buffer.from(shot.image!.data, 'base64');
  const bytes = [...data.subarray((y * shot.image!.width + x) * 4, (y * shot.image!.width + x) * 4 + 4)].join(',');
  return bytes === '0,0,0,255' ? 'black' : bytes === `${GREY},${GREY},${GREY},${GREY}` ? 'page' : bytes;
}

test('the picture that leaves has the card field black (with a 3 px margin) and the rest untouched', async () => {
  const r = rig();
  const shot = await r.shoot();
  assert.deepEqual([shot.image!.width, shot.image!.height, r.made.length], [W, H, 1]);
  for (const [x, y] of [[40, 50], [139, 69], [90, 60], [37, 47], [142, 72]]) assert.equal(pixel(shot, x!, y!), 'black', `${x},${y}`);
  for (const [x, y] of [[36, 60], [143, 60], [90, 46], [90, 73], [90, 210], [0, 0], [W - 1, H - 1]]) assert.equal(pixel(shot, x!, y!), 'page', `${x},${y}`);
  assert.match(shot.text!, /Black areas cover password, card and code fields/);
  assert.deepEqual(r.captured, [{ x: 0, y: 0, width: W, height: H }], 'the rect is named: no scrollbar shifts the picture');
  assert.equal(r.dbg.named('DOM.getDocument').length, 2, 'read before and after the picture');
  assert.deepEqual(r.dbg.named('DOM.getDocument')[0]!.params, { depth: -1, pierce: true });
});

test('scaled, a region and page zoom: the black area follows the picture', async () => {
  const scaled = await rig().shoot({ maxEdge: 200 });
  assert.deepEqual([scaled.image!.width, scaled.image!.height], [200, 150]);
  assert.equal(pixel(scaled, 20, 25), 'black');
  assert.equal(pixel(scaled, 69, 34), 'black');
  assert.equal(pixel(scaled, 80, 30), 'page');
  const r = rig({ zoom: 1.5 });
  const part = await r.shoot({ region: { x: 100, y: 40, width: 200, height: 100 } });
  assert.deepEqual(r.captured, [{ x: 150, y: 60, width: 300, height: 150 }]);
  assert.deepEqual([part.image!.width, part.image!.height], [200, 100]);
  assert.equal(pixel(part, 0, 10), 'black', 'the field\'s part inside the region');
  assert.equal(pixel(part, 39, 29), 'black');
  assert.equal(pixel(part, 43, 20), 'page');
});

test('a frame of another site is covered whole; several rects all count; an element that is not rendered has none', async () => {
  const r = rig({ fields: [el(50, 'iframe', { src: 'https://pay.example/' }), el(10, 'input', { autocomplete: 'cc-csc' }), el(12, 'input', { type: 'password' })], rects: { 50: [[200, 100, 360, 200]], 10: [[10, 10, 30, 20], [10, 30, 30, 40]], 12: [] } });
  const shot = await r.shoot();
  for (const [x, y] of [[200, 100], [359, 199], [20, 15], [20, 35]]) assert.equal(pixel(shot, x!, y!), 'black', `${x},${y}`);
  assert.equal(pixel(shot, 100, 100), 'page');
});

test('nothing secret on the page: the picture is unchanged', async () => {
  const r = rig({ fields: [el(11, 'input', { name: 'city' })] });
  const shot = await r.shoot();
  assert.equal(r.made.length, 0);
  assert.equal(pixel(shot, 90, 60), 'page');
  assert.deepEqual(r.captured, [undefined]);
  assert.doesNotMatch(shot.text!, /Black areas/);
});

test('a field that moved while the picture was taken: taken again, painted where it is now', async () => {
  const r = rig();
  const capture = r.contents.capturePage.bind(r.contents);
  r.contents.capturePage = async (rect?: any) => { if (!r.captured.length) r.state.rects = { 10: [[40, 150, 140, 170]] }; return capture(rect); };
  const shot = await r.shoot();
  assert.equal(r.captured.length, 2);
  assert.equal(pixel(shot, 90, 160), 'black');
});

test('a field that appears while the picture is taken: taken again with it covered', async () => {
  const r = rig({ fields: [] });
  const capture = r.contents.capturePage.bind(r.contents);
  r.contents.capturePage = async (rect?: any) => { r.state.fields = [el(10, 'input', { autocomplete: 'cc-number' })]; return capture(rect); };
  const shot = await r.shoot();
  assert.equal(r.captured.length, 2);
  assert.equal(pixel(shot, 90, 60), 'black');
});

const NONE = /No screenshot: .*could not be painted over/;

test('fail closed: fields that cannot be read or placed give no picture', async () => {
  const unread = rig();
  unread.dbg.handlers['DOM.getDocument'] = () => { throw new Error('Object reference chain is too long'); };
  await assert.rejects(unread.shoot(), NONE);
  const empty = rig();
  empty.dbg.handlers['DOM.getDocument'] = () => ({});
  await assert.rejects(empty.shoot(), NONE);
  const gone = rig();
  gone.dbg.handlers['DOM.resolveNode'] = () => { throw new Error('No node with given id found'); };
  await assert.rejects(gone.shoot(), NONE);
  const unplaced = rig();
  unplaced.dbg.handlers['Runtime.callFunctionOn'] = () => ({ exceptionDetails: { text: 'boom' } });
  await assert.rejects(unplaced.shoot(), NONE);
  for (const r of [unread, empty, gone, unplaced]) assert.equal(r.captured.length, 0, 'no picture was even taken');
});

test('fail closed: moving fields, pinch zoom, a failing capture (no CDP picture instead) or unreachable pixels', async () => {
  const moving = rig();
  const capture = moving.contents.capturePage.bind(moving.contents);
  moving.contents.capturePage = async (rect?: any) => { const y = 50 + 20 * (moving.captured.length + 1); moving.state.rects = { 10: [[40, y, 140, y + 20]] }; return capture(rect); };
  await assert.rejects(moving.shoot(), /kept moving/);
  assert.equal(moving.captured.length, 3);
  const pinched = rig({ scale: 2 });
  await assert.rejects(pinched.shoot(), /pinch-zoomed/);
  const refused = rig();
  refused.contents.capturePage = async () => { throw new Error('UnknownVizError'); };
  await assert.rejects(refused.shoot(), /cannot be captured/);
  assert.equal(refused.dbg.named('Page.captureScreenshot').length, 0);
  const opaque = rig();
  opaque.contents.capturePage = async () => ({ ...picture(W, H), toBitmap: undefined });
  await assert.rejects(opaque.shoot(), /pixels could not be reached/);
  const short = rig();
  short.contents.capturePage = async () => picture(W, H, Buffer.alloc(16));
  await assert.rejects(short.shoot(), /pixels could not be reached/);
});
