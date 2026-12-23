// Where the numbers of people are kept (number-store.ts): what is asked of the database, how its answers are read, and the
// account's login. Google is a stand-in here; the last test talks to the Firestore emulator when FIRESTORE_EMULATOR_HOST names one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync, randomInt } from 'node:crypto';
import { accountOf, firestoreNumbers, loginFor, numbersFromEnv } from '../src/number-store.ts';

const LONG = 'ab'.repeat(32);
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const FILE = JSON.stringify({ type: 'service_account', project_id: 'numbers-test', client_email: 'numbers@numbers-test.example', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });

interface Call { url: string; method: string; headers: Record<string, string>; body: any }
/** Answers each call with the next entry and keeps what was asked. */
function google(...answers: Array<[status: number, body?: unknown]>) {
  const calls: Call[] = [];
  const ask = (async (url: string, init: RequestInit) => {
    const text = String(init.body);
    calls.push({ url: String(url), method: init.method!, headers: init.headers as Record<string, string>, body: text.startsWith('{') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text)) });
    const [status, body] = answers.shift() ?? [500];
    return new Response(JSON.stringify(body ?? {}), { status });
  }) as unknown as typeof fetch;
  return { ask, calls };
}
const login = { token: async () => 'token', forget: () => undefined };
const at = 'projects/p/databases/(default)/documents';

test('taking a number creates its document only when there is none, with number, long form and state', async () => {
  const { ask, calls } = google([200], [409], [503]);
  const store = firestoreNumbers({ project: 'p', login, ask });
  assert.equal(await store.create('123456785', LONG), true);
  assert.deepEqual(calls[0], {
    url: `https://firestore.googleapis.com/v1/${at}/numbers?documentId=123456785`, method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: { fields: { number: { stringValue: '123456785' }, long: { stringValue: LONG }, state: { stringValue: 'taken' } } },
  });
  assert.equal(await store.create('123456785', LONG), false);
  await assert.rejects(store.create('123456785', LONG), (error: Error) => /503/.test(error.message) && !error.message.includes('123456785'));
});

test('reading tells "there is none" from "no answer"', async () => {
  const { ask, calls } = google(
    [200, [{ missing: `${at}/numbers/1`, readTime: 'x' }]],
    [200, [{ found: { name: 'n', fields: { number: { stringValue: '1' }, long: { stringValue: LONG }, state: { stringValue: 'set up' } } } }]],
    [404], [200, []], [200, [{ found: { fields: {} } }]],
  );
  const store = firestoreNumbers({ project: 'p', login, ask });
  assert.equal(await store.get('1'), undefined);
  assert.deepEqual(calls[0].body, { documents: [`${at}/numbers/1`] });
  assert.deepEqual(await store.get('1'), { long: LONG, state: 'set up' });
  for (const what of ['a wrong database', 'an empty answer', 'a broken record']) await assert.rejects(store.get('1'), what);
});

test('"set up" changes the state alone and never makes a document', async () => {
  const { ask, calls } = google([200], [404]);
  const store = firestoreNumbers({ project: 'p', login, ask });
  await store.setUp('1');
  assert.equal(calls[0].url, `https://firestore.googleapis.com/v1/${at}/numbers/1?updateMask.fieldPaths=state&currentDocument.exists=true`);
  assert.deepEqual([calls[0].method, calls[0].body], ['PATCH', { fields: { state: { stringValue: 'set up' } } }]);
  await assert.rejects(store.setUp('1'));
});

test('one login serves until shortly before it ends, a refused one is replaced, a failed one is asked for again', async () => {
  let now = Date.parse('2026-12-23T10:00:00Z');
  const { ask, calls } = google([503], [200, { access_token: 'one', expires_in: 3600 }], [200, { access_token: 'two', expires_in: 3600 }], [200, { access_token: 'three', expires_in: 3600 }], [401], [200, { access_token: 'four' }]);
  const account = accountOf(FILE)!;
  const real = loginFor(account, ask, () => now);
  await assert.rejects(real.token());
  assert.deepEqual(await Promise.all([real.token(), real.token()]), ['one', 'one']);
  assert.equal(calls.length, 2, 'two at once ask once');
  const [head, body, signature] = calls[1].body.assertion.split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, Buffer.from(signature, 'base64url')));
  assert.deepEqual(JSON.parse(Buffer.from(body, 'base64url').toString()), {
    iss: 'numbers@numbers-test.example', scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now / 1000, exp: now / 1000 + 3600,
  });
  now += 54 * 60_000;
  assert.equal(await real.token(), 'one');
  now += 60_000;
  assert.equal(await real.token(), 'two');
  real.forget();
  const store = firestoreNumbers({ project: 'p', login: real, ask });
  await assert.rejects(store.get('1'), /401/);
  assert.equal(await real.token(), 'four');
});

test('an error of the runtime that quotes a login or an answer goes on as its kind only', async () => {
  const secret = 'ya29.secret-token';
  const quoting = (async () => { throw Object.assign(new TypeError(`"Bearer ${secret}" is an invalid header value`), { cause: { code: 'ECONNRESET' } }); }) as unknown as typeof fetch;
  const noJson = (async () => new Response(secret)) as unknown as typeof fetch; // the parser's error quotes the text
  const account = accountOf(FILE)!;
  const plain = (kind: RegExp) => (error: Error) => kind.test(error.message) && !String(error.stack).includes(secret) && error.cause === undefined;
  for (const [ask, kind] of [[quoting, /failed \(TypeError, ECONNRESET\)$/], [noJson, /failed \(SyntaxError\)$/]] as const) {
    await assert.rejects(loginFor(account, ask).token(), plain(kind));
    await assert.rejects(firestoreNumbers({ project: 'p', login, ask }).get('1'), plain(kind));
  }
});

test('the account comes from the environment, as it is or in base64; anything else means no numbers, and the log keeps it to itself', () => {
  assert.equal(accountOf(FILE)?.project, 'numbers-test');
  assert.equal(accountOf(Buffer.from(FILE).toString('base64'))?.project, 'numbers-test');
  const lines: string[] = [];
  assert.equal(numbersFromEnv({}, (line) => lines.push(line)), undefined);
  assert.equal(lines.length, 0);
  for (const bad of ['{', 'secret-text', FILE.replace('PRIVATE', 'BROKEN'), FILE.replace('numbers-test"', '../x"')]) assert.equal(numbersFromEnv({ RELAY_NUMBERS_ACCOUNT: bad }, (line) => lines.push(line)), undefined);
  assert.deepEqual([...new Set(lines)], ['RELAY_NUMBERS_ACCOUNT is no service account: no numbers']);
  assert.ok(numbersFromEnv({ RELAY_NUMBERS_ACCOUNT: FILE }));
});

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
test('the same calls against the Firestore emulator', { skip: !emulator && 'FIRESTORE_EMULATOR_HOST is not set' }, async () => {
  const store = firestoreNumbers({ project: 'demo-autark', base: `http://${emulator}/v1`, login: { token: async () => 'owner', forget: () => undefined } });
  const number = String(randomInt(1e8, 1e9));
  assert.equal(await store.get(number), undefined);
  await assert.rejects(store.setUp(number), 'there is none to set up');
  assert.equal(await store.get(number), undefined, 'and none was made');
  const both = await Promise.all([store.create(number, LONG), store.create(number, 'cd'.repeat(32))]);
  assert.deepEqual([...both].sort(), [false, true], 'two at once: one yes');
  const { long } = (await store.get(number))!;
  assert.equal(long, both[0] ? LONG : 'cd'.repeat(32));
  await store.setUp(number);
  assert.deepEqual(await store.get(number), { long, state: 'set up' });
});
