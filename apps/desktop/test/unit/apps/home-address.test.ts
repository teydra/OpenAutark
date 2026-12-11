// Task 3.1.138: a connected app at a plain http:// address on the home network (Home Assistant at
// http://homeassistant.local:8123) works only when the person added that exact address themselves. Then the client may
// use plain http there, and every sign-in address – metadata, redirects, authorize, token – is that origin or refused.
// Owns: these assertions. Never: a real network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHttpUrl } from '../../../src/runtime/apps/client/http.ts';
import { createAppOAuth } from '../../../src/runtime/apps/oauth/index.ts';
import { endpointUrl, type FetchLike } from '../../../src/runtime/apps/oauth/http.ts';
import { McpTransportError, type HttpTarget } from '../../../src/runtime/apps/types.ts';
import { addressKind, homeOrigin } from '../../../src/shared/home-address.ts';
import { world } from './oauth-fixture.ts';
import { appsFixture } from './service-fakes.ts';

const HOME = 'http://192.168.1.5:8123';
const MCP = `${HOME}/mcp`; // the fixture's resource path (Home Assistant's is /api/mcp/assist)
const PUBLIC = 'http://example.com:8123/mcp';
const DOC = 'https://openautark.com/oauth/client.json';
const forbidden = (error: unknown) => (error as { code?: string }).code === 'forbidden';

test('home network: *.local, 10/8, 172.16/12, 192.168/16 and fd00::/8 over plain http – nothing else', () => {
  for (const url of [MCP, 'http://10.0.0.7/mcp', 'http://172.16.0.1/x', 'http://172.31.9.9:8123/x', 'http://homeassistant.local:8123/api/mcp', 'http://[fd00::5]:8123/mcp']) {
    assert.equal(homeOrigin(url), new URL(url).origin, url);
  }
  for (const url of [PUBLIC, 'http://8.8.8.8/mcp', 'http://172.32.0.1/x', 'http://192.168.1.5.nip.io/mcp', 'http://10.example.com/', 'http://x.local.example.com/',
    'http://homeassistant:8123/', 'http://169.254.169.254/', 'http://[fe80::1]/', 'http://127.0.0.1:8123/', 'https://192.168.1.5:8123/', 'http://who@192.168.1.5/', 'not a url']) {
    assert.equal(homeOrigin(url), undefined, url);
  }
});

test('home network from 3.4.72: *.lan, *.home.arpa and Tailscale 100.64/10 (and its fd7a:115c:a1e0::/48) count as home', () => {
  for (const url of ['http://homeassistant.lan:8123/api/mcp', 'http://nas.home.arpa/mcp', 'http://100.64.0.1/mcp', 'http://100.101.102.103:8123/mcp', 'http://100.127.255.254/mcp',
    'http://[fd7a:115c:a1e0::1234]:8123/mcp', 'http://HomeAssistant.LAN/mcp']) {
    assert.equal(homeOrigin(url), new URL(url).origin, url);
    assert.equal(addressKind(url), 'home', url);
  }
  for (const url of ['http://100.63.255.255/mcp', 'http://100.128.0.1/mcp', 'http://100.0.0.1/mcp', 'http://example.lan.evil.com/mcp', 'http://x.home.arpa.evil.com/',
    'http://lan/', 'http://example.com/mcp', 'http://169.254.1.1/', 'http://[fe80::1]/']) {
    assert.equal(addressKind(url), 'needsHttps', url);
    assert.equal(homeOrigin(url), undefined, url);
  }
  assert.equal(addressKind('https://homeassistant.lan/mcp'), 'ok');
});

test('a public app never reaches a private address through discovery or a redirect: Tailscale 100.64/10 and home names are refused too', () => {
  for (const url of ['https://100.64.0.1/token', 'https://100.100.100.100/x', 'https://100.127.0.1/x', 'https://nas.lan/token', 'https://ha.home.arpa/x', 'https://ha.local/x',
    'https://192.168.1.5/x', 'https://169.254.169.254/x', 'https://[fd7a:115c:a1e0::1]/x']) {
    assert.equal(endpointUrl(url, false), undefined, url);
  }
  for (const url of ['https://100.63.0.1/x', 'https://100.128.0.1/x', 'https://auth.example.com/token', 'https://lan.example.com/x']) assert.ok(endpointUrl(url, false), url);
});

test('endpointUrl for a home app: its own origin only; MCP client: a private http address only with that origin', () => {
  assert.ok(endpointUrl(`${HOME}/auth/token`, HOME));
  for (const other of ['http://192.168.1.6:8123/auth/token', 'http://192.168.1.5:9000/auth/token', 'https://192.168.1.5:8123/auth/token',
    'https://auth.example.com/token', 'http://127.0.0.1:8123/auth/token', 'http://who@192.168.1.5:8123/auth/token']) {
    assert.equal(endpointUrl(other, HOME), undefined, other);
  }
  assert.equal(endpointUrl(PUBLIC, 'http://example.com:8123'), undefined, 'a public http address is no home');

  assert.equal(checkHttpUrl(MCP, HOME).href, MCP);
  const refused = (url: string, home?: string) => assert.throws(() => checkHttpUrl(url, home), (error: unknown) => error instanceof McpTransportError && error.sent === false, url);
  refused(MCP, 'http://192.168.1.6:8123');
  refused(PUBLIC);
  refused(PUBLIC, 'http://example.com:8123');
  assert.throws(() => checkHttpUrl(MCP), /add it in Settings › Apps › Add by address/, 'without the home: the reason and the way');
});

/** The fake server as if it ran at HOME: requests to HOME go to it, its answers name HOME. `change` edits one answer. */
async function atHome(t: { after(fn: () => unknown): void }, change?: (url: string, body: string) => Response | undefined) {
  const w = await world({ registration: false, cimd: true }, { clientMetadataUrl: DOC });
  const seen: string[] = [];
  const fetchFn: FetchLike = async (input, init) => {
    const asked = String(input);
    seen.push(asked);
    assert.ok(asked.startsWith(`${HOME}/`), `never leaves the home origin: ${asked}`);
    const response = await fetch(w.as.base + asked.slice(HOME.length), init);
    const body = (await response.text()).split(w.as.base).join(HOME);
    return change?.(asked, body) ?? new Response(response.status === 204 ? null : body, { status: response.status, headers: { 'content-type': response.headers.get('content-type') ?? '' } });
  };
  const oauth = createAppOAuth({ secrets: w.vault, kv: w.kv, clientName: 'Workforce', server: w.loopback.factory, timers: w.timers, now: w.clock.now, clientMetadataUrl: DOC, fetch: fetchFn });
  t.after(async () => { oauth.close(); await w.as.close(); });
  const input = { appId: 'ha', appName: 'Home Assistant', resourceUrl: MCP, challenge: w.challenge(), home: HOME };
  return { w, oauth, seen, input };
}

test('sign-in at a typed home address: metadata, authorize and token on that same origin', async (t) => {
  const { w, oauth, seen, input } = await atHome(t);
  const start = await oauth.begin(input);
  assert.ok(start.authUrl.startsWith(`${HOME}/authorize?`), 'the browser signs in at the home address');
  w.loopback.back(start.authUrl, w.as.authorize(start.authUrl.replace(HOME, w.as.base), { iss: HOME }));
  await start.done;
  assert.ok(seen.some((url) => url.includes('/.well-known/')) && seen.includes(`${HOME}/token`), seen.join(', '));
  assert.match((await oauth.authHeaders('ha', MCP)).authorization ?? '', /^Bearer /, 'the grant covers the typed address');
  assert.deepEqual(await oauth.authHeaders('ha', 'http://192.168.1.6:8123/mcp'), {}, 'no token for another host');
});

test('a typed home address whose metadata points to another host or port is refused before anything opens', async (t) => {
  const control = await atHome(t);
  (await control.oauth.begin(control.input)).cancel(); // the unchanged server does start a sign-in

  const header = await atHome(t);
  for (const other of ['http://192.168.1.9:8123', 'http://192.168.1.5:9000']) {
    const challenge = header.w.challenge({ resourceMetadata: `${other}/.well-known/oauth-protected-resource` });
    await assert.rejects(header.oauth.begin({ ...header.input, challenge }), forbidden, `401 header → ${other}`);
  }

  for (const field of ['authorization_endpoint', 'token_endpoint']) {
    for (const other of ['http://192.168.1.9:8123/x', 'http://192.168.1.5:9000/x', 'https://evil.example/x']) {
      const named = await atHome(t, (url, body) => (url.includes('oauth-authorization-server') ? Response.json({ ...JSON.parse(body) as object, [field]: other }) : undefined));
      await assert.rejects(named.oauth.begin(named.input), forbidden, `${field} → ${other}`);
      assert.deepEqual(named.w.loopback.tried, [], 'no listener opened');
    }
  }

  for (const other of ['http://10.0.0.1/meta', 'http://192.168.1.5:9000/meta', 'https://evil.example/meta']) {
    const moved = await atHome(t, (url) => (url.includes('oauth-protected-resource') ? new Response(null, { status: 302, headers: { location: other } }) : undefined));
    await assert.rejects(moved.oauth.begin(moved.input), forbidden, `redirect → ${other}`);
  }
});

// ------------------------------------------------------------------ the service: whose address it is

test('only an address the person added gets plain http: not one from mcp.json or an agent, not one changed afterwards, never a public one', async () => {
  const f = appsFixture();
  const lastHttp = () => f.servers.opened.filter((target): target is HttpTarget => target.kind === 'http').at(-1);
  const settle = async () => { await f.apps.idle(); f.timers.fireAll(); await f.apps.idle(); };
  const other = 'http://192.168.1.9:8123/mcp';
  for (const url of [MCP, PUBLIC, other]) f.servers.add(url, ['HassTurnOn'], { requires: { header: 'Authorization', value: 'Bearer oauth-access' } });
  f.apps.start();
  await settle();

  f.apps.mutate({ kind: 'add', entries: [{ name: 'by agent', entry: { url: MCP } }] });
  await settle();
  assert.equal(lastHttp()?.url, MCP);
  assert.equal(lastHttp()?.home, undefined);
  assert.deepEqual(f.kv.keys('typed:'), []);

  f.apps.mutate({ kind: 'add', entries: [{ name: 'public', entry: { url: PUBLIC } }] }, { byPerson: true });
  await settle();
  assert.equal(lastHttp()?.home, undefined, 'a public http address is never a home');

  f.apps.mutate({ kind: 'add', entries: [{ name: 'ha', entry: { url: MCP } }] }, { byPerson: true });
  await settle();
  assert.equal(lastHttp()?.home, HOME, 'the client may use plain http on its own origin');
  assert.equal(f.oauth.begins.at(-1)?.home, HOME, 'and its sign-in stays there');
  assert.deepEqual(f.kv.keys('typed:'), ['typed:ha']);

  // an agent edits the file: same name, another host on the home network
  f.data.write('mcp.json', { mcpServers: { ha: { url: other } } });
  f.changedFile();
  await settle();
  assert.equal(lastHttp()?.url, other);
  assert.equal(lastHttp()?.home, undefined, 'bound to the exact address the person added');

  f.apps.mutate({ kind: 'remove', id: 'ha', name: 'ha', transport: 'http' });
  await settle();
  assert.deepEqual(f.kv.keys('typed:'), [], 'removing the app drops the note');
  await f.apps.stop();
});

test('the single home rule keeps every verdict the old private-host list gave a public app', () => {
  const OLD = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.)|^\[(::1?|f[cd][0-9a-f]*:.*|fe[89ab][0-9a-f]*:.*|::ffff:.*)\]$|^localhost$|\.(localhost|local|lan|home\.arpa)$/i;
  for (const host of ['127.0.0.1', '127.1.2.3', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.1', '172.32.0.1', '172.15.0.1', '192.168.0.9', '192.169.0.1', '169.254.169.254',
    '100.64.0.1', '100.127.9.9', '100.63.0.1', '100.128.0.1', '[::1]', '[::]', '[fd00::5]', '[fc00::1]', '[fe80::1]', '[::ffff:7f00:1]', '[2001:db8::1]', 'localhost', 'a.localhost',
    'ha.local', 'nas.lan', 'ha.home.arpa', 'lan.example.com', 'example.com', '8.8.8.8']) {
    assert.equal(endpointUrl(`https://${host}/x`, false) === undefined, OLD.test(host), host);
  }
});
