// Where the numbers of people are kept (numbers.ts NumberStore): one Firestore document per number, named after it, with the
// number, its long form and its state, and nothing else. Beside them one document per day holds how often the server was
// used (counts.ts: amounts only). Spoken to over its REST interface with a service account of a project that holds only this.
// "Create" is one step in the database that fails when the document is there, so two servers at once cannot both take a
// number. No client reaches this database: a rule there cannot see an address, so it could limit nobody.
// Owns: the four calls, the account's login, reading the account from the environment. Never: limits, or a number, a long
// form, the account or a login in an error or a log line.

import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { isFingerprint } from './protocol.ts';
import type { NumberRecord, NumberStore } from './numbers.ts';

const TIMEOUT_MS = 5_000;
const DATABASE = 'https://firestore.googleapis.com/v1';
const LOGIN = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/datastore';
/** A login is replaced this long before it ends. */
const EARLY_MS = 5 * 60 * 1000;

export interface Account { project: string; email: string; key: KeyObject }

/** The account in `text` (the JSON file Google gives out for it, as it is or in base64), else undefined. */
export function accountOf(text: string): Account | undefined {
  try {
    const json = text.trim().startsWith('{') ? text : Buffer.from(text, 'base64').toString('utf8');
    const value = JSON.parse(json) as { project_id?: unknown; client_email?: unknown; private_key?: unknown };
    if (typeof value.project_id !== 'string' || !/^[a-z0-9-]{4,40}$/.test(value.project_id) || typeof value.client_email !== 'string' || typeof value.private_key !== 'string') return undefined;
    const key = createPrivateKey(value.private_key);
    return key.asymmetricKeyType === 'rsa' ? { project: value.project_id, email: value.client_email, key } : undefined;
  } catch {
    return undefined;
  }
}

/** The runtime's own errors can quote what was sent or answered (a login), and reasons are logged: only their kind goes on. */
async function plainly<T>(what: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    const { name, cause } = error as { name?: unknown; cause?: { code?: unknown } };
    throw new Error(`${what} failed (${[name, cause?.code].filter((word) => typeof word === 'string' && /^\w{1,40}$/.test(word)).join(', ')})`);
  }
}

/** Logins for `account`: one at a time, used until shortly before it ends; `forget` after the database refused it. */
export function loginFor(account: Account, ask: typeof fetch = fetch, now: () => number = Date.now): { token(): Promise<string>; forget(): void } {
  let held: { token: Promise<string>; until: number } | undefined;
  async function login(): Promise<{ token: string; seconds: number }> {
    const at = Math.floor(now() / 1000);
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const text = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: account.email, scope: SCOPE, aud: LOGIN, iat: at, exp: at + 3600 })}`;
    const assertion = `${text}.${createSign('RSA-SHA256').update(text).sign(account.key).toString('base64url')}`;
    const response = await plainly("the database's login", () => ask(LOGIN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }));
    if (!response.ok) throw new Error(`the database's login answered ${response.status}`);
    const answer = await plainly("the database's login", () => response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof answer.access_token !== 'string') throw new Error("the database's login gave none");
    return { token: answer.access_token, seconds: Number(answer.expires_in) || 3600 };
  }
  return {
    token: () => {
      if (held && now() < held.until) return held.token;
      const mine: NonNullable<typeof held> = { token: Promise.resolve(''), until: Infinity };
      mine.token = login().then((fresh) => { mine.until = now() + fresh.seconds * 1000 - EARLY_MS; return fresh.token; }, (error: unknown) => { if (held === mine) held = undefined; throw error; });
      held = mine;
      return mine.token;
    },
    forget: () => { held = undefined; },
  };
}

/** `project`'s numbers; `base` and `login` are the real ones unless a test names others (the emulator speaks the same). */
export function firestoreNumbers(options: { project: string; login: { token(): Promise<string>; forget(): void }; ask?: typeof fetch; base?: string }): NumberStore {
  const { project, login, ask = fetch, base = DATABASE } = options;
  const documents = `projects/${project}/databases/(default)/documents`;

  async function call(method: string, path: string, body: object): Promise<{ status: number; answer: unknown }> {
    const token = await login.token();
    return plainly('the database call', async () => {
      const response = await ask(`${base}/${documents}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 401) login.forget();
      return { status: response.status, answer: response.ok ? await response.json() : (await response.body?.cancel(), undefined) };
    });
  }
  const failed = (what: string, status: number) => new Error(`${what} answered ${status}`);
  const text = (value: string) => ({ stringValue: value });

  return {
    async get(number: string): Promise<NumberRecord | undefined> {
      // This call says "missing" in so many words; a plain read answers 404 for a wrong database as well.
      const { status, answer } = await call('POST', ':batchGet', { documents: [`${documents}/numbers/${number}`] });
      if (status !== 200) throw failed('the read', status);
      const entry = (Array.isArray(answer) ? answer : []).find((part: { found?: unknown; missing?: unknown } | null) => part?.found || part?.missing) as
        { missing?: string; found?: { fields?: Record<string, { stringValue?: string } | undefined> } } | undefined;
      if (entry?.missing) return undefined;
      const long = entry?.found?.fields?.long?.stringValue;
      if (!isFingerprint(long)) throw new Error('the read gave no record');
      return { long, state: entry?.found?.fields?.state?.stringValue === 'set up' ? 'set up' : 'taken' };
    },
    async create(number: string, long: string): Promise<boolean> {
      const { status } = await call('POST', `/numbers?documentId=${number}`, { fields: { number: text(number), long: text(long), state: text('taken') } });
      if (status === 200) return true;
      if (status === 409) return false;
      throw failed('the create', status);
    },
    async setUp(number: string): Promise<void> {
      const { status } = await call('PATCH', `/numbers/${number}?updateMask.fieldPaths=state&currentDocument.exists=true`, { fields: { state: text('set up') } });
      if (status !== 200) throw failed('the update', status);
    },
    async add(day: string, amounts: Record<string, number>): Promise<void> {
      // Added inside the database, so a restarted server and the one it replaces do not undo each other's numbers. A field's
      // name is a version and a kind (counts.ts): in backquotes it may hold dots and spaces.
      const fieldTransforms = Object.entries(amounts).map(([field, amount]) => ({ fieldPath: `\`${field}\``, increment: { integerValue: String(amount) } }));
      // An update that names no field to replace: it makes the day's document when there is none and keeps what is in it.
      const write = { update: { name: `${documents}/counts/${day}` }, updateMask: { fieldPaths: [] }, updateTransforms: fieldTransforms };
      const { status } = await call('POST', ':commit', { writes: [write] });
      if (status !== 200) throw failed('the count', status);
    },
  };
}

/** The store the environment names (RELAY_NUMBERS_ACCOUNT), or none: this server then gives out no numbers. */
export function numbersFromEnv(env: Record<string, string | undefined>, log: (message: string) => void = () => undefined): NumberStore | undefined {
  if (!env.RELAY_NUMBERS_ACCOUNT) return undefined;
  const account = accountOf(env.RELAY_NUMBERS_ACCOUNT);
  if (!account) { log('RELAY_NUMBERS_ACCOUNT is no service account: no numbers'); return undefined; }
  return firestoreNumbers({ project: account.project, login: loginFor(account) });
}
