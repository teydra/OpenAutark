// Owns: the isolated picker on a small in-memory document with deliberately out-of-order main replies.
// Never: a real account, company, window, photo or connection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { luhnDigit } from '../../../src/shared/model/remote.ts';
import { CUT_LINK, codeLink } from '../../../src/shared/company/index.ts';
import { loaderHtml } from '../../../src/shared/brand/loader.ts';
import type { PickerAction, PickerResult } from '../../../src/shared/model/local-user-picker.ts';
import { mountLocalUsers } from '../../../src/preload/local-users-page.ts';
import { KEYS, NUMBER } from '../company/same-number.ts';

class Part {
  tag: string;
  type = '';
  textContent = '';
  innerHTML = '';
  ariaLabel?: string;
  disabled = false;
  value = '';
  files: File[] = [];
  children: Part[] = [];
  onclick?: () => void;
  oninput?: () => void;
  onchange?: () => Promise<void>;
  onsubmit?: (e: Event) => void;
  constructor(tag: string) { this.tag = tag; }
  append(...parts: Part[]) { this.children.push(...parts); }
  replaceChildren(...parts: Part[]) { this.children = parts; }
  focus() {}
  setAttribute() {}
  all(): Part[] { return [this, ...this.children.flatMap(child => child.all())]; }
  get isConnected() { return (document.body as unknown as Part).all().includes(this); }
  get text(): string { return this.textContent + this.children.map(child => child.text).join(''); }
  get selectionStart() { return this.value.length; }
  querySelector(tag: string) { return this.all().find(child => child.tag === tag); }
  getContext() { return { drawImage() {} }; }
  toDataURL() { return 'data:image/jpeg;base64,QQ=='; }
}

const list: PickerResult = { view: 'list', users: [{ row: 'left', name: 'Dee' }, { row: 'right', name: 'Dee' }] };
const home: PickerResult = { view: 'home', name: 'Dee', companies: [] };

function picker() {
  const body = new Part('body');
  const browser = new EventTarget();
  const head = new Part('head');
  Object.assign(globalThis, { __LOADER_CSS__: '.movement {}', document: { body, head, createElement: (tag: string) => new Part(tag) }, window: browser });
  const calls: { action: PickerAction; answer: (r: PickerResult) => void; fail: () => void }[] = [];
  mountLocalUsers(action => new Promise<PickerResult>((answer, fail) => calls.push({ action, answer, fail: () => fail(new Error('private details')) })));
  const next = (op: PickerAction['op']) => {
    const call = calls.shift();
    assert.equal(call?.action.op, op);
    return call!;
  };
  const button = (text: string) => {
    const part = body.all().find(el => el.tag === 'button' && el.text.includes(text));
    assert.ok(part, text);
    return part;
  };
  const click = (text: string) => button(text).onclick!();
  const reply = async (op: PickerAction['op'], result: PickerResult) => {
    next(op).answer(result);
    await setImmediate();
  };
  function type(value: string) {
    const field = body.querySelector('input')!;
    field.value = value;
    field.oninput!();
    return field;
  }
  return {
    body, head, next, click, button, type, reply,
    quiet() { assert.equal(calls.length, 0); },
    focus() { browser.dispatchEvent(new Event('focus')); },
    back() { browser.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); },
    submit() { body.querySelector('form')!.onsubmit!(new Event('submit')); },
    async select() {
      await reply('list', list);
      click('2 of 2');
      await reply('select', home);
    },
  };
}

test('while something runs the page shows the one loading sign, beside its words or named for a screen reader', async () => {
  const p = picker();
  const signs = () => p.body.all().filter(el => el.innerHTML).map(el => [el.innerHTML, el.ariaLabel]);
  assert.deepEqual(signs(), [[loaderHtml(28), 'Loading']]);
  assert.match(p.head.text, /\.movement \{\}/, "the build's loader.css stands in the page, or the sign has no shape");
  await p.reply('list', list);
  assert.deepEqual(signs(), [], 'gone with the answer');
  p.click('Add another user');
  p.type('Pat');
  p.submit();
  assert.deepEqual(signs(), [[loaderHtml(14), undefined]]);
  assert.match(p.body.text, /Saving…/);
  await p.reply('create', { view: 'home', name: 'Pat', companies: [] });
  assert.deepEqual(signs(), []);
  assert.doesNotMatch(p.body.text, /Saving/);
});

test('Add another user is local; focus during the photo picker keeps the name. No company or second submit', async () => {
  const p = picker();
  await p.reply('list', list);
  p.click('Add another user');
  const input = p.type('  Pat  ');
  const file = p.body.all().find(el => el.type === 'file')!;
  file.files = [new File([], 'unused')];
  p.focus();
  assert.ok(input.isConnected);
  assert.equal(input.value.trim(), 'Pat');
  Object.assign(globalThis, { createImageBitmap: async () => ({ width: 320, height: 240, close() {} }) });
  const decode = file.onchange!();
  p.submit();
  p.quiet();
  await decode;
  p.submit();
  p.submit();
  p.back();
  const create = p.next('create');
  assert.deepEqual(create.action, { op: 'create', name: 'Pat', photo: 'data:image/jpeg;base64,QQ==' });
  create.answer({ view: 'home', name: 'Pat', companies: [] });
  await setImmediate();
  assert.match(p.body.text, /Pat.*No companies yet/);
  assert.doesNotMatch(p.body.text, /Dee|My ID|QR/);
  p.quiet();
});

test('one opaque row per namesake; refresh and back retire old controls and labels', async () => {
  const p = picker();
  await p.reply('list', list);
  const old = p.button('1 of 2');
  p.click('2 of 2');
  const select = p.next('select');
  assert.deepEqual(select.action, { op: 'select', row: 'right' });
  select.answer({ ...home, companies: [{ row: 'door', label: '<b>Studio</b>' }] });
  await setImmediate();
  const company = p.button('Studio');
  assert.equal(company.text, '<b>Studio</b>');
  assert.doesNotMatch(p.body.text, /left|right|door/);
  p.focus();
  await p.reply('refresh', home);
  old.onclick!();
  company.onclick!();
  p.quiet();
  assert.doesNotMatch(p.body.text, /Studio/);
  p.back();
  await p.reply('back', list);
  assert.doesNotMatch(p.body.text, /No companies yet/);
});

function join(p: ReturnType<typeof picker>) {
  p.click('Join an existing company');
  p.type('123');
  p.submit();
  p.quiet();
  const payload = '7'.repeat(8);
  const digits = payload + luhnDigit(payload);
  p.type(digits);
  p.submit();
  const call = p.next('join');
  assert.ok(call.action.op === 'join' && call.action.code === digits);
  return call;
}

test('Escape cancels lookup. Switching users discards the entire draft, even when old replies arrive last', async () => {
  const p = picker();
  await p.select();
  const first = join(p);
  p.back();
  await p.reply('cancel', home);
  const second = join(p);
  p.click('Switch user');
  await p.reply('back', list);
  p.click('1 of 2');
  await p.reply('select', { ...home, companies: [{ row: 'one', label: 'First' }] });
  first.answer({ view: 'error', reason: 'lookup' });
  second.answer({ view: 'opened' });
  await setImmediate();
  p.quiet();
  assert.match(p.body.text, /First/);
  assert.doesNotMatch(p.body.text, /code|Connect/);
});

test('Connect takes a pasted pair link: the company\'s key goes along, a link without one gives its digits, one that is not whole says so', async () => {
  const p = picker();
  await p.select();
  p.click('Join an existing company');
  const link = codeLink(NUMBER, KEYS[0]);
  p.type(link.replace(KEYS[0]!, KEYS[0]!.slice(1)));
  assert.ok(p.body.text.includes(CUT_LINK));
  p.submit();
  p.quiet();
  for (const [text, code] of [[` ${link}\n`, link], [link.replaceAll('#', '%23'), link], [codeLink(NUMBER), NUMBER], ['811 926-419', NUMBER]] as const) {
    p.type(text);
    assert.doesNotMatch(p.body.text, /not complete|Check the 9 digits/);
    p.submit();
    const call = p.next('join');
    assert.deepEqual(call.action, { op: 'join', code });
    call.answer({ view: 'error', reason: 'lookup' });
    await setImmediate();
  }
  p.type(`${NUMBER}1`);
  assert.match(p.body.text, /Check the 9 digits of the code\./);
  p.submit();
  p.quiet();
});

test('a company this PC has already: one fixed sentence in the open form, which takes the next code', async () => {
  const p = picker();
  await p.select();
  for (const [reason, words] of [
    ['yours', 'You already have this company on this PC.'],
    ['held', 'This company is already on this PC, with another user. One PC holds each company once for now.'],
  ] as const) {
    if (reason === 'held') {
      p.back();
      await p.reply('refresh', home);
    }
    join(p).answer({ view: 'error', reason });
    await setImmediate();
    assert.ok(p.body.text.includes(words));
    assert.doesNotMatch(p.body.text, /remove|try again/i);
    p.quiet();
    p.submit();
    p.next('join').answer({ view: 'error', reason: 'lookup' });
    await setImmediate();
    assert.ok(!p.body.text.includes(words));
    assert.match(p.body.text, /Could not connect/);
  }
});

test('Cancel loses the race to dispatch: consume the original result, read again, never replay', async () => {
  const p = picker();
  await p.select();
  const start = join(p);
  p.click('Cancel');
  await p.reply('cancel', { view: 'error', reason: 'busy' });
  p.focus();
  p.quiet();
  start.answer({ view: 'opened' });
  await setImmediate();
  await p.reply('refresh', home);
  assert.match(p.body.text, /No companies yet/);
  p.quiet();
});

test('lost New company reply clears the form; no details or automatic replay after focus', async () => {
  const p = picker();
  await p.select();
  p.click('New company');
  p.type('Studio');
  p.focus();
  p.submit();
  p.next('newCompany').fail();
  await setImmediate();
  p.focus();
  p.quiet();
  assert.match(p.body.text, /Check what was saved/);
  assert.doesNotMatch(p.body.text, /private details|Studio/);
  p.click('Refresh');
  await p.reply('refresh', { ...home, companies: [{ row: 'fresh', label: 'Studio' }] });
  p.click('Studio');
  assert.deepEqual(p.next('open').action, { op: 'open', row: 'fresh' });
  p.quiet();
});

test('My ID remembers New company only when chosen; Back clears it and never creates a company', async () => {
  for (const choice of ['link', 'setup', 'back']) {
    const p = picker();
    await p.reply('list', list);
    if (choice !== 'link') p.click('New company');
    if (choice === 'back') {
      p.back();
      await p.reply('back', list);
    }
    p.click('Link with My ID');
    assert.deepEqual(p.next('link').action, { op: 'link', setup: choice === 'setup' });
    p.quiet();
  }
});

test('New company resumes naming a linked user with the new setup intent', async () => {
  const p = picker();
  await p.reply('list', list);
  p.click('New company');
  p.click('2 of 2');
  await p.reply('select', { ...home, name: '', companies: [], resume: true });
  assert.deepEqual(p.next('resume').action, { op: 'resume', setup: true });
});

test('New company after selecting a user asks for the name before doing anything', async () => {
  const p = picker();
  await p.reply('list', list);
  p.click('New company');
  p.click('2 of 2');
  await p.reply('select', home);
  p.quiet();
  p.type('Studio');
  p.submit();
  assert.deepEqual(p.next('newCompany').action, { op: 'newCompany', company: 'Studio' });
});
