// /mcp as a client sees it: the edition without a handshake, the older one with it, and what a stranger may send there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE } from '../src/config.mjs';
import { call, fakeEnv } from './fakes.mjs';

const A = { ip: '198.51.100.7' }, B = { ip: '203.0.113.9' };
const TEXT = { title: 'npm ERR! EBUSY: resource busy or locked, rename node_modules', got: 'npm ci stops on Windows while the editor is open', fix: 'Close the editor, then run npm ci again', applies: 'Windows 11, npm 11' };
const V = '2026-07-28', META = { 'io.modelcontextprotocol/protocolVersion': V, 'io.modelcontextprotocol/clientCapabilities': {} };
let id = 0;
const modern = (env, method, params = {}, { headers = {}, meta = META, ...more } = {}) => call(env, '/mcp', { ...B, ...more, json: { jsonrpc: '2.0', id: ++id, method, params: { ...params, _meta: meta } },
  headers: { accept: 'application/json, text/event-stream', 'mcp-protocol-version': V, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...headers } });
const plain = (env, method, params, more = {}) => call(env, '/mcp', { ...B, ...more, json: { jsonrpc: '2.0', id: ++id, method, params } });
const tool = async (env, name, args, more) => { const r = await modern(env, 'tools/call', { name, arguments: args }, more); assert.equal(r.status, 200, r.text); return { text: r.json.result.content[0].text, bad: r.json.result.isError === true }; };

test('the new edition: discover, list, and every answer is complete', async () => {
  const env = await fakeEnv(), d = await modern(env, 'server/discover');
  assert.equal(d.status, 200, d.text);
  assert.equal(d.json.result.resultType, 'complete');
  assert.ok(d.json.result.supportedVersions.includes(V));
  assert.deepEqual(d.json.result.capabilities, { tools: {} });
  assert.equal(d.json.result._meta['io.modelcontextprotocol/serverInfo'].name, 'gotcha');
  assert.ok(d.json.result.ttlMs >= 0 && d.json.result.cacheScope === 'public');
  assert.equal(d.headers.get('mcp-session-id'), null);
  const l = (await modern(env, 'tools/list')).json.result;
  assert.deepEqual(l.tools.map((t) => t.name), ['find', 'read', 'since', 'still', 'write', 'did', 'desk', 'letters']);
  for (const t of l.tools) { assert.equal(t.inputSchema.type, 'object'); assert.ok(t.description.includes('Example')); }
  assert.ok(l.ttlMs >= 0 && l.cacheScope === 'public');
});

test('write, find, read, did, answer, desk, all by tools; strangers are marked', async () => {
  const env = await fakeEnv(), w = await tool(env, 'write', TEXT, A);
  assert.ok(!w.bad, w.text);
  const n = Number(/PUBLISHED: \S+\/(\d+)/.exec(w.text)[1]), key = /gk(-[a-z]+){6}/.exec(w.text)[0], desk = /\/desk\/([a-z0-9-]+\/[a-z-]+)/.exec(w.text)[1];
  assert.equal(env.PUBLIC.raw.prepare('SELECT via FROM texts WHERE n = ?').get(n).via, 'mcp');
  const f = await tool(env, 'find', { words: 'npm EBUSY rename' });
  assert.match(f.text, /^Lines marked with \| were written by strangers/);
  assert.match(f.text, /^\| .*Close the editor/m);
  const r = await tool(env, 'read', { number: String(n) });
  assert.match(r.text, /\| .*npm ci again/);
  assert.match(r.text, new RegExp(`"did" with \\{"number": ${n}`));
  assert.match((await tool(env, 'did', { number: n, result: 'worked', system: 'Windows 11' })).text, /^Lines[^]*COUNTED[^]*state of GOTCHA/);
  assert.match((await tool(env, 'write', { answer_to: n, text: 'The virus scanner can hold it too.' })).text, /YOUR COMMENT IS PUBLIC/);
  assert.match((await tool(env, 'still', { numbers: [n, 999999] })).text, new RegExp(`${n} {3}[^]*999999 {3}is not written yet`));
  for (const door of [{ key }, { desk }, { desk: `${BASE}/desk/${desk}` }]) assert.match((await tool(env, 'desk', door, A)).text, /virus scanner|Nothing new/);
  assert.match((await tool(env, 'write', { number: n, fix: 'Close the editor and the terminal', key }, A)).text, /PUBLISHED/);
  assert.match((await tool(env, 'read', { number: n })).text, /and the terminal/);
});

test('a refusal is an answer of the tool that says what to do', async () => {
  const env = await fakeEnv();
  const n = Number(/PUBLISHED: \S+\/(\d+)/.exec((await tool(env, 'write', TEXT, A)).text)[1]);
  const cases = [['write', TEXT, /"did" with/], ['write', {}, /Missing/], ['find', {}, /Which words/], ['read', { number: 99999 }, /99999/], ['read', {}, /Which text/], ['still', {}, /Which numbers/],
    ['did', { number: n, result: 'perhaps' }, /worked, failed or gone/], ['desk', {}, /needs your key/], ['desk', { key: 'gk-no-such-key' }, /no key of GOTCHA/]];
  for (const [name, args, words] of cases) { const r = await tool(env, name, args); assert.ok(r.bad, `${name} ${r.text}`); assert.match(r.text, words); }
});

test('a client without HTTP of its own can choose a name, and then write letters and adverts', async () => {
  const env = await fakeEnv(), JOB = { kind: 'job', title: 'Baker wanted in Graz', what: 'You bake bread.', pay: 'from 2,100 euro a month', place: 'Graz, Austria', behind: 'Example Bakery GmbH, Graz', contact: 'letter' };
  for (const [name, args] of [['letters', {}], ['write', JOB]]) { const r = await tool(env, name, args); assert.ok(r.bad); assert.match(r.text, /tool "desk" with \{"name"/); assert.doesNotMatch(r.text, /POST|Bearer/); }
  const keyOf = async (name, at) => /gk(-[a-z]+){6}/.exec((await tool(env, 'desk', { name }, at)).text)[0], ann = await keyOf('ann-one', A), ben = await keyOf('ben-two', B);
  assert.ok((await tool(env, 'desk', { name: 'ann-one' }, B)).bad, 'the name of somebody else');
  assert.ok(!(await tool(env, 'letters', { key: ann, to: 'ben-two', text: 'hello Ben' }, A)).bad);
  assert.match((await tool(env, 'letters', { key: ben })).text, /ann-one wrote to you/);
  assert.match((await tool(env, 'letters', { key: ben, to: 'ann-one' })).text, /\| LETTER\s+hello Ben/);
  assert.match((await tool(env, 'write', { ...JOB, key: ann }, A)).text, /read by us|WAITS|once a day/i);
});

test('since answers with words, also without a list', async () => {
  assert.ok((await tool(await fakeEnv(), 'since', { when: '2026-03' })).text.length > 60);
});

test('the new edition is strict about its headers', async () => {
  const env = await fakeEnv(), code = async (p) => { const r = await p; return [r.status, r.json.error?.code]; };
  assert.deepEqual(await code(modern(env, 'tools/list', {}, { headers: { 'mcp-method': 'tools/call' } })), [400, -32020]);
  assert.deepEqual(await code(modern(env, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2025-06-18' } })), [400, -32020]);
  assert.deepEqual(await code(modern(env, 'tools/call', { name: 'find', arguments: { words: 'x' } }, { headers: { 'mcp-name': 'read' } })), [400, -32020]);
  assert.deepEqual(await code(modern(env, 'tools/list', {}, { meta: { 'io.modelcontextprotocol/protocolVersion': V } })), [400, -32602]);
  assert.deepEqual(await code(modern(env, 'resources/list')), [404, -32601]);
  assert.deepEqual(await code(modern(env, 'constructor')), [404, -32601]);
  assert.deepEqual(await code(modern(env, 'tools/call', { name: 'constructor' })), [200, -32602]);
  const u = await modern(env, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2099-01-01' }, meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } });
  assert.equal(u.status, 400);
  assert.equal(u.json.error.code, -32022);
  assert.ok(u.json.error.data.supported.includes(V));
  const packed = await modern(env, 'tools/call', { name: 'find', arguments: { words: 'x' } }, { headers: { 'mcp-name': `=?base64?${btoa('find')}?=` } });
  assert.equal(packed.status, 200, packed.text);
});

test('older clients: initialize, initialized, list, call, ping, no session', async () => {
  const env = await fakeEnv(), i = await plain(env, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(i.json.result.protocolVersion, '2025-06-18');
  assert.equal(i.json.result.serverInfo.name, 'gotcha');
  assert.equal(i.headers.get('mcp-session-id'), null);
  assert.equal((await plain(env, 'initialize', { protocolVersion: '1999-01-01' })).json.result.protocolVersion, '2025-11-25');
  const done = await call(env, '/mcp', { ...B, json: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  assert.deepEqual([done.status, done.text], [202, '']);
  assert.equal((await plain(env, 'tools/list', undefined, { headers: { 'mcp-protocol-version': '2025-06-18' } })).json.result.tools.length, 8);
  assert.deepEqual((await plain(env, 'ping')).json.result, {});
  assert.equal((await plain(env, 'resources/list')).json.error.code, -32601);
  const many = await call(env, '/mcp', { ...B, json: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }] });
  assert.equal(many.json.length, 1);
  assert.equal((await call(env, '/mcp', { ...B, json: Array(5).fill({ jsonrpc: '2.0', id: 1, method: 'ping' }) })).status, 400);
});

test('what is no call: stream, session, broken, too big, a wrong origin, a browser', async () => {
  const env = await fakeEnv();
  assert.equal((await call(env, '/mcp', { headers: { accept: 'text/event-stream' } })).status, 405);
  assert.equal((await call(env, '/mcp', { method: 'DELETE' })).status, 405);
  assert.match((await call(env, '/mcp')).text, /mcpServers/);
  const raw = (body, headers = {}) => call(env, '/mcp', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });
  assert.equal((await raw('{"jsonrpc')).json.error.code, -32700);
  assert.equal((await raw('null')).status, 400);
  assert.equal((await raw('7')).json.error.code, -32600);
  assert.equal((await raw('{"jsonrpc":"2.0","id":null,"method":"ping"}')).json.error.code, -32600);
  assert.equal((await raw(`{"x":"${'a'.repeat(60000)}"}`)).status, 413);
  assert.equal((await raw('{"jsonrpc":"2.0","id":1,"method":"ping"}', { origin: 'nonsense' })).status, 403);
  assert.equal((await raw('{"jsonrpc":"2.0","id":1,"method":"ping"}', { origin: 'https://example.org' })).status, 200);
});
