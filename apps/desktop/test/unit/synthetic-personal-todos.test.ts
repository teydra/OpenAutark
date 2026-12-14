import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPersonalTodos } from '../fixtures/personal-todos/personal-todos.mjs';

// A deliberately tiny DOM: render and change events are exercised without app state or dependencies.
class Element {
  tag: string;
  ownerDocument: FakeDocument;
  children: Element[] = [];
  textContent = '';
  listeners: Record<string, () => void> = {};
  attributes: Record<string, string> = {};
  type = '';
  checked = false;
  constructor(tag: string, doc: FakeDocument) { this.tag = tag; this.ownerDocument = doc; }
  append(...children: Element[]) { this.children.push(...children); }
  replaceChildren(...children: Element[]) { this.children = children; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  addEventListener(name: string, fn: () => void) { this.listeners[name] = fn; }
  fire(name: string) { this.listeners[name]?.(); }
}
interface FakeDocument { createElement(tag: string): Element }
function setup() {
  const doc: FakeDocument = { createElement: (tag: string) => new Element(tag, doc) };
  const root = new Element('main', doc), actions: { id: string; done: boolean }[] = [];
  return { root, actions, view: createPersonalTodos(root, action => actions.push(action)) };
}
function elements(node: Element): Element[] { return [node, ...node.children.flatMap(elements)]; }
function text(root: Element) { return elements(root).map(e => e.textContent).join(' '); }
const aRows = [{ kind: 'todo', id: 'a', title: 'Amber kite', done: false }];
const bRows = [{ kind: 'todo', id: 'b', title: 'Blue lantern', done: true }];

test('synthetic to-dos render as labelled native checkboxes; callback is explicit', () => {
  const { root, view, actions } = setup();
  const a = view.switchSession('A');
  assert.equal(view.accept({ ...a, rows: aRows }), true);
  assert.match(text(root), /Amber kite/);
  const label = elements(root).find(e => e.tag === 'label');
  assert.ok(label);
  const box = label.children[0];
  assert.equal(box.type, 'checkbox');
  assert.equal(box.checked, false);
  box.checked = true; box.fire('change');
  assert.deepEqual(actions, [{ id: 'a', done: true }]);
  assert.doesNotMatch(text(root), /Your asks/);
});

test('switch clears A synchronously, offline never falls back, late A cannot refill or clear B', () => {
  const { root, view, actions } = setup();
  const a = view.switchSession('A');
  view.accept({ ...a, rows: aRows });
  const oldBox = elements(root).find(e => e.tag === 'input');
  const b = view.switchSession('B');
  assert.doesNotMatch(text(root), /Amber kite/);
  view.offline(b, { ...a, rows: aRows });
  assert.match(text(root), /Offline/);
  assert.doesNotMatch(text(root), /Amber kite/);
  assert.equal(view.accept({ ...a, rows: aRows }), false);
  view.accept({ ...b, rows: bRows });
  view.offline(a, { ...a, rows: aRows });
  view.fail(a);
  assert.match(text(root), /Blue lantern/);
  assert.doesNotMatch(text(root), /Amber kite/);
  assert.ok(oldBox);
  oldBox.checked = true; oldBox.fire('change');
  assert.deepEqual(actions, []);
});

test('missing or unknown cache owner and stale epoch show none, including same-principal re-login', () => {
  const { root, view } = setup();
  const a = view.switchSession('A');
  for (const cache of [{ epoch: a.epoch, rows: aRows }, { sourcePrincipal: 'unknown', epoch: a.epoch, rows: aRows }, { sourcePrincipal: 'A', rows: aRows }]) {
    view.offline(a, cache);
    assert.match(text(root), /Offline/);
    assert.doesNotMatch(text(root), /Amber kite/);
  }
  view.offline(a, { ...a, rows: aRows });
  assert.match(text(root), /Amber kite/);
  const again = view.switchSession('A');
  view.offline(again, { ...a, rows: aRows });
  assert.doesNotMatch(text(root), /Amber kite/);
  assert.equal(view.accept({ ...a, rows: aRows }), false);
});

test('only explicit to-do fields render; empty, error, and sign-out with pending reads', async () => {
  const { root, view } = setup();
  assert.match(text(root), /Sign in/);
  const b = view.switchSession('B');
  view.accept({ ...b, rows: [{ kind: 'ask', id: 'x', title: 'Secret ask', done: false }, { ...bRows[0], privateMetadata: 'foreign metadata' }] });
  assert.match(text(root), /Blue lantern/);
  assert.doesNotMatch(text(root), /Secret ask|foreign metadata|Your asks/);
  view.accept({ ...b, rows: [] });
  assert.match(text(root), /No to-dos yet/);
  view.fail(b);
  assert.match(text(root), /Could not load/);

  const snapshot = { ...b, rows: bRows };
  assert.equal(view.accept(snapshot), true);
  assert.match(text(root), /Blue lantern/);
  const response = Promise.withResolvers<typeof snapshot>();
  const accepted = response.promise.then(data => view.accept(data));
  const cache = Promise.withResolvers<typeof snapshot>();
  const restored = cache.promise.then(data => view.offline(b, data));

  function assertSignedOut() {
    assert.match(text(root), /Sign in/);
    assert.doesNotMatch(text(root), /Blue lantern/);
    assert.equal(elements(root).filter(e => e.tag === 'li').length, 0);
  }
  view.switchSession(null);
  assertSignedOut();

  response.resolve(snapshot);
  assert.equal(await accepted, false);
  assertSignedOut();

  cache.resolve(snapshot);
  await restored;
  assertSignedOut();
});
