// Browser-Ask step 2 (Konrad 05.12.2026): the in-page reader both drivers run (shared/model/commit-target.ts DESCRIBE_TARGET) on
// a small fake DOM (the repo has no DOM library): role and name as the snapshot reads them, the form around the target – also a
// composer without a <form> – card fields and payment frames, and the text fingerprint (SHA-256, checked against node:crypto)
// with a preview of at most 120 characters. All texts are synthetic.
// Owns: these assertions and the fake DOM. Never: a real page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { DESCRIBE_TARGET, sameTarget, type TargetRead } from '../../../src/shared/model/commit-target.ts';

type Attrs = Record<string, string>;

/** `[name]`, `[name=v]`, `[name="v"]`, `[name*="v" i]`, `[name$="v" i]` and `:not([...])` on an optional tag – the selectors the reader uses. */
function attrTest(el: El, part: string): boolean {
  const m = /^\[([\w-]+)(?:([*$]?=)"?([^"\]]*?)"?(?:\s+i)?)?\]$/.exec(part);
  if (!m) throw new Error(`fake DOM: selector part not supported: ${part}`);
  const have = el.attrs[m[1]!];
  if (!m[2]) return have !== undefined;
  if (have === undefined) return false;
  const [a, b] = [have.toLowerCase(), m[3]!.toLowerCase()];
  return m[2] === '=' ? a === b : m[2] === '*=' ? a.includes(b) : a.endsWith(b);
}
function simple(el: El, selector: string): boolean {
  const m = /^([a-z0-9]*)((?:\[[^\]]+\]|:not\(\[[^\]]+\]\))*)$/i.exec(selector.trim());
  if (!m) return false; // a descendant selector (svg title) – never needed by the cases here
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  const parts = m[2]!.match(/:not\(\[[^\]]+\]\)|\[[^\]]+\]/g) ?? [];
  return parts.every((part) => (part.startsWith(':not(') ? !attrTest(el, part.slice(5, -1)) : attrTest(el, part)));
}
const matchesAny = (el: El, selector: string): boolean => selector.split(',').some((one) => simple(el, one));

class El {
  readonly nodeType = 1;
  readonly children: El[] = [];
  parentElement: El | null = null;
  readonly tagName: string;
  readonly attrs: Attrs;
  readonly text: string;
  constructor(tagName: string, attrs: Attrs = {}, text = '') { this.tagName = tagName; this.attrs = attrs; this.text = text; }
  add(...kids: El[]): this { for (const kid of kids) { kid.parentElement = this; this.children.push(kid); } return this; }
  getAttribute(name: string) { return this.attrs[name] ?? null; }
  hasAttribute(name: string) { return name in this.attrs; }
  get type() { return this.attrs.type ?? (this.tagName === 'INPUT' ? 'text' : this.tagName === 'BUTTON' ? 'submit' : this.tagName === 'TEXTAREA' ? 'textarea' : undefined); }
  get title() { return this.attrs.title ?? ''; }
  get alt() { return this.attrs.alt ?? ''; }
  get src() { return this.attrs.src ?? ''; }
  get labels() { return null; }
  get value() { return ['INPUT', 'TEXTAREA'].includes(this.tagName) ? this.attrs.value ?? '' : undefined; }
  get isContentEditable() { return this.attrs.contenteditable === '' || this.attrs.contenteditable === 'true'; }
  get textContent(): string { return this.text + this.children.map((kid) => kid.textContent).join(''); }
  get innerText() { return this.textContent; }
  get form(): El | null { return ['INPUT', 'BUTTON', 'TEXTAREA'].includes(this.tagName) ? this.closest('form') : null; }
  get ownerDocument() { return { getElementById: (id: string) => ROOT_IDS.get(id) ?? null }; }
  matches(selector: string) { return matchesAny(this, selector); }
  closest(selector: string): El | null { for (let up: El | null = this; up; up = up.parentElement) if (up.matches(selector)) return up; return null; }
  all(): El[] { return this.children.flatMap((kid) => [kid, ...kid.all()]); }
  querySelectorAll(selector: string) { return this.all().filter((el) => el.matches(selector)); }
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null; }
}
const ROOT_IDS = new Map<string, El>();

const el = (tag: string, attrs: Attrs = {}, text = '') => new El(tag.toUpperCase(), attrs, text);

/** Runs the reader on `target` in a fresh context with a document made of `root`. */
function read(target: El | null, root: El, options: { focus?: boolean; active?: El | null; href?: string } = {}): TargetRead | null {
  const document = { activeElement: options.active ?? null, querySelector: (s: string) => root.querySelector(s), querySelectorAll: (s: string) => root.querySelectorAll(s) };
  const location = { href: options.href ?? 'https://mail.example/compose?draft=1#top' };
  const fn = vm.runInNewContext(`(${DESCRIBE_TARGET})`, { document, location, URL, TextEncoder }) as (el: El | null, focus: boolean) => unknown;
  const out = fn(target, options.focus === true);
  return out === null ? null : JSON.parse(JSON.stringify(out)) as TargetRead; // out of the vm's realm
}
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

function composerForm(body: string, sendLabel = 'Send') {
  const textarea = el('textarea', { 'aria-label': 'Message', value: body });
  const send = el('button', {}, sendLabel);
  const form = el('form').add(textarea, send);
  return { root: el('body').add(form), form, textarea, send };
}

test('a send button in a composer: role, name, form, address without query, and the text only as its SHA-256 plus a preview', () => {
  const { root, send } = composerForm('Hello team, the report is attached.');
  const got = read(send, root)!;
  assert.equal(got.role, 'button');
  assert.equal(got.name, 'Send');
  assert.equal(got.url, 'https://mail.example/compose');
  assert.equal(got.inForm, true);
  assert.equal(got.formHasText, true);
  assert.equal(got.formHasPayment, false);
  assert.equal(got.defaultSubmitName, 'Send');
  assert.equal(got.inputType, 'submit');
  assert.equal(got.textHash, sha('Hello team, the report is attached.'));
  assert.equal(got.preview, 'Hello team, the report is attached.');
  assert.ok(!JSON.stringify(got).includes('draft=1'), 'the query never leaves the page');
});

test('the SHA-256 in the page equals node:crypto – for several fields, umlauts, emoji and a very long text', () => {
  const first = el('textarea', { value: 'Grüße 🙂' }), second = el('textarea', { value: 'x'.repeat(6000) });
  const send = el('button', {}, 'Send');
  const root = el('body').add(el('form').add(first, second, send));
  const got = read(send, root)!;
  assert.equal(got.textHash, sha(['Grüße 🙂', 'x'.repeat(5000)].join('\u0001')), 'each field counts up to 5000 characters, joined by one separator');
  assert.equal(got.preview!.length, 120);
  const empty = composerForm('   ');
  assert.equal(read(empty.send, empty.root)!.textHash, '', 'no text, no hash');
  assert.equal(read(empty.send, empty.root)!.formHasText, false);
});

test('a changed text is another hash, the same text the same one', () => {
  const a = composerForm('Offer: 100 pieces'), b = composerForm('Offer: 100 pieces'), c = composerForm('Offer: 900 pieces');
  const hash = (x: ReturnType<typeof composerForm>) => read(x.send, x.root)!.textHash;
  assert.equal(hash(a), hash(b));
  assert.notEqual(hash(a), hash(c));
});

test('a composer without a <form> (Telegram, WhatsApp Web): a text box with text up to 4 levels above the target counts as the form', () => {
  const box = el('div', { contenteditable: 'true', role: 'textbox', 'aria-label': 'Message' }, 'See you at 5');
  const send = el('button', { 'aria-label': 'Send' });
  const bar = el('div').add(box, el('div').add(send));
  const root = el('body').add(el('div').add(bar));
  const got = read(send, root)!;
  assert.equal(got.inForm, true);
  assert.equal(got.formHasText, true);
  assert.equal(got.textHash, sha('See you at 5'));
  assert.equal(got.name, 'Send');
  // the key is pressed in the box itself
  const typed = read(box, root)!;
  assert.equal(typed.role, 'textbox');
  assert.equal(typed.inForm, true);
  assert.equal(typed.focusEditable, true);
});

test('a text box more than 4 levels above is not this composer; an empty box is no composer text', () => {
  const box = el('div', { contenteditable: 'true' }, 'far away');
  let deep = el('button', { 'aria-label': 'Open' });
  const top = el('div').add(box);
  let holder = top;
  for (let i = 0; i < 5; i++) { const next = el('div'); holder.add(next); holder = next; }
  holder.add(deep);
  assert.equal(read(deep, el('body').add(top))!.inForm, false);
  const empty = el('div', { contenteditable: 'true' }), send = el('button', { 'aria-label': 'Send' });
  const got = read(send, el('body').add(el('div').add(empty, send)))!;
  assert.equal(got.inForm, false, 'an empty box does not make a composer');
  assert.equal(got.formHasText, false);
});

test('a payment form: a card field, by autocomplete or name, makes the form a payment form – and its value is never part of the text', () => {
  const number = el('input', { name: 'cardnumber', value: '4242 4242 4242 4242' }), pay = el('button', {}, 'Pay now');
  const note = el('textarea', { value: 'Gift wrap please' });
  const form = el('form').add(number, note, pay);
  const got = read(pay, el('body').add(form))!;
  assert.equal(got.formHasPayment, true);
  assert.equal(got.textHash, sha('Gift wrap please'));
  assert.ok(!JSON.stringify(got).includes('4242'));
  const byAutocomplete = el('input', { autocomplete: 'cc-number', value: '4111' }), button = el('button', {}, 'Order');
  assert.equal(read(button, el('body').add(el('form').add(byAutocomplete, button)))!.formHasPayment, true);
  const password = el('input', { type: 'password', value: 'hunter2' }), login = el('button', {}, 'Sign in');
  const plain = read(login, el('body').add(el('form').add(password, login)))!;
  assert.equal(plain.formHasPayment, false);
  assert.equal(plain.textHash, '', 'a password is not text');
});

test('a payment frame (Stripe, PayPal) in the form counts; an unrelated frame does not', () => {
  const frame = (src: string) => { const button = el('button', {}, 'Buy'); return read(button, el('body').add(el('form').add(el('iframe', { src }), button)))!; };
  assert.equal(frame('https://js.stripe.com/v3/elements-inner-card.html').formHasPayment, true);
  assert.equal(frame('https://ads.example/banner').formHasPayment, false);
});

test('an element without a role takes the control around it; the name follows aria-label, value of a submit input and the text', () => {
  const inner = el('span', {}, 'Send'), send = el('button', {}).add(inner);
  const root = el('body').add(el('form').add(el('textarea', { value: 'x' }), send));
  assert.equal(read(inner, root)!.role, 'button');
  assert.equal(read(inner, root)!.name, 'Send');
  const labelled = el('div', { role: 'button', 'aria-label': 'Post to feed' }, 'ignored');
  assert.equal(read(labelled, el('body').add(labelled))!.name, 'Post to feed');
  const submit = el('input', { type: 'submit', value: 'Place order' });
  const got = read(submit, el('body').add(el('form').add(submit)))!;
  assert.equal(got.name, 'Place order');
  assert.equal(got.role, 'button');
  assert.equal(got.inputType, 'submit');
});

test('a search field: role searchbox, input type search, no form text – navigation is not a commit', () => {
  const search = el('input', { type: 'search', placeholder: 'Search the shop', value: 'blue shoes' });
  const got = read(search, el('body').add(el('form', { role: 'search' }).add(search)))!;
  assert.equal(got.role, 'searchbox');
  assert.equal(got.inputType, 'search');
  assert.equal(got.name, 'Search the shop');
  assert.equal(got.nearbyText, 'Search the shop');
});

test('no element, a text node or no focused element: null; with focus the reader takes the focused element', () => {
  const { root, textarea } = composerForm('Draft');
  assert.equal(read(null, root), null);
  assert.equal(read(null, root, { focus: true, active: null }), null);
  const got = read(null, root, { focus: true, active: textarea })!;
  assert.equal(got.role, 'textbox');
  assert.equal(got.name, 'Message');
  assert.equal(got.focusEditable, true);
  assert.equal(got.textHash, sha('Draft'));
});

test('a dialog or role=form without a <form> is the form; a heading nearby is named', () => {
  const heading = el('h2', {}, 'New post'), box = el('textarea', { value: 'Launch day!' }), publish = el('button', {}, 'Post');
  const dialog = el('div', { role: 'dialog', 'aria-label': 'Create post' }).add(heading, box, publish);
  const got = read(publish, el('body').add(dialog))!;
  assert.equal(got.inForm, true);
  assert.equal(got.formHasText, true);
  assert.match(got.nearbyText ?? '', /Create post/);
  assert.match(got.nearbyText ?? '', /New post/);
});

test('sameTarget compares role and name only; a missing one is the empty text', () => {
  assert.equal(sameTarget({ role: 'button', name: 'Send' }, { role: 'button', name: 'Send' }), true);
  assert.equal(sameTarget({ role: 'button', name: 'Send' }, { role: 'button', name: 'Delete' }), false);
  assert.equal(sameTarget({ role: 'button', name: 'Send' }, { role: 'link', name: 'Send' }), false);
  assert.equal(sameTarget({ role: '', name: '' }, {}), true);
  assert.equal(sameTarget({ role: 'button', name: 'Send' }, null), false);
});
