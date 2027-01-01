// 2.1.110 (Stanislaus 22.12.2026: "ich will aber keinen Code eingeben, ich will, dass es einfach, wenn ich im Browser
// bestätige, dass der Token da ist"): a plan sign-in started in the phone app has nothing to type. The page asks with
// `returns`, the app opens the sign-in page and listens where it returns to, and the page hands the answer to the PC that
// runs the sign-in – also after a lost connection, on another PC of the company, and in a page Android started anew.
// Owns: these assertions. Never: a browser, the app's own listener (Android SignInListenerTest) or a runtime (accounts/sign-in-return.test.ts).

import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import type { Account } from '../../../src/shared/model/providers.ts';
import { LOST_TEXT, RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { accounts } from '../../../src/ui/lib/store.ts';
import { toasts } from '../../../src/ui/lib/toasts.ts';
import { startPlanSetup, type PlanEnv } from '../../../src/ui/onboarding/plan-setup.ts';
import { adoptPort, onNative, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { awayAsk, awaySignIn, closeAwaySignIn, openSignInPage, openAwaySignIn, openReturnPage, switchToCode } from '../../../src/ui/settings/away-sign-in.ts';
import { startSignInBack } from '../../../src/ui/settings/sign-in-back.ts';

const CLAUDE = 'https://claude.com/cai/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A41234%2Fcallback&state=state-of-sign-in-1';
const AGAIN = CLAUDE.replace('state-of-sign-in-1', 'state-of-sign-in-2');
const PASTE = 'https://claude.com/cai/oauth/authorize?code=true&state=state-of-sign-in-3';
const ANSWER = 'code=made-up&state=state-of-sign-in-1';
/** A device page that already holds its code (Kimi Code, Grok Build): nothing comes back to the phone. */
const DEVICE = 'https://www.kimi.ai/code/authorize_device?user_code=K1M2-N3P4';

const account = (id: string, state: Account['state']): Account =>
  ({ id, provider: 'claude', label: 'Claude Code', auth: 'cli', enabled: true, state, priority: 0, detected: false, createdAt: 1 }) as Account;

/** This phone's storage, as a page started anew finds it. */
const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } } });
const KEY = 'wf.signInCancelled';
const kept = () => JSON.parse(stored.get(KEY) ?? '{}') as Record<string, { at: number; tell?: true }>;
const cancels = (calls: Array<[string, unknown]>) => calls.filter(([method]) => method === 'accounts.cancelLogin');
const wait = () => new Promise((resolve) => setTimeout(resolve, 20));

type Said = Record<string, unknown> & { t: string };
const ports: MessagePort[] = [];
const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  resetNativePort();
  for (const port of ports.splice(0)) port.close();
  mock.restoreAll();
  openAwaySignIn('acc_k', { url: 'https://example.test', code: 'X' }); // forgets that it was closed
  awaySignIn.value = null; accounts.value = []; toasts.value = [];
  stored.clear(); rpc.status.value = 'connecting';
});

/** Until `done` holds; the port's messages cross real event loops. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) { if (done()) return; await new Promise((resolve) => setTimeout(resolve, 5)); }
  assert.fail(`never: ${what}`);
}

/** The phone app over its port: what the page said to it, and `say` for its own lines. */
async function app(options: { signIn?: boolean; signInPage?: boolean; callPc?: boolean } = { signIn: true }): Promise<{ said: Said[]; say: (msg: Said) => void }> {
  const channel = new MessageChannel();
  ports.push(channel.port2);
  const said: Said[] = [];
  const say = (msg: Said) => channel.port2.postMessage(JSON.stringify(msg));
  channel.port2.onmessage = (event: MessageEvent) => {
    const msg = JSON.parse(event.data as string) as Said;
    if (msg.t === 'signin' || msg.t === 'signin.done' || msg.t === 'call.pc') said.push(msg);
    if (msg.t === 'call.pc') { say({ t: 'link.state', up: true, pc: msg['pc'] }); say({ t: 'call.pc', pc: msg['pc'], on: true }); }
  };
  adoptPort(channel.port1);
  const heard = new Promise<void>((resolve) => { const off = onNative('status', () => { queueMicrotask(() => off()); resolve(); }); });
  say({ t: 'status', connected: true, ...options });
  await heard;
  return { said, say };
}

/** The runtime: `answer` per call, every call noted; `open()` is the connection that came (again). */
function runtime(answer: (method: string, params: Record<string, unknown>) => unknown): { calls: Array<[string, Record<string, unknown>]>; open: () => void } {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const opening = new Set<() => void>();
  const opened = new Set<() => void>();
  mock.method(rpc, 'call', async (method: string, params: Record<string, unknown> = {}) => { calls.push([method, params]); return answer(method, params); });
  mock.method(rpc, 'onOpening', (fn: () => void) => { opening.add(fn); return () => { opening.delete(fn); }; });
  mock.method(rpc, 'onOpen', (fn: () => void) => { opened.add(fn); return () => { opened.delete(fn); }; });
  return { calls, open: () => { rpc.status.value = 'open'; for (const fn of [...opening, ...opened]) fn(); } };
}

const titles = () => toasts.value.map((toast) => toast.title);

test('only a phone app that takes the answer itself is asked for a sign-in without a code', async () => {
  assert.deepEqual(awayAsk(), {}, 'a browser');
  await app({});
  assert.deepEqual(awayAsk(), {}, 'an older app');
  resetNativePort();
  await app({ signIn: true });
  assert.deepEqual(awayAsk(), { returns: true });
});

test('sign in: the app gets the page and where it returns to, the confirmed answer reaches the PC, the sheet closes with one toast', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls } = runtime((method) => (method === 'accounts.loginReturn' ? { ok: true } : null));
  const phone = await app();
  stops.push(startSignInBack(5));
  assert.equal(openAwaySignIn('acc_k', { url: CLAUDE, returns: true }), true);
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: CLAUDE, returns: true });
  await until(() => phone.said.length > 0, 'the app heard of the sign-in');
  assert.deepEqual(phone.said, [{ t: 'signin', id: 'acc_k', url: CLAUDE, port: 41234, path: '/callback', state: 'state-of-sign-in-1', open: true }]);
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => awaySignIn.value === null, 'the sheet closed');
  accounts.value = [account('acc_k', 'ok')];
  assert.deepEqual(calls.filter(([method]) => method === 'accounts.loginReturn'), [['accounts.loginReturn', { id: 'acc_k', query: ANSWER }]]);
  assert.deepEqual(titles(), ['Claude Code signed in']);
  await until(() => phone.said.some((msg) => msg.t === 'signin.done'), 'the app may forget the answer');
});

test('while the PC finishes, the sheet says so; a refused answer leaves it open to try again with a fresh page', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let answered: (result: unknown) => void = () => undefined;
  const { calls } = runtime((method) => {
    if (method === 'accounts.loginReturn') return new Promise((resolve) => { answered = resolve; });
    return method === 'accounts.login' ? { started: true, url: AGAIN, returns: true } : null;
  });
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  phone.say({ t: 'signin.back', id: 'acc_k', query: 'error=access_denied&state=state-of-sign-in-1' });
  await until(() => awaySignIn.value?.confirming === true, 'confirming');
  await until(() => calls.some(([method]) => method === 'accounts.loginReturn'), 'handed over');
  phone.say({ t: 'signin.back', id: 'acc_k', query: 'error=access_denied&state=state-of-sign-in-1' }); // the app's replay to a new port
  await new Promise((resolve) => setTimeout(resolve, 20));
  answered({ ok: false });
  await until(() => awaySignIn.value?.failed === true, 'failed');
  assert.equal(calls.filter(([method]) => method === 'accounts.loginReturn').length, 1, 'a replay does not hand it over twice');
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: CLAUDE, returns: true, failed: true });
  assert.deepEqual(titles(), []);
  await openReturnPage();
  assert.deepEqual(calls.at(-1), ['accounts.login', { id: 'acc_k', returns: true }]);
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: AGAIN, returns: true });
  await until(() => phone.said.some((msg) => msg.t === 'signin' && msg['state'] === 'state-of-sign-in-2' && msg['open'] === true), 'the app opens the fresh page');
});

test('the connection broke while the person was in the browser: the answer is handed over again until the PC has it', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let tries = 0;
  runtime((method) => {
    if (method !== 'accounts.loginReturn') return null;
    tries += 1;
    if (tries < 3) throw new Error(LOST_TEXT);
    return { ok: true };
  });
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => awaySignIn.value === null, 'signed in');
  assert.equal(tries, 3);
  assert.deepEqual(titles(), ['Claude Code signed in']);
});

test('the page came back on another PC of the company: the app moves it to the one that runs the sign-in first', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const order: string[] = [];
  runtime((method) => { if (method === 'accounts.loginReturn') { order.push('handed over'); return { ok: true }; } return null; });
  const phone = await app({ signIn: true, callPc: true });
  phone.say({ t: 'link.state', up: true, pc: 'dev_server' });
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER, pc: 'dev_home' });
  await until(() => awaySignIn.value === null, 'signed in');
  assert.deepEqual(phone.said.filter((msg) => msg.t === 'call.pc'), [{ t: 'call.pc', pc: 'dev_home' }]);
  assert.deepEqual(order, ['handed over']);
});

test('Android ended the page behind the browser: the new one shows the sign-in again, listens without opening it, and finishes it', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { open } = runtime((method) => {
    if (method === 'accounts.pendingLogin') return { id: 'acc_k', url: CLAUDE, returns: true };
    return method === 'accounts.loginReturn' ? { ok: true } : null;
  });
  const phone = await app();
  stops.push(startSignInBack(5));
  open();
  await until(() => awaySignIn.value !== null, 'the sheet is there again');
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: CLAUDE, returns: true });
  await until(() => phone.said.length > 0, 'the app listens again');
  assert.equal(phone.said[0]?.['open'], false, 'no second page over the person');
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => awaySignIn.value === null, 'signed in');
  assert.deepEqual(titles(), ['Claude Code signed in']);
});

test('the answer is there before the new page knows its sign-in: the sheet says that it goes on, and the toast comes', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let release: () => void = () => undefined;
  const { open } = runtime((method) => {
    if (method === 'accounts.pendingLogin') return { id: 'acc_k', url: CLAUDE, returns: true };
    return method === 'accounts.loginReturn' ? new Promise((resolve) => { release = () => resolve({ ok: true }); }) : null;
  });
  const phone = await app();
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await new Promise((resolve) => setTimeout(resolve, 20)); // it lies there before anything of the page listens
  stops.push(startSignInBack(5));
  open();
  await until(() => awaySignIn.value?.confirming === true, 'the sheet says so');
  assert.equal(phone.said.filter((msg) => msg.t === 'signin').length, 0, 'the running sign-in is not opened again meanwhile');
  release();
  await until(() => awaySignIn.value === null, 'signed in');
  assert.deepEqual(titles(), ['Claude Code signed in']);
});

test('a code sign-in in a browser is there again after a reload; one the person closed stays closed, and its toast still comes', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { open } = runtime((method) => (method === 'accounts.pendingLogin' ? { id: 'acc_k', url: PASTE, paste: true } : null));
  stops.push(startSignInBack(5));
  open();
  await until(() => awaySignIn.value !== null, 'the field for the code is there again');
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: PASTE });
  closeAwaySignIn();
  open();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(awaySignIn.value, null, 'closed is closed');
});

test('the person closed the sheet and confirmed afterwards: signed in, one toast, no sheet', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  runtime((method) => (method === 'accounts.loginReturn' ? { ok: true } : null));
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  closeAwaySignIn();
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => titles().length > 0, 'the toast');
  accounts.value = [account('acc_k', 'ok')];
  assert.deepEqual(titles(), ['Claude Code signed in']);
  assert.equal(awaySignIn.value, null);
});

test('the phone cannot listen or open a browser, or the person wants a code: the same sheet turns to the way with a code', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls } = runtime((method) => (method === 'accounts.login' ? { started: true, url: PASTE, paste: true } : null));
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  phone.say({ t: 'signin.back', id: 'acc_k', error: 'listen' });
  await until(() => awaySignIn.value?.url === PASTE, 'the code field');
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: PASTE });
  assert.deepEqual(calls.at(-1), ['accounts.login', { id: 'acc_k' }], 'asked without `returns`');
  await until(() => phone.said.some((msg) => msg.t === 'signin.done'), 'the app stops listening');
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  await switchToCode('acc_k');
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: PASTE });
});

test('a page that is only confirmed: the app opens it over itself at once and leaves it once the account works', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls, open } = runtime((method) => (method === 'accounts.pendingLogin' ? { id: 'acc_k', url: DEVICE, confirm: true } : null));
  const phone = await app({ signIn: true, signInPage: true });
  stops.push(startSignInBack(5));
  assert.equal(openAwaySignIn('acc_k', { url: DEVICE, confirm: true }), true);
  await until(() => phone.said.length > 0, 'the app heard of the page');
  assert.deepEqual(phone.said, [{ t: 'signin', id: 'acc_k', url: DEVICE, open: true }], 'nothing to listen for');
  phone.say({ t: 'signin.back', id: 'acc_k', error: 'open' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(awaySignIn.value, { id: 'acc_k', url: DEVICE, confirm: true }, 'its button stays');
  assert.deepEqual(calls.filter(([method]) => method === 'accounts.login'), [], 'and nothing starts over');
  awaySignIn.value = null; // a new page behind the browser
  open();
  await until(() => awaySignIn.value !== null, 'the sheet is there again');
  openSignInPage(awaySignIn.value!); // the button on it
  await until(() => phone.said.length === 2, 'the tap opened it again, the reload did not');
  accounts.value = [account('acc_k', 'ok')];
  assert.equal(awaySignIn.value, null);
  assert.deepEqual(titles(), ['Claude Code signed in']);
  await until(() => phone.said.length === 3, 'the app hears of the end');
  assert.deepEqual(phone.said.at(-1), { t: 'signin.done', id: 'acc_k' }, 'and is in front again');
});

test('a page that is only confirmed in a browser or an older app: it opens with the tap on the sheet', async () => {
  const opened: string[] = [];
  Object.assign(globalThis, { window: { open: (url: string) => { opened.push(url); return null; } } });
  stops.push(() => { delete (globalThis as { window?: unknown }).window; });
  for (const older of [false, true]) {
    const phone = older ? await app({ signIn: true }) : undefined;
    openAwaySignIn('acc_k', { url: DEVICE, confirm: true });
    assert.deepEqual(opened.splice(0), []);
    openSignInPage(awaySignIn.value!);
    assert.deepEqual(opened.splice(0), [DEVICE]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(phone?.said ?? [], []);
  }
});

test('a refusal that is not the connection ends the try at once', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let tries = 0;
  runtime((method) => {
    if (method !== 'accounts.loginReturn') return null;
    tries += 1;
    throw new RpcError({ code: 'not_found', message: 'The sign-in ended – start it again.' });
  });
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => awaySignIn.value?.failed === true, 'failed');
  assert.equal(tries, 1);
});

test('3.1.93: the X tells the PC once, the app stops listening, and only the account and the time are kept', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls, open } = runtime((method) => (method === 'accounts.pendingLogin' ? { id: 'acc_k', url: CLAUDE, returns: true } : { ended: true }));
  rpc.status.value = 'open';
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  closeAwaySignIn();
  closeAwaySignIn(); // a second tap on the X
  await until(() => phone.said.some((msg) => msg.t === 'signin.done'), 'the app stops listening');
  await wait();
  open(); // the connection comes again
  await wait();
  assert.deepEqual(cancels(calls), [['accounts.cancelLogin', { id: 'acc_k' }]]);
  assert.equal(awaySignIn.value, null);
  assert.deepEqual(Object.keys(kept()), ['acc_k']);
  assert.deepEqual(Object.keys(kept()['acc_k']!), ['at'], 'heard: nothing left to tell; no address, no code');
});

test('3.1.93: a page started anew keeps a cancelled sheet away, for as long as that sign-in could run', async () => {
  accounts.value = [account('acc_r', 'needs_login')];
  const { open } = runtime((method) => (method === 'accounts.pendingLogin' ? { id: 'acc_r', url: CLAUDE, returns: true } : null));
  stops.push(startSignInBack(5));
  stored.set(KEY, JSON.stringify({ acc_r: { at: Date.now() - 60_000 } })); // what the page before left
  open();
  await wait();
  assert.equal(awaySignIn.value, null);
  stored.set(KEY, JSON.stringify({ acc_r: { at: Date.now() - 16 * 60_000 } }));
  open();
  await until(() => awaySignIn.value !== null, 'an old entry holds nothing back');
});

test('3.1.93: the X without a connection is told on the next one, once, before the PC is asked for its sign-in', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls, open } = runtime((method) => (method === 'accounts.pendingLogin' ? null : { ended: true }));
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  closeAwaySignIn();
  await wait();
  assert.equal(calls.length, 0, 'nothing waits in the queue: it would go out a second time');
  open();
  await wait();
  assert.deepEqual(calls.map(([method]) => method), ['accounts.cancelLogin', 'accounts.pendingLogin']);
  open();
  await wait();
  assert.equal(cancels(calls).length, 1);
});

test('3.1.93: a cancel lost with the connection is told again; an older PC that refuses the call is asked once and its sheet stays away', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let tries = 0;
  const { calls, open } = runtime((method) => {
    if (method === 'accounts.pendingLogin') return { id: 'acc_k', url: CLAUDE, returns: true };
    tries += 1;
    throw tries === 1 ? new Error(LOST_TEXT) : new RpcError({ code: 'not_found', message: 'Unknown method accounts.cancelLogin' });
  });
  rpc.status.value = 'open';
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  closeAwaySignIn();
  await wait();
  for (let i = 0; i < 2; i += 1) { open(); await wait(); }
  assert.equal(cancels(calls).length, 2);
  assert.equal(awaySignIn.value, null, 'the remembered account alone keeps it away');
});

test('3.1.93: a new start forgets the close and the cancel not yet told – it would end the new sign-in', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls, open } = runtime((method) => (method === 'accounts.pendingLogin' ? { id: 'acc_k', url: AGAIN, returns: true } : null));
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  closeAwaySignIn();
  openAwaySignIn('acc_k', { url: AGAIN, returns: true });
  assert.deepEqual(kept(), {});
  awaySignIn.value = null; // a new page
  open();
  await until(() => awaySignIn.value !== null, 'the new sign-in is there after a reload');
  assert.deepEqual(cancels(calls), []);
});

test('3.1.93: while the answer is on its way to the PC the X only closes the sheet: nothing is cancelled and the toast comes', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let answered: (result: unknown) => void = () => undefined;
  const { calls } = runtime((method) => (method === 'accounts.loginReturn' ? new Promise((resolve) => { answered = resolve; }) : null));
  rpc.status.value = 'open';
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => calls.some(([method]) => method === 'accounts.loginReturn'), 'handed over');
  assert.equal(awaySignIn.value?.confirming, true);
  closeAwaySignIn();
  assert.equal(awaySignIn.value, null);
  answered({ ok: true });
  await until(() => titles().length > 0, 'the toast');
  assert.deepEqual(cancels(calls), []);
  assert.deepEqual(kept(), {});
});

test('3.1.93: what the app still says about a cancelled page brings no sheet back and starts nothing', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  const { calls } = runtime((method) => {
    if (method === 'accounts.loginReturn') throw new RpcError({ code: 'not_found', message: 'The sign-in ended – start it again.' });
    return { ended: true };
  });
  rpc.status.value = 'open';
  const phone = await app();
  stops.push(startSignInBack(5));
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  closeAwaySignIn();
  phone.say({ t: 'signin.back', id: 'acc_k', query: ANSWER });
  await until(() => calls.some(([method]) => method === 'accounts.loginReturn'), 'handed over');
  phone.say({ t: 'signin.back', id: 'acc_k', error: 'listen' });
  await wait();
  assert.equal(awaySignIn.value, null);
  assert.deepEqual(titles(), []);
  assert.deepEqual(calls.filter(([method]) => method === 'accounts.login'), []);
});

test('3.1.93: the X while the PC is asked for the page anew: cancelled again once it answered, no sheet and no page', async () => {
  accounts.value = [account('acc_k', 'needs_login')];
  let answered: (result: unknown) => void = () => undefined;
  const { calls } = runtime((method) => (method === 'accounts.login' ? new Promise((resolve) => { answered = resolve; }) : { ended: true }));
  rpc.status.value = 'open';
  const phone = await app();
  openAwaySignIn('acc_k', { url: CLAUDE, returns: true });
  const again = openReturnPage();
  closeAwaySignIn();
  answered({ started: true, url: AGAIN, returns: true });
  await again;
  await wait();
  assert.equal(awaySignIn.value, null);
  assert.equal(cancels(calls).length, 2, 'the second one ends what the call started');
  assert.ok(!phone.said.some((msg) => msg.t === 'signin' && msg['state'] === 'state-of-sign-in-2'));
});

test('the first-run plan button: the app opens the page, a second tap asks the PC and opens nothing twice', async () => {
  const phone = await app();
  const list = signal<Account[]>([]);
  let waiting = 0;
  let login: { url?: string; returns?: true } = { url: AGAIN, returns: true };
  const env: PlanEnv = {
    rpc: { add: async () => ({ ...account('acc_new', 'needs_login'), signInUrl: CLAUDE, returns: true }), recheck: async () => ({}), login: async () => login, try: async () => ({ ok: true as const, ms: 1, model: 'test' }) },
    accounts: list, report: () => null, focus: () => { waiting += 1; return () => undefined; }, show: () => undefined,
  };
  const flow = startPlanSetup('claude', env);
  await until(() => waiting > 0, 'the wait runs');
  assert.deepEqual(awaySignIn.value, { id: 'acc_new', url: CLAUDE, returns: true });
  assert.equal(await flow.again(), null, 'the app opened it');
  login = {};
  assert.equal(await flow.again(), null, 'no answer from the PC: the page it opened first');
  await until(() => phone.said.length === 3, 'three openings');
  assert.deepEqual(phone.said.map((msg) => msg['state']), ['state-of-sign-in-1', 'state-of-sign-in-2', 'state-of-sign-in-1']);
  list.value = [account('acc_new', 'ok')];
  assert.equal((await flow.done).ok, true);
});
