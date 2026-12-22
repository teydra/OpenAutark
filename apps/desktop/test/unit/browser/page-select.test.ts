// A drop-down in a page somebody works through a picture of it (shared/model/page-select.ts, 22.12.2026). The page's own
// script runs here against a small fake DOM (vm): one trusted press on a closed drop-down puts the rule on that one
// <select>, at the size, font and colours it had; once its list is closed, or somebody calls it off, nothing is left in
// the page. And its way in (runtime/browser/page.ts drawSelects): every frame, and none that hangs holds the click up.
// That Chrome then really draws the list into the picture is test/ui/shared-browser-select-window.test.mjs.
// Owns: these assertions only. Never: a real browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { drawSelects, type PageLike } from '../../../src/runtime/browser/page.ts';
import { pageSelectScript, SELECT_WAIT_MS } from '../../../src/shared/model/page-select.ts';

const KEY = Symbol.for('autark.select');
const LOOK: Record<string, string> = { 'font-family': 'Arial', 'font-size': '13px', color: 'rgb(255, 255, 255)', 'background-color': 'rgb(30, 30, 46)' };

interface Rule { selector: string; set: Record<string, string> }

class FakeElement {
  multiple = false;
  size = 0;
  offsetWidth = 120;
  offsetHeight = 22;
  open = false;
  disabled = false;
  look = LOOK;
  root!: { adoptedStyleSheets: unknown[] };
  tag: string;
  constructor(tag: string) { this.tag = tag; }
  closest(selector: string) { return this.tag === selector ? this : null; }
  matches(selector: string) { return selector.includes(':disabled') ? this.disabled : this.open; }
  getRootNode() { return this.root; }
}

/** A document with one style sheet of its own, the capture listeners on its window, and timers the test runs. */
function fakePage(supported = true) {
  const own = { own: true };
  const root = { adoptedStyleSheets: [own] as unknown[] };
  const listeners = new Set<(event: unknown) => void>();
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  const add = (fn: () => void, ms: number) => { timers.set(++id, { fn, ms }); return id; };
  const clear = (one: number) => { timers.delete(one); };
  const window: Record<PropertyKey, unknown> = {
    Element: FakeElement,
    CSS: { supports: () => supported },
    getComputedStyle: (element: FakeElement) => ({ appearance: element.look.appearance ?? 'auto', backgroundColor: element.look['background-color'], color: element.look.color, getPropertyValue: (name: string) => element.look[name] ?? '' }),
    CSSStyleSheet: class {
      cssRules: Array<{ selector: string; set: Record<string, string>; style: { setProperty(name: string, value: string, priority: string): void } }> = [];
      insertRule(text: string) {
        const set: Record<string, string> = {};
        this.cssRules.push({ selector: text.replace(' {}', ''), set, style: { setProperty: (name, value, priority) => { assert.equal(priority, 'important'); set[name] = value; } } });
        return this.cssRules.length - 1;
      }
    },
    addEventListener: (type: string, fn: (event: unknown) => void, capture: boolean) => { assert.deepEqual([type, capture], ['pointerdown', true]); listeners.add(fn); },
    removeEventListener: (_type: string, fn: (event: unknown) => void) => { listeners.delete(fn); },
    setTimeout: add, setInterval: add, clearTimeout: clear, clearInterval: clear,
  };
  window.window = window;
  vm.createContext(window);
  const element = (tag = 'select', props: Partial<FakeElement> = {}) => Object.assign(new FakeElement(tag), { root }, props);
  return {
    element, root, listeners, timers,
    run: (on: boolean) => vm.runInContext(pageSelectScript(on), window),
    /** A press as Chrome reports it; the drop-down under it opens unless it cannot. */
    press: (target: FakeElement, isTrusted = true) => { for (const fn of [...listeners]) fn({ isTrusted, composedPath: () => [target] }); },
    /** Every timer once: what waits is late, what looks at an open list looks. */
    pass: () => { for (const timer of [...timers.values()]) timer.fn(); },
    rules: () => [...root.adoptedStyleSheets].filter((sheet) => sheet !== own).flatMap((sheet) => (sheet as { cssRules: Rule[] }).cssRules.map(({ selector, set }) => ({ selector, set }))), // spread: the script's arrays are the other realm's
    /** Nothing of the script is left: no sheet, no listener, no timer, no key; the page's own sheet stays. */
    clean: (why: string) => {
      assert.deepEqual([...root.adoptedStyleSheets], [own], `${why}: only the page's own sheet`);
      assert.deepEqual([listeners.size, timers.size, KEY in window], [0, 0, false], `${why}: no listener, timer or key`);
    },
  };
}

test('one press on a closed drop-down: its list is the page\'s, the box keeps size, font and colours; closed, nothing is left', () => {
  const page = fakePage();
  const select = page.element();
  page.run(true);
  assert.deepEqual(page.rules(), [], 'nothing changes before the press');
  page.press(select);
  select.open = true;
  const [box, list] = page.rules();
  assert.equal(box!.selector, 'select:is(:active, :open)');
  assert.equal(list!.selector, 'select:is(:active, :open)::picker(select)');
  assert.deepEqual([box!.set.appearance, list!.set.appearance], ['base-select', 'base-select']);
  assert.deepEqual([box!.set.width, box!.set.height, box!.set['font-family'], box!.set['font-size']], ['120px', '22px', 'Arial', '13px']);
  assert.deepEqual([list!.set['background-color'], list!.set.color], [LOOK['background-color'], LOOK.color], 'a dark drop-down has a dark list');
  assert.equal(page.listeners.size, 0, 'it waited for that one press');
  page.pass();
  assert.equal(page.rules().length, 2, 'the rule stays while the list is open');
  page.run(true);
  page.press(select); // on the open list: an entry, or the box again
  assert.equal(page.rules().length, 2, 'an open one is not given the rule twice');
  select.open = false;
  page.pass();
  page.clean('closed');
});

test('a press on a second drop-down while the first one\'s list is open: only the second has a rule, with its own size', () => {
  const page = fakePage();
  const first = page.element();
  page.run(true);
  page.press(first);
  first.open = true;
  const second = page.element('select', { offsetWidth: 300, offsetHeight: 60 });
  page.run(true);
  page.press(second);
  first.open = false;
  second.open = true;
  assert.deepEqual(page.rules().map((rule) => rule.set.width), ['300px', undefined], 'the first one\'s rule would have given the second its size');
  page.pass();
  assert.equal(page.rules().length, 2, 'the second one\'s stays while its list is open');
  second.open = false;
  page.pass();
  page.clean('both closed');
});

test('a see-through box leaves the list its own colours', () => {
  const page = fakePage();
  page.run(true);
  page.press(page.element('select', { look: { ...LOOK, 'background-color': 'rgba(0, 0, 0, 0)' } }));
  assert.deepEqual(page.rules()[1]!.set, { appearance: 'base-select' });
});

test('other presses change nothing: a page\'s own script, another element, a disabled one, a list box, a page with its own base-select', () => {
  const cases: Array<[string, Partial<FakeElement>, string?]> = [
    ['another element', {}, 'button'], ['disabled', { disabled: true }], ['several to pick', { multiple: true }], ['a list box', { size: 4 }],
    ['the page draws its list already', { look: { ...LOOK, appearance: 'base-select' } }],
  ];
  for (const [why, props, tag] of cases) {
    const page = fakePage();
    page.run(true);
    page.press(page.element(tag, props));
    page.clean(why);
  }
  const page = fakePage();
  page.run(true);
  page.press(page.element(), false);
  assert.deepEqual([page.rules().length, page.listeners.size], [0, 1], 'an event the page made up is not the press it waits for');
  const old = fakePage(false);
  old.run(true);
  old.clean('a browser that does not know the rule');
});

test('a press that never comes ends the wait; the next one waits in its place; calling it off closes an open list', () => {
  const page = fakePage();
  page.run(true);
  page.run(true);
  assert.equal(page.listeners.size, 1, 'one wait at a time');
  page.pass();
  page.clean('late');
  page.press(page.element());
  page.clean('a later press (somebody at the PC itself)');

  page.run(true);
  const select = page.element();
  page.press(select);
  select.open = true;
  page.run(false);
  page.clean('called off with the list open');
  page.run(false);
  page.clean('called off twice');
});

test('drawSelects: every frame gets the script; one that fails or hangs holds nothing up; a page without frames is asked itself', async () => {
  const got: string[] = [];
  const frame = (name: string, answer: () => Promise<unknown> = async () => undefined) => ({ url: () => name, evaluate: async (code: string) => { got.push(`${name} ${code === pageSelectScript(true)}`); return answer(); } });
  const alive = setInterval(() => {}, 1000); // the wait itself keeps no process up
  try {
    const at = performance.now();
    await drawSelects({ frames: () => [frame('main'), frame('gone', async () => { throw new Error('Frame was detached'); }), frame('hung', () => new Promise(() => {})), frame('last')] } as unknown as PageLike, true);
    assert.deepEqual(got, ['main true', 'gone true', 'hung true', 'last true']);
    assert.ok(performance.now() - at < SELECT_WAIT_MS * 4, 'the hung frame is not waited for');
  } finally { clearInterval(alive); }
  got.length = 0;
  await drawSelects({ evaluate: frame('page').evaluate } as unknown as PageLike, true);
  assert.deepEqual(got, ['page true']);
  await drawSelects({ frames: () => { throw new Error('Target closed'); } } as unknown as PageLike, false);
  await drawSelects({} as PageLike, true);
});
