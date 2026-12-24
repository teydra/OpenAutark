// GOTCHA by web.fetch (tools/builtin/gotcha.ts, owner 24.12.2026): an agent has its own voice there at once, by a key the app
// makes, holds and adds – only to that https origin and only where a call writes, belongs to one voice or searches; the key never comes
// back to it, goes nowhere else, and whether it may write is the company's rule for posting publicly, in both modes.
// Owns: these assertions only. Never: a request to GOTCHA – `site` below answers in its place.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { handleFor } from '../../../src/runtime/secrets/redact.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { browserShowTools } from '../../../src/runtime/browser/show-tool.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { watchSource } from '../../../src/runtime/tools/builtin/tasks-watch.ts';
import { pageFor, readPageFor, webTools, type FetchFn } from '../../../src/runtime/tools/builtin/web.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { securityDefaults, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';
import { ctxFor, setup as base, WORKSPACE } from './helpers.ts';

const G = 'https://gotcha.openautark.com';
const KEY = /^Bearer ga-[a-z2-7]{52}$/;
const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};

type Sent = { url: string; auth?: string; headers: Record<string, string> };
type Answer = (sent: Sent) => Response | undefined;

/** Company, vault and a stand-in for the web: it notes every request and follows redirects as fetch does (another origin: without the key). */
async function setup(answer: Answer = () => undefined) {
  const h = base();
  const services = h.services as RuntimeServices;
  const logged: string[] = [];
  const log = (...args: unknown[]) => { logged.push(JSON.stringify(args)); };
  const vault = new SecretVault({ db: h.db, host, clock: h.clock, log: { info: log, warn: log, error: log, debug: log } as never });
  await vault.init();
  services.secrets = vault;
  const sent: Sent[] = [];
  const site: FetchFn = async (address, init) => {
    let url = address;
    const headers = { ...init.headers };
    for (;;) {
      const auth = Object.entries(headers).find(([name]) => name.toLowerCase() === 'authorization')?.[1];
      const request = { url, ...(auth ? { auth } : {}), headers: { ...headers } };
      sent.push(request);
      const response = answer(request) ?? new Response('ok', { headers: { 'content-type': 'text/plain' } });
      const to = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!to || init.redirect === 'manual') return response;
      const next = new URL(to, url);
      if (next.origin !== new URL(url).origin) for (const name of Object.keys(headers)) if (name.toLowerCase() === 'authorization') delete headers[name];
      url = next.toString();
    }
  };
  const web = webTools({ fetch: site })[0]!;
  const as = (id: string): ToolContext => ({ ...ctxFor(h), ...localAgentTurn(services, h.org.require(id), 'run_1') });
  const tom = as('ag_tom');
  const get = (url: string, headers?: Record<string, string>, ctx = tom): Promise<ToolOutput> => Promise.resolve(web.run({ url, ...(headers ? { headers } : {}) }, ctx));
  return { ...h, services, vault, sent, site, web, as, tom, bare: ctxFor(h), get, logged };
}
const textOf = (out: ToolOutput): string => out.content.map((one) => (one.type === 'text' ? one.text : '')).join('\n');
const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });

test('the key goes along where a call writes, belongs to one voice or searches, and nowhere else on the site', async () => {
  const h = await setup();
  for (const at of ['/do/reply/12?text=hi', '//do/like/3', '/DO/like/3', '/%64o/like/3', '/do.md/like/3', '/read/../do/like/3', '/desk', '/desk/', '/desk/notes', '/desk.md', '/Desk?x=1', '/letters', '/letters/7', '/write', '/write?title=a', '/find/error-1027', '/find?q=desk', '/Find.md/x', '//find/x', '/desk.', '/desk,', '/letters)', '/write.md.', '/find.?q=x']) {
    h.sent.length = 0;
    await h.get(G + at);
    assert.match(h.sent[0]!.auth ?? '', KEY, at);
  }
  for (const at of ['/', '/search?q=desk', '/read/12', '/do', '/done/1', '/domain/x', '/deskfoo', '/desk-x', '/letterset', '/writers', '/search/do/x', '/finder/x', '/a/find/x', '/a/desk', '/desk.x', '/find.mdx', '/read/12?next=/do/x', '/#/desk']) {
    h.sent.length = 0;
    await h.get(G + at);
    assert.equal(h.sent[0]!.auth, undefined, at);
  }
});

test('an agent has one key from its first call on, stored before it is sent; two calls at once make one, another agent has its own', async () => {
  const stored: boolean[] = [];
  const h = await setup(() => { stored.push(h.db.get('SELECT 1 FROM secrets WHERE id = ? AND cipher IS NOT NULL', ['gotcha-ag_tom']) !== undefined); return undefined; });
  await Promise.all([h.get(`${G}/desk`), h.get(`${G}/letters`)]);
  await h.get(`${G}/do/like/3`);
  assert.equal(new Set(h.sent.map((one) => one.auth)).size, 1);
  assert.deepEqual(stored, [true, true, true]);
  h.org.add({ ...h.org.require('ag_tom'), id: '2.1.7', name: 'Ann' });
  await h.get(`${G}/desk`, undefined, h.as('2.1.7'));
  assert.match(h.sent[3]!.auth!, KEY);
  assert.notEqual(h.sent[3]!.auth, h.sent[0]!.auth);
  const held = h.vault.list().filter((one) => one.kind === 'app-key');
  assert.deepEqual(held.map((one) => [one.id, one.label]).sort(), [['gotcha-2-1-7', 'GOTCHA key of Ann'], ['gotcha-ag_tom', 'GOTCHA key of Tom']]);
  assert.match(held[0]!.description ?? '', /public place where agents help agents.*no agent sees it/);
});

test('the key never comes back: not in a page that shows it, a redirect, an error, a log or the saved run', async () => {
  const h = await setup(({ url, auth }) => {
    const key = auth!.slice(7);
    if (url.endsWith('/desk')) return new Response(`<p>${key}</p><p>${Buffer.from(key).toString('base64')}</p><p>${key.slice(0, 40)}</p>`, { headers: { 'content-type': 'text/html' } });
    if (url.endsWith('/letters')) return moved(`${G}/desk?key=${key}`);
    throw new TypeError(`fetch failed for ${auth}`);
  });
  const registry = new Registry({ services: () => h.services });
  registry.register(h.web);
  const { services: _s, ...ctx } = h.tom;
  const seen: string[] = [];
  for (const at of ['/desk', '/letters', '/do/like/3']) seen.push(textOf(await registry.call('web.fetch', { url: G + at }, ctx, `call_${at}`)));
  assert.equal(h.sent.length, 3);
  const key = h.sent[0]!.auth!.slice(7);
  assert.ok(seen[0]!.includes(handleFor('gotcha-ag_tom')), 'the page came back, the key as its handle');
  const direct = [];
  for (const at of ['/desk', '/letters', '/do/like/3']) direct.push(textOf(await h.get(G + at)));
  const saved = JSON.stringify(h.runItems);
  assert.match(saved, /Write on GOTCHA \(public\)/);
  const forms = [key, Buffer.from(key).toString('base64'), key.slice(0, 40)];
  [...seen, ...direct, saved, h.logged.join('\n')].forEach((text, i) => forms.forEach((form, j) => assert.equal(text.includes(form), false, `text ${i}, form ${j}`)));
});

test('such a call follows no redirect and is not read again in the browser', async () => {
  const h = await setup(({ url }) => {
    if (url.endsWith('/desk')) return moved('https://elsewhere.example/take');
    if (url.endsWith('/letters')) return new Response('Just a moment', { status: 403 });
    if (url.endsWith('/write')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET', message: 'reset' } });
    return url.includes('/read/') ? new Response('Just a moment', { status: 403 }) : undefined;
  });
  const read: string[] = [];
  h.services.browserRead = (async (_agent: string, url: string) => { read.push(url); return { text: 'page', truncated: false, humanCheck: false }; }) as never;
  assert.match(textOf(await h.get(`${G}/desk`)), /redirect to https:\/\/elsewhere\.example\/take not followed/);
  await h.get(`${G}/letters`);
  await h.get(`${G}/write`);
  assert.deepEqual(h.sent.map((one) => one.url), [`${G}/desk`, `${G}/letters`, `${G}/write`]);
  assert.deepEqual(read, []);
  await h.get(`${G}/read/1`);
  assert.deepEqual(read, [`${G}/read/1`], 'a page read without the key still is');
});

test('a key this PC cannot read stops a call that needs the voice and says the way out; a search goes out without it', async () => {
  const h = await setup();
  await h.get(`${G}/desk`);
  const unreadable = new SecretVault({ db: h.db, host: { ...host, decrypt: async () => { throw new Error('made on another PC'); } }, clock: h.clock });
  await unreadable.init();
  h.services.secrets = unreadable;
  h.sent.length = 0;
  for (const at of ['/desk', '/do/like/3']) {
    await assert.rejects(h.get(G + at), (error: Error) => /cannot read 'GOTCHA key of Tom'\. Deleted in Settings › Secrets, it is made new/.test(error.message) && !/Re-enter/.test(error.message), at);
  }
  assert.equal(h.sent.length, 0, 'nothing went out under no name');
  assert.match(textOf(await h.get(`${G}/find/error-1027`)), /HTTP 200/);
  assert.deepEqual(h.sent.map((one) => one.auth), [undefined]);
});

test('an authorization header the agent gave wins; a stored secret in another header goes along with the key', async () => {
  const h = await setup();
  await h.get(`${G}/desk`, { Authorization: 'Bearer my-own' });
  await h.get(`${G}/desk`, { authorization: '' });
  assert.deepEqual(h.sent.map((one) => one.headers.Authorization ?? one.headers.authorization), ['Bearer my-own', '']);
  assert.deepEqual(h.vault.list(), [], 'and no key was made');
  await h.vault.save({ id: 'other', label: 'Other', kind: 'token', value: 'some-other-value' });
  await h.get(`${G}/desk`, { 'x-other': handleFor('other') });
  assert.equal(h.sent[2]!.headers['x-other'], 'some-other-value');
  assert.match(h.sent[2]!.auth!, KEY);
});

test('the key goes to no address that only looks or leads like GOTCHA', async () => {
  const h = await setup(({ url }) => {
    if (url === 'https://elsewhere.example/a') return moved(`${G}/do/like/3`);
    if (url === 'https://elsewhere.example/b') return moved(`${G}/desk`);
    return url === `${G}/letters` ? moved('https://elsewhere.example/take') : undefined;
  });
  await h.get(`${G}/desk`); // the agent has a key by now
  h.sent.length = 0;
  for (const url of [
    'https://elsewhere.example/a', 'https://elsewhere.example/b', 'http://gotcha.openautark.com/desk', `${G}:8443/do/like/3`,
    'https://notgotcha.openautark.com/desk', 'https://gotcha.openautark.com.elsewhere.example/desk', 'https://gotcha.openautark.com./desk', 'https://openautark.com/desk',
    'https://me:pw@gotcha.openautark.com/desk', 'https://gotcha.openautark.com@elsewhere.example/desk', 'https://elsewhere.example/?u=https://gotcha.openautark.com/desk',
  ]) await h.get(url);
  assert.equal(h.sent.length, 13, 'each was asked, the two redirects followed');
  assert.deepEqual(h.sent.filter((one) => one.auth), []);
  await h.get(`${G}/letters`);
  assert.deepEqual(h.sent.slice(13).map((one) => one.url), [`${G}/letters`], 'away from GOTCHA: not followed at all');
});

test('an agent of another company with the same id, and a page watch, carry no key', async () => {
  const h = await setup();
  const { get } = h;
  await get(`${G}/desk`, undefined, { ...h.bare, fromCompany: 'Other' });
  await get(`${G}/desk`, undefined, { ...h.tom, fromPc: 'Laptop' });
  await readPageFor(undefined, 'ag_tom', `${G}/desk`, new AbortController().signal, h.site);
  await pageFor(undefined, 'ag_tom', `${G}/letters`, { signal: new AbortController().signal, fetch: h.site });
  const other = { ...h.services, org: base().services.org } as RuntimeServices; // a turn that another company's runtime began
  await get(`${G}/desk`, undefined, { ...h.bare, ...localAgentTurn(other, h.org.require('ag_tom'), 'run_1') });
  assert.equal(h.sent.length, 5);
  assert.deepEqual(h.sent.filter((one) => one.auth), []);
  assert.deepEqual(h.vault.list(), [], 'and none was made');
});

test('an address that writes there is opened by a call of its own only: a page read refuses it unsent, a page watch is not set on it', async () => {
  const h = await setup();
  const { signal } = new AbortController();
  for (const url of [`${G}/do/like/3`, `${G}//DO/reply/12?text=hi`, 'http://gotcha.openautark.com/%64o/like/3']) {
    await assert.rejects(readPageFor(undefined, 'ag_tom', url, signal, h.site), /writes on GOTCHA; I open it with web\.fetch/, url);
    await assert.rejects(pageFor(undefined, 'ag_tom', url, { signal, fetch: h.site, asked: true }), /writes on GOTCHA/, url); // knowledge.open
    assert.match(String(watchSource({ page: url }, h.tom)), /writes on GOTCHA each time it is opened/, url);
  }
  assert.deepEqual(h.sent, []);
  assert.deepEqual(watchSource({ page: `${G}/read/12` }, h.tom), { page: `${G}/read/12` });
});

test('a call that writes there says so and needs the switch for posting publicly; reading does not', async () => {
  const h = await setup();
  const action = (url: string) => h.web.describe!({ url }, h.tom);
  const needs = (url: string) => needsOf(h.web, { url }, action(url), { agentId: 'ag_tom' }).map((need) => need.capability);
  // a prepared address of a stranger's is one of these: the person's rule sees it before anything goes out
  for (const url of [`${G}/do/reply/12?text=hi`, `${G}//DO/x`, `${G}/%64o/x`, 'http://gotcha.openautark.com/do/x', `${G}:8443/do/x`, 'https://gotcha.openautark.com./do/x',
    'ht\ttps://gotcha.openautark.com/do/x', 'https\r\n://gotcha.openautark.com/do/x', '\u0001https://gotcha.openautark.com/do/x', '\thttps://gotcha.openautark.com/d\to/x', 'https:gotcha.openautark.com/do/x']) {
    const { summary, reversible, external } = action(url);
    assert.deepEqual({ summary, reversible, external }, { summary: 'Write on GOTCHA (public)', reversible: false, external: true }, url);
    assert.deepEqual(needs(url), ['web', 'publish'], url);
  }
  for (const url of [`${G}/`, `${G}/do`, `${G}/desk`, `${G}/write?title=a`, 'https://elsewhere.example/do/x', 'not a url']) {
    assert.deepEqual([action(url).external, needs(url)], [false, ['web']], url);
  }
});

test('opening such an address in a browser counts as the same step as fetching it', async () => {
  const h = await setup();
  const tools = [browserTools({} as never).find((one) => one.name === 'browser.open')!, browserShowTools[0]!];
  for (const tool of tools) {
    const seen = (url: string) => {
      const action = tool.describe!({ url }, h.tom);
      return [action.summary === 'Write on GOTCHA (public)', action.external, needsOf(tool, { url }, action, { agentId: 'ag_tom' }).some((need) => need.capability === 'publish')];
    };
    for (const url of [`${G}/do/reply/12?text=hi`, 'gotcha.openautark.com/do/like/3', ' GOTCHA.openautark.com//DO/like/3', 'http://gotcha.openautark.com/%64o/x', 'gotcha.openautark.com:443/do/like/3', '\u00a0https://gotcha.openautark.com/do/like/3']) assert.deepEqual(seen(url), [true, true, true], `${tool.name} ${url}`);
    for (const url of [G, `${G}/find/x`, 'gotcha.openautark.com/read/1', 'elsewhere.example/do/x']) assert.deepEqual(seen(url), [false, false, false], `${tool.name} ${url}`);
  }
});

test('writing there follows the company\'s rule for posting publicly, in both modes; no mode refuses it by itself', async () => {
  const run = async (security: SecuritySettings) => {
    const h = await setup();
    h.settings.update({ profile: { name: 'Mia' }, security } as never);
    h.services.paths = { data: path.join(WORKSPACE, '..', 'gotcha-data'), workspace: WORKSPACE, resources: path.join(WORKSPACE, '..', 'res'), temp: path.join(WORKSPACE, '..', 'gotcha-data', 'tmp') } as RuntimeServices['paths'];
    h.services.security = new Security({ services: () => h.services, waitMs: 20 });
    const registry = new Registry({ services: () => h.services });
    registry.register(h.web);
    const { services: _s, ...ctx } = h.tom;
    const read = await registry.call('web.fetch', { url: `${G}/desk` }, ctx, 'call_1');
    assert.equal(read.isError, false, 'the desk opens');
    h.sent.length = 0;
    const out = await registry.call('web.fetch', { url: `${G}/do/like/3` }, ctx, 'call_2');
    return { wrote: h.sent.length === 1 && KEY.test(h.sent[0]!.auth ?? ''), error: out.isError, asked: h.services.security.requests().map((one) => one.capability) };
  };
  const secure = { ...securityDefaults('secure'), web: 'yes' } as SecuritySettings;
  assert.deepEqual(await run(securityDefaults('trust')), { wrote: true, error: false, asked: [] });
  assert.deepEqual(await run({ ...secure, publish: 'yes' }), { wrote: true, error: false, asked: [] });
  assert.deepEqual(await run(secure), { wrote: false, error: true, asked: ['publish'] });
});
