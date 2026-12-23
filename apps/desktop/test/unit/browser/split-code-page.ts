// A small page for the split-code tests: elements with just the DOM the in-page scripts use, each document in a vm context
// of its own (a frame too), typing that jumps on by itself, and the page read back the two ways agents see it – as a
// Playwright snapshot and as DevTools' accessibility tree. The real browsers are in test/e2e/browser-split-code.test.mjs.
// Owns: these fakes only. Never: a real page or a real code.

import vm from 'node:vm';
import type { ContextLike, LocatorLike, PageLike } from '../../../src/runtime/browser/page.ts';
import type { AXNode } from '../../../src/main/side-driver/snapshot.ts';

/** Ordinary text with the code's own digits in it: it has to stay as it is. */
export const TEXT = 'You have 6 new letters since 2026, room 481, 5 of 8 done.';
export const CODE = '481516';
export const SECOND = '907352';

let ids = 100;

export class Text {
  readonly nodeType = 3;
  readonly id = ids++;
  readonly childNodes: never[] = [];
  parentElement: El | null = null;
  textContent: string;
  constructor(text: string) { this.textContent = text; }
}

const PART = /^([a-z0-9]+|\*)?((?:\[[^\]]+\])*)$/i;
const BY_KEY = /^([#.])([\w-]+)$/;
const ATTR = /\[([\w-]+)(?:([*^$~]?=)"?([^"\]]*?)"?\s*(i)?)?\]/g;

const TOO_LONG = 'a browser would still be searching this page when its reader gives up';

export class El {
  readonly nodeType = 1;
  readonly id: any = '';
  readonly node = ids++;
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  childNodes: Array<El | Text> = [];
  parentElement: El | null = null;
  value = '';
  offsetWidth = 32;
  frame?: Doc;
  /** An open shadow root: selectors, "contains" and the way up end at it, as in a browser. */
  shadowRoot?: El;
  host?: El;
  private root?: El;
  onInput?: () => void;

  constructor(tag: string, attrs: Record<string, string>, children: Array<El | string>) {
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.id = attrs.id ?? '';
    for (const child of children) this.append(typeof child === 'string' ? new Text(child) : child);
  }
  append(child: El | Text): void { child.parentElement = this; this.childNodes.push(child); }
  attach(...children: El[]): this {
    const root = new El('shadow-root', {}, children);
    root.host = this;
    this.shadowRoot = root;
    for (const child of children) { child.parentElement = null; child.root = root; }
    return this;
  }
  getRootNode(): El { return this.parentElement ? this.parentElement.getRootNode() : this.root ?? this; }
  getElementById(id: string): El | null { return this.querySelector(`[id="${id}"]`); }
  /** Through shadow roots too, as Playwright's selectors go. */
  deep(selector: string): El[] { return this.querySelectorAll('*').flatMap((item) => [...(item.matches(selector) ? [item] : []), ...(item.shadowRoot?.deep(selector) ?? [])]); }
  get children(): El[] { return this.childNodes.filter((child): child is El => child instanceof El); }
  get type(): string { return this.tagName === 'INPUT' ? this.attrs.type ?? 'text' : this.tagName.toLowerCase(); }
  get name(): string { return this.attrs.name ?? ''; }
  get maxLength(): number { return Number(this.attrs.maxlength ?? -1); }
  get labels(): El[] { const label = this.closest('label'); return label ? [label] : []; }
  get textContent(): string { return this.childNodes.map((child) => child.textContent).join(''); }
  set textContent(text: string) { this.childNodes = []; if (text) this.append(new Text(text)); }
  /** Blocks on lines of their own, fields without a word, as a browser gives it. */
  get innerText(): string {
    return this.childNodes.map((child) => (child instanceof Text ? child.textContent : `\n${child.innerText}\n`)).join('').replace(/\n+/g, '\n').trim();
  }
  getAttribute(name: string): string | null { return this.attrs[name] ?? null; }
  setAttribute(name: string, value: string): void { this.attrs[name] = value; }
  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      const key = BY_KEY.exec(part.trim());
      if (key) return key[1] === '#' ? this.id === key[2] : (this.attrs.class ?? '').split(' ').includes(key[2]!);
      const [, tag, attrs] = PART.exec(part.trim()) ?? [];
      if (attrs === undefined) throw new Error(`the fake page does not know the selector ${part}`);
      if (tag && tag !== '*' && tag.toUpperCase() !== this.tagName) return false;
      return [...attrs.matchAll(ATTR)].every(([, name, how, want, any]) => {
        const has = name === 'type' ? this.type : this.attrs[name!];
        if (has === undefined) return false;
        const [a, b] = any ? [has.toLowerCase(), want!.toLowerCase()] : [has, want ?? ''];
        return !how || (how === '=' ? a === b : how === '*=' ? a.includes(b!) : how === '^=' ? a.startsWith(b!) : a.endsWith(b!));
      });
    });
  }
  querySelectorAll(selector: string): El[] {
    if ((El.searched += this.children.length) > 500_000) throw new Error(TOO_LONG);
    return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector: string): El | null { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector: string): El | null { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
  /** Questions since the last script or event began. A real page's reader has 1.5 s and hides nothing after that; this page counts instead of waiting. */
  static asked = 0;
  /** Elements the selectors went through since then. */
  static searched = 0;
  contains(other: El | Text | null): boolean {
    if (++El.asked > 20_000) throw new Error(TOO_LONG);
    return other === this || (other?.parentElement ? this.contains(other.parentElement) : false);
  }
}

export const h = (tag: string, attrs: Record<string, string> = {}, ...children: Array<El | string>): El => new El(tag, attrs, children);

/** One document in its own world; `top`: the document whose frame it is in. */
export class Doc {
  readonly body: El;
  title = 'Sign in';
  url = 'https://id.example/sign-in';
  focused?: El;
  readonly win: any;
  private readonly listeners = new Map<string, Array<(event: any) => void>>();

  constructor(body: El, top?: Doc) {
    this.body = body;
    const doc = this;
    const win: any = (this.win = {
      addEventListener: (type: string, fn: (event: any) => void) => this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]),
      setTimeout: () => 0, clearTimeout: () => {}, Date: { now: () => 1000 }, location: { hostname: 'id.example' },
      document: {
        readyState: 'complete', activeElement: null, documentElement: body, body,
        get title() { return doc.title; },
        querySelectorAll: (selector: string) => body.querySelectorAll(selector), querySelector: (selector: string) => body.querySelector(selector),
        getElementById: (id: string) => body.querySelector(`[id="${id}"]`),
      },
    });
    win.window = win; win.globalThis = win; win.top = top?.win ?? win;
    vm.createContext(win);
  }

  /** What a script gives back, copied out of the page as a browser does it. */
  run(code: string): unknown {
    El.asked = El.searched = 0;
    const value: unknown = new vm.Script(code).runInContext(this.win);
    return value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
  }
  fields(): El[] { return this.body.deep('input, textarea'); }
  fire(type: string, target?: El): void { El.asked = El.searched = 0; for (const fn of this.listeners.get(type) ?? []) fn({ type, target, isTrusted: true, composedPath: () => [target] }); }

  /** Types at the focused field; a field for one character jumps on to the next one, as such pages do. */
  type(text: string): void {
    for (const char of text) {
      const field = this.focused!;
      if (field.maxLength > 0 && field.value.length >= field.maxLength) continue;
      field.value += char;
      field.onInput?.();
      this.fire('input', field);
      const all = this.fields();
      if (field.attrs['data-jump'] !== undefined) this.focused = all[all.indexOf(field) + 1] ?? field;
    }
  }
  /** Backspace in an empty box goes one back, as such pages do. */
  backspace(): void {
    const all = this.fields();
    if (!this.focused!.value) this.focused = all[Math.max(0, all.indexOf(this.focused!) - 1)]!;
    this.focused!.value = this.focused!.value.slice(0, -1);
    this.fire('input', this.focused);
  }
}

const ROLES: Record<string, string> = { INPUT: 'textbox', TEXTAREA: 'textbox', P: 'paragraph', H1: 'heading', TABLE: 'table', TR: 'row', TD: 'cell', IFRAME: 'iframe', FIELDSET: 'group' };
const nameOf = (item: El): string => item.attrs['aria-label'] ?? item.attrs.title ?? item.labels[0]?.textContent.trim() ?? '';
/** Playwright quotes what YAML would read as a number. */
const yaml = (text: string): string => (/^\d*$/.test(text) ? JSON.stringify(text) : text);

/** The page as Playwright's `ariaSnapshot({ mode: 'ai' })` writes it. */
export function ariaLines(item: El, indent = ''): string[] {
  const role = ROLES[item.tagName] ?? 'generic';
  const name = nameOf(item);
  const head = `${indent}- ${role}${name ? ` "${name}"` : ''} [ref=e${item.node}]`;
  if (role === 'textbox') return [item.value ? `${head}: ${yaml(item.value)}` : head];
  if (item.frame) return [`${head}:`, ...ariaLines(item.frame.body, `${indent}  `)];
  const kids = (item.shadowRoot ?? item).childNodes.filter((child) => child instanceof El || child.textContent.trim());
  if (!kids.length) return [head];
  if (kids.length === 1 && kids[0] instanceof Text) return [`${head}: ${yaml(kids[0].textContent.trim())}`];
  return [`${head}:`, ...kids.flatMap((child) => (child instanceof El ? ariaLines(child, `${indent}  `) : [`${indent}  - text: ${yaml(child.textContent.trim())}`]))];
}

/** The page as DevTools' `Accessibility.getFullAXTree` gives it (the main frame only, as there). */
export function axTree(body: El): AXNode[] {
  const out: AXNode[] = [];
  const walk = (item: El | Text, parentId?: string): string => {
    const id = item instanceof El ? item.node : item.id;
    const role = item instanceof Text ? 'StaticText' : !parentId ? 'RootWebArea' : ROLES[item.tagName] ?? 'generic';
    const node: AXNode = { nodeId: String(id), backendDOMNodeId: id, role: { value: role }, name: { value: item instanceof Text ? item.textContent : nameOf(item) }, ...(parentId ? { parentId } : {}) };
    out.push(node);
    if (item instanceof El && role === 'textbox' && item.value) node.value = { value: item.value };
    node.childIds = ((item instanceof El && item.shadowRoot) || item).childNodes.map((child) => walk(child, String(id)));
    return String(id);
  };
  walk(body);
  return out;
}

const heading = () => [h('h1', {}, 'Sign in'), h('p', {}, TEXT)];
export const NAMED = ['Enter the verification code. Digit 1', 'Digit 2', 'Digit 3', 'Digit 4', 'Digit 5', 'Digit 6'];
const row = (names: string[], attrs: Record<string, string>) => h('div', { class: 'code' }, ...names.map((name) => h('div', {}, h('input', { 'data-jump': '', ...attrs, ...(name ? { 'aria-label': name } : {}) }))));
const ONE = { inputmode: 'numeric', maxlength: '1' };

/** `text` in the fields without a key pressed, as a page or a password manager fills them. */
export const filled = (doc: Doc, text: string): Doc => { doc.fields().forEach((field, i) => { field.value = text[i] ?? ''; }); return doc; };

/** The pages of the cases. */
export const PAGES = {
  six: () => new Doc(h('body', {}, ...heading(), row(NAMED, ONE))),
  bare: () => new Doc(h('body', {}, ...heading(), row(Array(6).fill(''), ONE))),
  /** Neither a name nor a length nor digits only: nothing but the typed code tells what these are. */
  plain: () => new Doc(h('body', {}, ...heading(), row(Array(6).fill(''), { class: 'd' }))),
  /** Letters may be in it, only the group's heading says what it is. */
  legend: () => new Doc(h('body', {}, ...heading(), h('fieldset', {}, h('legend', {}, 'Verification code'), row(Array(6).fill(''), { maxlength: '1' })))),
  two: () => new Doc(h('body', {}, ...heading(), row(NAMED, ONE), row(NAMED.map((name) => name.replace('verification', 'backup')), ONE))),
  frame: () => {
    const frame = h('iframe', { title: 'Code' });
    const doc = new Doc(h('body', {}, ...heading(), frame));
    frame.frame = new Doc(h('body', {}, row(NAMED, ONE)), doc);
    return doc;
  },
  grid: () => {
    const doc = new Doc(h('body', {}, ...heading(), h('table', {}, ...Array.from({ length: 9 }, () => h('tr', {}, ...Array.from({ length: 9 }, () => h('td', {}, h('input', { class: 'cell', ...ONE }))))))));
    doc.fields().forEach((cell, i) => { cell.value = i % 3 ? String(1 + (i * 7) % 9) : ''; });
    return doc;
  },
  /** A sheet of 600 narrow fields under a password and the six boxes; `legend`: a group around the sheet that is named like a code. */
  sheet: (legend = '') => {
    const cells = h('table', {}, ...Array.from({ length: 60 }, () => h('tr', {}, ...Array.from({ length: 10 }, () => h('td', {}, h('input', { class: 'cell' }))))));
    return new Doc(h('body', {}, ...heading(), h('input', { type: 'password', 'aria-label': 'Password' }), row(NAMED, ONE), legend ? h('fieldset', {}, h('legend', {}, legend), cells) : cells));
  },
  /** A table of 2,000 filled password fields, as an administrator's list has them: each has a row and the table around it. */
  vault: () => {
    const doc = new Doc(h('body', {}, ...heading(), h('table', {}, ...Array.from({ length: 200 }, () => h('tr', {}, ...Array.from({ length: 10 }, () => h('td', {}, h('input', { type: 'password' }))))))));
    doc.fields().forEach((field, i) => { field.value = `pin-${i % 50}`; });
    return doc;
  },
  /** A web component with the six fields in its shadow root. */
  shadow: () => new Doc(h('body', {}, ...heading(), h('otp-code').attach(row(NAMED, ONE)))),
  /** Two codes nothing names, each digit a component of its own. */
  digits: () => new Doc(h('body', {}, ...heading(), ...[1, 2].map(() => h('div', {}, ...Array.from({ length: 6 }, () => h('otp-digit').attach(h('input', { 'data-jump': '', ...ONE }))))))),
  /** Letters may be in it, only the heading outside the component says what it is. */
  shadowLegend: () => new Doc(h('body', {}, ...heading(), h('fieldset', {}, h('legend', {}, 'Verification code'), h('otp-code').attach(row(Array(6).fill(''), { maxlength: '1' }))))),
  /** One field in a shadow root, named by an element beside it there. */
  shadowLabel: () => new Doc(h('body', {}, ...heading(), h('otp-code').attach(h('span', { id: 'says' }, 'Verification code'), h('input', { 'aria-labelledby': 'says' })))),
  /** One see-through field and its six drawn boxes, all directly in a shadow root. */
  shadowDrawn: () => {
    const boxes = Array.from({ length: 6 }, () => h('div', { class: 'box' }));
    const field = h('input', { autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: '6', 'aria-label': 'One-time code' });
    field.onInput = () => boxes.forEach((box, i) => { box.textContent = field.value[i] ?? ''; });
    return new Doc(h('body', {}, ...heading(), h('otp-code').attach(field, ...boxes)));
  },
  /** One see-through field over six drawn boxes. */
  drawn: (label = false) => {
    const boxes = Array.from({ length: 6 }, () => h('div', { class: 'box' }));
    const field = h('input', { autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: '6', ...(label ? {} : { 'aria-label': 'One-time code' }) });
    field.onInput = () => boxes.forEach((box, i) => { box.textContent = field.value[i] ?? ''; });
    return new Doc(h('body', {}, ...heading(), h(label ? 'label' : 'div', { class: 'otp' }, field, h('div', {}, ...boxes))));
  },
};
export type PageName = keyof typeof PAGES;

const framesOf = (doc: Doc): Doc[] => [doc, ...doc.body.querySelectorAll('iframe').flatMap((item) => (item.frame ? framesOf(item.frame) : []))];

/** The page behind Playwright's own shape, for a BrowserService. */
export class SplitPage {
  doc: Doc;
  readonly emit = new Map<string, (payload: unknown) => void>();
  private readonly world: SplitContext;
  constructor(doc: Doc, world: SplitContext) { this.doc = doc; this.world = world; }
  docs(): Doc[] { return framesOf(this.doc); }
  url() { return this.doc.url; }
  async title() { return this.doc.title; }
  async goto(url: string) { this.doc = this.world.make(); this.doc.url = url; if (this.world.script) for (const doc of this.docs()) this.world.observe(doc); }
  async goBack() {} async goForward() {} async reload() {} async bringToFront() {} async close() {} async waitForLoadState() {}
  isClosed() { return false; }
  async ariaSnapshot() { return this.doc.body.childNodes.flatMap((child) => (child instanceof El ? ariaLines(child) : [])).join('\n'); }
  frames() { return this.docs().map((doc) => ({ url: () => doc.url, evaluate: async (code: string) => doc.run(code), locator: (selector: string) => ({ found: () => doc.body.deep(selector) }) })); }
  async evaluate(code: string) { return this.doc.run(code); }
  locator(selector: string): LocatorLike {
    const find = () => {
      for (const doc of this.docs()) for (const field of doc.fields()) if (selector === `aria-ref=e${field.node}`) return { doc, field };
      throw new Error(`no element ${selector}`);
    };
    const one: any = {
      first: () => one, nth: () => one, click: async () => {}, scrollIntoViewIfNeeded: async () => {}, getAttribute: async () => 'text',
      innerText: async () => (selector === 'body' ? this.doc.body.innerText : find().field.innerText),
      pressSequentially: async (text: string) => { const { doc, field } = find(); doc.focused = field; doc.type(text); },
      fill: async (text: string) => { const { doc, field } = find(); field.value = ''; field.onInput?.(); doc.focused = field; doc.type(text); },
    };
    return one as LocatorLike;
  }
  getByRole() { return this.locator('none'); } getByText() { return this.locator('none'); } getByLabel() { return this.locator('none'); } getByPlaceholder() { return this.locator('none'); }
  /** What the last screenshot painted over. */
  painted: El[] = [];
  async screenshot(options?: { mask?: unknown[] }) {
    this.painted = ((options?.mask ?? []) as Array<{ found(): El[] }>).flatMap((box) => box.found());
    return new Uint8Array([0xff, 0xd8, 0xff]);
  }
  keyboard = { press: async (key: string) => { if (key === 'Backspace') for (const doc of this.docs()) if (doc.focused) doc.backspace(); } };
  mouse = { wheel: async () => {} };
  on(event: string, listener: (payload: unknown) => void) { this.emit.set(event, listener); }
}

export class SplitContext {
  readonly make: () => Doc;
  script?: string;
  private send?: (source: unknown, values: unknown) => void;
  readonly page: SplitPage;
  constructor(make: () => Doc) { this.make = make; this.page = new SplitPage(new Doc(h('body')), this); }
  async exposeBinding(name: string, callback: (source: unknown, values: unknown) => void) { this.send = callback; this.binding = name; }
  private binding = '';
  async addInitScript(script: string) { this.script = script; }
  observe(doc: Doc): void {
    doc.win[this.binding] = async (values: unknown) => { this.send!({}, JSON.parse(JSON.stringify(values))); };
    doc.run(`${this.script!};0`);
  }
  pages() { return [this.page as unknown as PageLike]; }
  async newPage() { return this.page as unknown as PageLike; }
  async close() {}
  on() {}
  setDefaultTimeout() {}
}
export const asContext = (context: SplitContext): ContextLike => context as unknown as ContextLike;

/** What must not be in anything an agent reads: a code in any spelling, or one of its digits as a field's value or alone on a line. */
export function leak(text: string): string | undefined {
  if (typeof text !== 'string') return 'nothing was read';
  for (const code of [CODE, SECOND]) if (new RegExp([...code].join('[^A-Za-z0-9]{0,12}')).test(text)) return `the code ${code} shows`;
  return /^\s*(?:[-+−] .*)?textbox\b[^\n]*:\s*"?\d{1,6}"?\s*$/m.exec(text)?.[0] ?? /^\s*(?:[-+−]\s+(?:text|generic|paragraph)[^\n]*:\s*)?"?\d"?\s*$/m.exec(text)?.[0];
}
