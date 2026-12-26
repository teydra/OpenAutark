// The final in-tab check, with an invented document. Never opens a real page.
// Owns: what is compared and which look the hands have after success or refusal.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { MOON_CHECKED } from '../../../src/shared/model/moon-checked.ts';

function fixture() {
  const document = { baseURI: 'https://library.example/books' };
  const button = {};
  const form = { action: '/preview', button };
  const link = { href: '/details' };
  const element = { ownerDocument: document, form, closest: () => link };
  const page = { terms: 'Free', element, focus: element, code: 'first', rev: 1 };
  const api = runInNewContext(`
    let items = [], codes, lookedAt;
    const submitOf = (form) => form.button;
    function scan() {
      items = [{ el: page.element, box: page.element }];
      codes = page.code;
      lookedAt = page.focus;
      return { title: 'Book', url: document.baseURI, lines: [page.terms], focus: 0, items: [], rev: page.rev };
    }
    ${MOON_CHECKED}
    read();
    ({ unchanged, original: () => [items[0].el, codes, lookedAt] })
  `, {
    document, page,
    Element: { prototype: { getAttribute(this: Record<string, unknown>, key: string) { return this[key] ?? null; } } },
  }) as { unchanged(): boolean; original(): [unknown, string, unknown] };
  return { ...api, form, page, element, link };
}

test('terms, focus and control identity survive a second scan, including a refused one', () => {
  const { page, element, unchanged, original } = fixture();
  page.code = 'second';
  page.rev += 1;
  assert.equal(unchanged(), true);
  page.terms = 'EUR 50';
  assert.equal(unchanged(), false);
  page.terms = 'Free';
  page.focus = { ...element };
  assert.equal(unchanged(), false);
  page.focus = element;
  page.element = { ...element };
  assert.equal(unchanged(), false);
  const [picked, code, hand] = original();
  assert.equal(picked, element);
  assert.equal(code, 'first');
  assert.equal(hand, element);
  page.element = element;
  assert.equal(unchanged(), true);
});

test('same labels do not cover a different default, route, link or owner', () => {
  const { form, element, link, unchanged } = fixture();
  const button = form.button;
  form.button = {};
  assert.equal(unchanged(), false);
  form.button = button;
  form.action = '/delete';
  assert.equal(unchanged(), false);
  form.action = '/preview';
  link.href = '/order';
  assert.equal(unchanged(), false);
  link.href = '/details';
  assert.equal(unchanged(), true);
  element.form = { ...form };
  assert.equal(unchanged(), false);
});
