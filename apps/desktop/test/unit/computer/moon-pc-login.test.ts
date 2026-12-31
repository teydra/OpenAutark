// A saved login in a Windows program or a browser's window (src/runtime/computer/moon-pc-login.ts), with pretend windows and an
// invented login. No real window, account or network.
// Owns: whose page it is, which fields may take a login, and that the password goes into its own field or nowhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { callerOf } from '../../../src/runtime/computer/lease.ts';
import { humanActive } from '../../../src/runtime/computer/presence.ts';
import { pcSite, pcTakesLogin } from '../../../src/runtime/computer/moon-pc-login.ts';
import { workPcMoon, type PcMoonComputer } from '../../../src/runtime/computer/moon-work.ts';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { MoonPcSide } from '../../../src/runtime/computer/moon-side.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { UiNode } from '../../../src/runtime/computer/tree.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider } from '../moonwalk/ask-company.ts';
import { PASSWORD, USER, vault } from '../moonwalk/saved-shop.ts';

type Node = Partial<UiNode> & { p: number; role: string };
const nodesOf = (nodes: Node[]): UiNode[] => nodes.map((node, i) => ({ d: node.p < 0 ? 0 : 1, rid: String(i), name: '', rect: [10, 10 + i * 40, 300, 30], ...node }) as unknown as UiNode);

const top: Node = { p: -1, role: 'window', name: 'Shop', rect: [0, 0, 800, 600] };
const bar = (value: string, more: Partial<UiNode> = {}): Node => ({ p: 0, role: 'edit', name: 'Address and search bar', value, patterns: ['value'], ...more });
const doc = (p = 0, more: Partial<UiNode> = {}): Node => ({ p, role: 'document', name: 'Shop', rect: [0, 50, 800, 550], ...more });
const user = (p: number): Node => ({ p, role: 'edit', name: 'User name', patterns: ['value'] });
const secret = (p: number, more: Partial<UiNode> = {}): Node => ({ p, role: 'edit', name: 'Password', password: true, patterns: ['value'], ...more });
const button = (p: number): Node => ({ p, role: 'button', name: 'Log in', patterns: ['invoke'] });
/** A browser's window: 0 window, 1 address, 2 page, 3 user name, 4 password, 5 button. */
const web = (address: string, page = address): Node[] => [top, bar(address), doc(0, at(page)), user(2), secret(2), button(2)];
/** What a browser gives as the value of a page: its whole address. */
const at = (page: string): Partial<UiNode> => ({ value: /^https?:/.test(page) ? page : `https://${page}` });

test('the site is what the browser itself says, never a page', () => {
  const site = (nodes: Node[], process = 'chrome') => pcSite({ nodes: nodesOf(nodes) }, process);
  assert.equal(site(web('shop.test/login')), 'shop.test');
  assert.equal(site(web('https://shop.test/login'), 'msedge.exe'), 'shop.test');
  assert.equal(site(web('shoes for rain')), '');
  assert.equal(site([top, bar('shop.test', { focused: true }), doc(0, at('shop.test'))]), '', 'being typed');
  assert.equal(site([top, doc(0, at('shop.test')), { ...bar('shop.test'), p: 1 }]), '', 'a field in the page');
  assert.equal(site([top, bar('evil.test'), doc(0, at('evil.test')), { ...bar('shop.test'), p: 2 }]), 'evil.test');
  assert.equal(site([top, bar('evil.test'), bar('shop.test'), doc(0, at('shop.test'))]), '', 'two of them');
  assert.equal(site([top], 'Notes'), 'pc:notes');
  assert.equal(site([top], ''), '');
});

test('the address can be ahead of the page: while the old one still stands, there is no site', async () => {
  const site = (nodes: Node[]) => pcSite({ nodes: nodesOf(nodes) }, 'chrome');
  assert.equal(site(web('bank.test/login', 'http://shop.test/login')), '', 'the bank has not answered yet');
  assert.equal(site(web('bank.test/login')), 'bank.test', 'its page is there');
  assert.equal(site([top, bar('bank.test')]), '', 'no page yet');
  assert.equal(site([top, bar('bank.test'), doc()]), '', 'a page without an address');
  assert.equal(site([top, bar('bank.test'), doc(0, { value: 'bank.test is where you sign in' })]), '', 'words, no address');
  assert.equal(site([top, bar('bank.test'), doc(0, { ...at('shop.test'), offscreen: true }), doc(0, at('bank.test'))]), 'bank.test', 'another tab lies behind');
  assert.equal(site(web('bank.test/login', 'https://www.bank.test/login')), 'bank.test', 'the bar leaves www out');
  const early = await fill(web('bank.test/login', 'http://shop.test/login'), {}, { host: 'bank.test' });
  assert.ok(early.why);
  assert.deepEqual([early.filled, early.did], [[], []]);
  const left = await fill(web('shop.test/login'), {}, { before: web('bank.test/login', 'https://shop.test/login') });
  assert.ok(left.why);
  assert.deepEqual([left.filled, left.did], [[], []], 'it was on its way to the bank already');
});

test('a login goes into the one page a browser shows, never into a frame in it', () => {
  const takes = (nodes: Node[], at: number, process = 'chrome') => pcTakesLogin({ nodes: nodesOf(nodes) }, process)(at);
  assert.equal(takes(web('shop.test'), 4), true);
  assert.equal(takes(web('shop.test'), 1), false, 'the address field');
  assert.equal(takes([top, bar('shop.test'), doc(), doc(2), secret(3)], 4), false, 'a frame');
  assert.equal(takes([top, bar('shop.test'), doc(), doc(), secret(3)], 4), false, 'two pages side by side');
  assert.equal(takes([top, bar('shop.test'), doc(0, { offscreen: true }), doc(), secret(3)], 4), true, 'another tab lies behind');
  assert.equal(takes([top, secret(0)], 1, 'Notes'), true);
  assert.equal(takes([top, doc(), secret(1)], 2, 'Notes'), false, 'a page in a program can be any site\'s');
  for (const browser of ['chromium', 'librewolf', 'waterfox', 'zen', 'thorium']) assert.equal(pcSite({ nodes: nodesOf(web('shop.test/login')) }, browser), 'shop.test');
});

/** One window that takes values as Windows does: a password field tells only that something is in it. */
function pc(first: Node[], options: { process?: string; refuses?: boolean; ignores?: boolean; untold?: boolean; noFocus?: boolean; busy?: { at: 'key' | 'type'; leaves: boolean }; after?: (presses: number) => Node[]; onSet?: (show: (next: Node[]) => void) => void } = {}) {
  let nodes = nodesOf(first);
  let now = 1000;
  let busy = options.busy;
  let presses = 0;
  /** The person is at the mouse for a moment; the keys wait, and meanwhile they may click into another window. */
  const person = (at: string) => { if (busy?.at !== at) return; if (busy.leaves) for (const one of nodes) one.focused = false; busy = undefined; throw humanActive(); };
  const did: string[] = [];
  const filled: string[] = [];
  const show = (next: Node[]) => { nodes = nodesOf(next); };
  const put = (node: UiNode, value: string) => { if (node.password) filled.push(value); if (node.password && options.untold) return; node.value = node.password ? '********' : value; };
  const computer = {
    canControl: () => true,
    programNames: async () => [],
    windows: async () => [{ hwnd: 7, title: 'Shop', process: options.process ?? 'chrome', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false }],
    nodes: async () => ({ hwnd: 7, title: 'Shop', popups: [], truncated: false, nodes: structuredClone(nodes) }),
    focusWindow: async () => ({ focused: true }),
    refTo: ({ rid }: { rid: string }) => rid,
    act: async ({ ref, action, value }: { ref: string; action: string; value?: string }) => {
      const node = nodes.find(({ rid }) => rid === ref)!;
      did.push(`${action} ${node.name}`);
      if (action === 'set_value') {
        if (node.password && options.refuses) throw new WorkforceError('bad_request', 'this element takes no value');
        if (!(node.password && options.ignores)) put(node, value ?? '');
        if (node.password) options.onSet?.(show);
      }
      if (action === 'focus' && !options.noFocus) for (const one of nodes) one.focused = one === node;
      if (action === 'invoke' && options.after) show(options.after(presses++));
      else if (action === 'invoke' && node.name === 'Log in') show([top, bar('shop.test/orders'), doc(), { p: 2, role: 'text', name: '3 orders are open' }]);
      return { now: { ...node } };
    },
    click: async () => { did.push('click'); },
    key: async ({ combo }: { combo: string }) => { person('key'); did.push(combo); },
    type: async ({ text }: { text: string }) => { person('type'); did.push('type'); const at = nodes.find((node) => node.focused); if (at) put(at, text); },
  } as unknown as PcMoonComputer;
  return { computer, did, filled, show, wait: async (ms: number) => { now += ms; }, now: () => now };
}

async function fill(first: Node[], options: Parameters<typeof pc>[1] = {}, step: { host?: string; before?: Node[] } = {}) {
  const r = pc(first, options);
  const side = new MoonPcSide({ computer: r.computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: r.wait, now: r.now });
  const page = await new MoonTabPage(new MoonPhone(side).run, { apps: true, pc: true, now: r.now }).open();
  await page.look();
  const n = Number(Object.keys(page.names).find((key) => page.names[Number(key)] === 'Password'));
  if (step.before) r.show(step.before);
  const why = await page.do({ do: 'secret', n, text: PASSWORD, host: step.host ?? 'shop.test' }) ?? '';
  assert.ok(!why.includes(PASSWORD));
  assert.ok(!JSON.stringify(await page.look()).includes(PASSWORD));
  return { why, did: r.did, filled: r.filled };
}

test('the password goes to its field by itself, or is typed once the cursor stands there for sure', async () => {
  assert.deepEqual(await fill(web('shop.test/login')), { why: '', did: ['set_value Password'], filled: [PASSWORD] });
  for (const how of [{ refuses: true }, { ignores: true }]) {
    const { why, did, filled } = await fill(web('shop.test/login'), how);
    assert.deepEqual([why, filled, did.at(-1)], ['', [PASSWORD], 'type'], JSON.stringify(how));
  }
  const lost = await fill(web('shop.test/login'), { refuses: true, noFocus: true });
  assert.match(lost.why, /did not take the text/);
  assert.deepEqual([lost.filled, lost.did.includes('type')], [[], false]);
});

test('a program that never says whether its password field holds something is filled once and counts as filled', async () => {
  const program = (): Node[] => [top, user(0), secret(0), button(0)];
  for (const how of [{}, { refuses: true }]) {
    const r = pc(program(), { process: 'Ledger', untold: true, ...how });
    const side = new MoonPcSide({ computer: r.computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: r.wait, now: r.now });
    const page = await new MoonTabPage(new MoonPhone(side).run, { apps: true, pc: true, now: r.now }).open();
    await page.look();
    const n = Number(Object.keys(page.names).find((key) => page.names[Number(key)] === 'Password'));
    assert.equal(page.state[n], 'empty, secret');
    assert.equal(await page.do({ do: 'secret', n, text: PASSWORD, host: 'pc:ledger' }) ?? '', '');
    await page.look();
    assert.deepEqual([r.filled, page.state[n]], [[PASSWORD], 'filled, hidden'], JSON.stringify(how));
  }
});

test('another site, another page since the look, a frame: nothing goes in', async () => {
  for (const [name, first, step] of [
    ['a login of another site', web('shop.test/login'), { host: 'bank.test' }],
    ['the page changed', web('shop.test/login'), { before: web('evil.test/login') }],
    ['the field shows its words now', web('shop.test/login'), { before: [top, bar('shop.test/login'), doc(0, at('shop.test')), user(2), secret(2, { password: false }), button(2)] }],
    ['a frame', [top, bar('shop.test/login'), doc(0, at('shop.test')), doc(2, at('shop.test')), secret(3)], {}],
  ] as [string, Node[], { host?: string; before?: Node[] }][]) {
    const { why, filled, did } = await fill(first, {}, step);
    assert.ok(why, name);
    assert.deepEqual([filled, did.filter((one) => /type|set_value/.test(one))], [[], []], name);
  }
  const moved = await fill(web('shop.test/login'), { ignores: true, onSet: (show) => show(web('evil.test/login')) });
  assert.ok(moved.why);
  assert.deepEqual([moved.filled, moved.did.includes('type')], [[], false], 'it went on while the password was set');
});

test('a whole job signs in and goes on, and no model, report or event holds the password', async () => {
  const r = pc(web('shop.test/login'));
  const { secrets, used } = vault('https://shop.test');
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services, { secrets, spend: { record() {} } });
  const mock = provider((sent) => answered(JSON.stringify(sent.body.messages).includes('3 orders are open') ? '= "Three orders." "3 orders are open"' : 'x "needs a login"'));
  const services = h.services as RuntimeServices;
  const { signal } = new AbortController();
  const said: string[] = [];
  const out = await workPcMoon(services, {
    job: 'How many orders are open in the shop?', computer: r.computer, caller: callerOf({ agent: { id: 'ag_ada', name: 'Ada' } }), signal, payer: 'ag_ada', ref: 'run_1', window: 7,
    onStep: (line: string) => { said.push(line); },
  } as unknown as Parameters<typeof workPcMoon>[1], { fetch: mock.fetch, pause: noPause });
  assert.deepEqual(r.filled, [PASSWORD]);
  assert.deepEqual(used.sort(), ['p1 shop.test', 'u1 shop.test']);
  const heard = JSON.stringify([out, said, mock.sent.map((sent) => sent.body), h.events]);
  assert.match(heard, /Three orders/);
  assert.ok(!heard.includes(PASSWORD), 'the password went somewhere else');
  assert.ok(USER);
});

test('the window is gone after the press on "Log in": the press may have closed it, so it is not repeated', async () => {
  const r = pc(web('shop.test/login'));
  const { act } = r.computer;
  r.computer.act = async (step) => {
    const done = await act(step);
    if (step.action === 'invoke') { r.show(web('shop.test/login')); throw new WorkforceError('not_found', 'this element is gone'); }
    return done;
  };
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services, { secrets: vault('https://shop.test').secrets, spend: { record() {} } });
  await workPcMoon(h.services as RuntimeServices, {
    job: 'How many orders are open in the shop?', computer: r.computer, caller: callerOf({ agent: { id: 'ag_ada', name: 'Ada' } }), signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1', window: 7, onStep: () => {},
  } as unknown as Parameters<typeof workPcMoon>[1], { fetch: provider(() => answered('x "needs a login"')).fetch, pause: noPause });
  assert.deepEqual([r.filled, r.did.filter((one) => one === 'invoke Log in').length], [[PASSWORD], 1]);
});

test('a browser asks whether to save the password: that is no sign-in that failed, and the job may go on pressing', async () => {
  const bubble: Node[] = [{ p: 0, role: 'pane', name: 'Save password?' }, secret(4, { value: '********' })];
  const r = pc(web('shop.test/login'), { after: (at) => [top, bar('shop.test/orders'), doc(), { p: 2, role: 'button', name: 'More', patterns: ['invoke'] }, ...bubble, { p: 2, role: 'text', name: `Page ${at + 1}` }] });
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services, { secrets: vault('https://shop.test').secrets, spend: { record() {} } });
  const mock = provider((sent) => {
    const { content } = sent.body.messages.at(-1);
    const page = JSON.stringify(content);
    return answered(page.includes('Page 5') ? '= "Page five." "Page 5"' : `${/\[(\d{3}) More\]/.exec(JSON.stringify(sent.body.messages))?.[1] ?? 'x'}`);
  });
  await workPcMoon(h.services as RuntimeServices, {
    job: 'Go to page 5 in the shop.', computer: r.computer, caller: callerOf({ agent: { id: 'ag_ada', name: 'Ada' } }), signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1', window: 7, onStep: () => {},
  } as unknown as Parameters<typeof workPcMoon>[1], { fetch: mock.fetch, pause: noPause });
  const sent = JSON.stringify(mock.sent.map(({ body }) => body.messages));
  assert.match(sent, /signed in with @shop/);
  assert.doesNotMatch(sent, /tried to sign in|sent from here twice/);
  assert.equal(r.did.filter((one) => one === 'invoke More').length, 4);
});

test('the keys waited for the person, who clicked somewhere else meanwhile: nothing is typed there', async () => {
  for (const at of ['key', 'type'] as const) {
    const left = await fill(web('shop.test/login'), { refuses: true, busy: { at, leaves: true } });
    assert.match(left.why, /did not take the text/, at);
    assert.deepEqual([left.filled, left.did.includes('type'), left.did.includes('ctrl+a')], [[], false, at === 'type'], at);
    const stayed = await fill(web('shop.test/login'), { refuses: true, busy: { at, leaves: false } });
    assert.deepEqual([stayed.why, stayed.filled], ['', [PASSWORD]], at);
  }
});
