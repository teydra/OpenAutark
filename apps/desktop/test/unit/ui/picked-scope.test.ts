// Whose a picked file is (src/ui/lib/local-file-store.ts pickedScope). An older PC does not name the device in session.info; the
// same pairing on an updated PC does. A pick queued before must still be its own then, and never another pairing's or person's:
// a browser knows its pairing by its token, a phone app by its origin (one per company), and without either only the id counts.
// Owns: these assertions. Never: a real browser store, token or phone (globals are fakes).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { keepPicked, localFileBlob, ownFiles, pickedScope } from '../../../src/ui/lib/local-file-store.ts';
import { readToken } from '../../../src/ui/lib/rpc-token.ts';
import { session } from '../../../src/ui/lib/session.ts';

const BROWSER = 'Mozilla/5.0 Chrome/140';
const APP = 'Mozilla/5.0 AutarkAndroid/2.1';

/** A page with its own web storage; a test may make the returned one throw. */
function page(t: TestContext, userAgent: string) {
  const data = new Map<string, string>();
  const store = {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  const fakes = { localStorage: store, location: { hash: '', pathname: '/', search: '' }, history: { replaceState: () => undefined }, navigator: { userAgent } };
  for (const [name, value] of Object.entries(fakes)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
  }
  t.after(() => { session.value = null; });
  return store;
}

/** The browser opens a pairing link: the token goes where the connection reads it. */
function pair(token: string): void {
  (globalThis as unknown as { location: { hash: string } }).location.hash = `#token=${token}`;
  assert.equal(readToken(), token);
}

/** A PC says who this is; the scope from then on. */
function signIn(who: object = {}): string {
  session.value = { kind: 'device', secure: true, allowedMethods: [], ...who } as unknown as SessionInfo;
  return pickedScope();
}
const pick = () => ({ fileId: keepPicked({ blob: new Blob(['one']), name: 'one.txt' }) });
const text = async (file: { fileId: string }) => (await localFileBlob(file.fileId))?.text();

for (const [name, agent] of [['a browser', BROWSER], ['a phone app', APP]] as const) {
  test(`${name}: a pick made while an older PC named no device is still its own when the updated PC names it, and back`, async (t) => {
    const store = page(t, agent);
    if (agent === BROWSER) pair('tok_secret');
    const scope = signIn();
    const file = pick();
    assert.equal(signIn({ device: 'dev_a' }), scope);
    assert.ok(ownFiles([file]));
    assert.equal(await text(file), 'one');
    assert.equal(signIn(), scope, 'the company\'s other PC may still be the older one');
    session.value = null; // the page starts again
    assert.equal(signIn({ device: 'dev_a' }), scope);
    assert.ok(ownFiles([file]));
    assert.ok(!file.fileId.includes('tok_secret'), 'the token is in no id');
    assert.deepEqual([...store.data].filter(([key, value]) => key !== 'wf.token' && value.includes('tok_secret')), []);
  });

  test(`${name}: the owner and each person have their own picks in one pairing's store`, async (t) => {
    page(t, agent);
    if (agent === BROWSER) pair('tok_a');
    signIn();
    const file = pick();
    const scopes = [pickedScope(), signIn({ kind: 'person', person: { id: 'per_a' } }), signIn({ kind: 'person', person: { id: 'per_b' }, device: 'dev_a' }), signIn({ kind: 'owner' })];
    assert.equal(new Set(scopes).size, 4);
    signIn({ kind: 'person', person: { id: 'per_a' }, device: 'dev_a' });
    assert.equal(pickedScope(), scopes[1], 'the same person, now with the device named');
    assert.equal(ownFiles([file]), false);
    assert.equal(await text(file), undefined);
    assert.notEqual(signIn({ kind: 'person', device: 'dev_a' }), signIn({ kind: 'person', device: 'dev_b' }), 'a person nobody named: only the device id counts');
  });
}

test('a browser paired again has another scope, named or not; a token another tab stores is not the running session\'s', async (t) => {
  page(t, BROWSER);
  pair('tok_a');
  const scope = signIn();
  const file = pick();
  pair('tok_b');
  assert.equal(pickedScope(), scope, 'this session is still the first pairing\'s');
  for (const who of [{}, { device: 'dev_b' }]) {
    assert.notEqual(signIn(who), scope);
    assert.equal(ownFiles([file]), false);
    assert.equal(await text(file), undefined);
  }
  pair('tok_a');
  assert.equal(signIn({ device: 'dev_a' }), scope);
  assert.ok(ownFiles([file]));
});

test('the scope is taken as the session arrives, also when nobody asked for it before another tab stored its token', (t) => {
  page(t, BROWSER);
  pair('tok_a');
  const scope = signIn({ device: 'dev_a' });
  signIn({ kind: 'owner' });
  session.value = { kind: 'device', device: 'dev_a', secure: true, allowedMethods: [] };
  pair('tok_b');
  assert.equal(pickedScope(), scope);
});

test('a phone app paired again under another device id starts clean, also where a PC then names no device', async (t) => {
  page(t, APP);
  signIn();
  const file = pick();
  const first = signIn({ device: 'dev_a' });
  const second = signIn({ device: 'dev_b' });
  assert.notEqual(second, first);
  assert.equal(signIn(), second, 'the pairing that is there now, not the first');
  assert.equal(ownFiles([file]), false);
  assert.equal(await text(file), undefined);
});

test('without a proof of the pairing only the device id counts: no token, or storage that is blocked or full', (t) => {
  const store = page(t, BROWSER);
  const strict = () => {
    signIn();
    const file = pick();
    assert.notEqual(signIn({ device: 'dev_a' }), signIn({ device: 'dev_b' }));
    assert.equal(ownFiles([file]), false);
  };
  strict();
  pair('tok_a');
  store.getItem = () => { throw new Error('blocked'); };
  strict();
  Object.assign(globalThis.navigator, { userAgent: APP });
  strict();
  store.getItem = () => null;
  store.setItem = () => { throw new Error('full'); };
  strict();
});
