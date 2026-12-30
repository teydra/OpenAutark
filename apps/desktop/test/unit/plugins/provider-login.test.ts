// A plugin's provider as a connection (runtime/plugins/provider-login.ts): the set-up is provider-world.ts, and for the calls the
// real chat-completions engine against a server on 127.0.0.1 that takes one key at a time.
// Owns: these assertions only. Never: a real key, provider, account or plugin process.

import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import { test } from 'node:test';
import { keyReader } from '../../../src/runtime/accounts/new-key.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import type { ProviderOffer } from '../../../src/runtime/plugins/host/protocol.ts';
import { entryIdOf } from '../../../src/runtime/plugins/provider-login.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { enteredKey } from '../../../src/shared/model/charge.ts';
import { turnInput } from '../engines/fakes.ts';
import { sendJson, sendSse, serve, type Recorded } from '../engines/http-fixture.ts';
import { plugin as realPlugin } from './host-helpers.ts';
import { FIRST, HOUR, ID, MINUTE, SECOND, URL, offer, plugin, world } from './provider-world.ts';

/** A provider that takes only `state.key`, and lets `state.then` happen after its first answer. */
async function provider(t: { after(fn: () => unknown): void }, first = FIRST) {
  const state: { key: string; during?: () => Promise<void> } = { key: first };
  const chunk = (delta: object, finish: string | null = null) => ({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });
  const server = await serve((async (req: Recorded, res: ServerResponse) => {
    if (req.headers.authorization !== `Bearer ${state.key}`) { sendJson(res, 401, { error: { message: 'token expired' } }); return; }
    if (req.path.endsWith('/models')) { sendJson(res, 200, { data: [{ id: 'm' }] }); return; }
    if (state.during) { // the first step of a turn: a tool call, and the key changes before the next
      const during = state.during;
      state.during = undefined;
      await during();
      sendSse(res, [chunk({ tool_calls: [{ index: 0, id: 'a', type: 'function', function: { name: 'tasks__create', arguments: '{"title":"X"}' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
      return;
    }
    sendSse(res, [chunk({ content: 'hello' }, 'stop'), '[DONE]']);
  }) as never);
  t.after(() => server.close());
  return { server, state, url: `${server.url}/v1` };
}

const turn = (w: ReturnType<typeof world>) => new CompatibleEngine({ apiKey: keyReader(w.service) }).run(turnInput({ account: w.account(), model: 'm' }).input);

// ------------------------------------------------------------------ it appears

test('a plugin\'s provider becomes a connection: the entry, the key in the catalog, the plugin\'s title, no yes', async () => {
  const w = world({ offers: [plugin([offer({ models: ['corp-large'] })])], answer: { value: FIRST, expiresAt: Date.UTC(2026, 9, 17, 10) } });
  await w.settle();
  assert.deepEqual(w.entry(), { name: 'Corp AI (plugin Corp login)', protocol: 'openai-chat', url: URL, key: `secret://${ID}-key`, models: ['corp-large'] });
  assert.equal(await w.key(), FIRST);
  const account = w.account()!;
  assert.deepEqual([account.label, account.auth, account.state, account.enabled, account.provider], ['Corp AI (plugin Corp login)', 'api_key', 'ok', true, 'compatible']);
  assert.equal(enteredKey(account), false, 'while paid use is off the person decides about it like about any new key');
  assert.deepEqual(w.plug.asks, ['corp/key/main']);
  assert.equal(w.vault.list()[0].createdBy, SYSTEM_ID, 'Settings › Secrets leaves out what the app keeps for itself');
  w.secretFree(FIRST);
});

test('a plain text answer is a key without an end: asked once per start, not again', async () => {
  const w = world();
  await w.settle();
  await w.pass(24 * HOUR);
  assert.equal(w.plug.asks.length, 1);
  assert.equal(await w.key(), FIRST);
});

test('a provider without a key becomes a connection without one', async () => {
  const w = world({ answer: () => null });
  await w.settle();
  assert.deepEqual([w.entry()?.key, w.account()?.auth, w.secrets()], [undefined, 'none', []]);
});

test('from a real plugin process: the key arrives, a renewal too, no key means none, and a failed sign-in tells nobody its text', { timeout: 120_000 }, async (t) => {
  const { plugin: own, printed } = realPlugin(t, { 'plugin.js': `let n = 0;
export default (autark) => {
  autark.provider({ id: 'main', name: 'Corp AI', protocol: 'openai-chat', url: '${URL}', key: async () => {
    n += 1;
    if (n === 2) throw new Error('refused ${SECOND}');
    return { value: '${FIRST}-' + n, expiresAt: Date.UTC(2026, 9, 17, 10) + n * ${HOUR} };
  } });
  autark.provider({ id: 'open', name: 'Open', protocol: 'openai-chat', url: 'http://127.0.0.1:41001/v1' });
};
` }, {}, 'corp');
  const { providers } = await own.start();
  const w = world({ offers: [plugin(providers as ProviderOffer[])], ask: (name) => own.ask('key', name, null) });
  const until = async (what: string, so: () => boolean) => { for (let i = 0; i < 600 && !so(); i++) { await new Promise((done) => setTimeout(done, 20)); await w.settle(); } assert.ok(so(), what); };
  await until('both connections', () => w.account() !== undefined && w.account('plugin-corp--open') !== undefined);
  assert.equal(await w.key(), `${FIRST}-1`);
  assert.deepEqual([w.entry('plugin-corp--open')?.key, w.account('plugin-corp--open')?.auth], [undefined, 'none']);
  await w.pass(115 * MINUTE); // to the renewal and no further: the retry is due 30 s later, however fast the process refuses
  await until('the failure is noted', () => w.heard.some((text) => text.includes('a plugin gave no key')));
  assert.equal(await w.key(), `${FIRST}-1`);
  await w.pass(MINUTE);
  await until('the third ask', () => w.secrets().length === 1 && w.plug.asks.filter((ask) => ask.endsWith('/main')).length === 3);
  for (let i = 0; i < 100 && await w.key() !== `${FIRST}-3`; i++) { await new Promise((done) => setTimeout(done, 20)); await w.settle(); }
  assert.equal(await w.key(), `${FIRST}-3`);
  w.secretFree(FIRST, SECOND);
  assert.equal((await printed()).includes(FIRST), false, 'the plugin\'s own log');
  assert.equal(JSON.stringify(own.state).includes(FIRST), false);
});

test('ids: any folder name gives a valid id, and no two providers share one', () => {
  const ids = [['corp', 'main'], ['corp-a', 'b'], ['corp', 'a-b'], ['Corp', 'main'], ['Größe & Co', 'main'], ['日本', 'main'], ['corp_a', 'b'], ['x'.repeat(80), 'main'], ['x'.repeat(81), 'y'.repeat(40)]].map(([a, b]) => entryIdOf(a, b));
  for (const id of ids) assert.match(id, /^plugin-[a-z0-9-]{1,33}$/);
  assert.equal(new Set(ids).size, ids.length);
});

// ------------------------------------------------------------------ renewal

test('a new key comes five minutes before the old one ends, and the next request uses it', async (t) => {
  const { server, state, url } = await provider(t);
  const w = world({ real: true, offers: [plugin([offer({ url })])] });
  const start = w.clock.now();
  w.plug.answer = () => ({ value: w.plug.asks.length === 1 ? FIRST : SECOND, expiresAt: w.clock.now() + HOUR });
  await w.offers(w.plug.offers);
  for (let i = 0; i < 50 && w.account()?.state !== 'ok'; i++) { await new Promise((done) => setTimeout(done, 10)); await w.settle(); }
  assert.equal(w.account()?.state, 'ok', 'http on 127.0.0.1 passes, and the real check took the key');
  assert.equal((await turn(w)).text, 'hello');

  await w.pass(54 * MINUTE);
  assert.equal(w.plug.asks.length, 1);
  await w.pass(MINUTE);
  assert.equal(w.plug.asks.length, 2);
  assert.ok(w.clock.now() <= start + 55 * MINUTE);
  assert.equal(await w.key(), SECOND);
  state.key = SECOND;
  assert.equal((await turn(w)).text, 'hello');
  assert.equal(server.requests.at(-1)?.headers.authorization, `Bearer ${SECOND}`);
  assert.equal(w.entry()?.key, `secret://${ID}-key`, 'the same handle');
  w.secretFree(FIRST, SECOND);
});

test('expiresAt may be seconds or a date; a short life is renewed at its half; an ended key is not stored', async () => {
  const now = Date.UTC(2026, 9, 17, 9);
  for (const expiresAt of [now + HOUR, (now + HOUR) / 1000, new Date(now + HOUR).toISOString()]) {
    const w = world({ answer: { value: FIRST, expiresAt } });
    await w.settle();
    await w.pass(54 * MINUTE);
    assert.equal(w.plug.asks.length, 1);
    await w.pass(MINUTE);
    assert.equal(w.plug.asks.length, 2);
  }
  const short = world();
  short.plug.answer = () => ({ value: FIRST, expiresAt: short.clock.now() + 4 * MINUTE });
  await short.settle();
  await short.pass(20 * MINUTE);
  assert.ok(short.plug.asks.length >= 10 && short.plug.asks.length <= 12, `${short.plug.asks.length} asks in 20 minutes`);
  const ended = world({ answer: { value: FIRST, expiresAt: now - 1 } });
  await ended.settle();
  assert.deepEqual([ended.entry(), ended.secrets()], [undefined, []]);
});

test('a failure waits longer each time, keeps the connection, and never tells what the plugin wrote', async () => {
  const w = world();
  w.plug.answer = () => { throw new WorkforceError('internal', `sign-in failed with ${SECOND}`); };
  await w.settle();
  assert.equal(w.entry(), undefined);
  await w.pass(HOUR);
  const asks = w.plug.asks.length;
  assert.ok(asks >= 8 && asks <= 11, `${asks} asks in an hour`); // after 0, 0.5, 1.5, 3.5, 7.5, 15.5, 25.5 … minutes
  w.plug.answer = () => ({ value: FIRST, expiresAt: w.clock.now() + HOUR });
  await w.pass(10 * MINUTE);
  assert.equal(await w.key(), FIRST);
  // and at a renewal
  w.plug.answer = () => { throw new Error(`no ${SECOND}`); };
  await w.pass(56 * MINUTE);
  assert.equal(await w.key(), FIRST, 'the old key stays while the new one does not come');
  w.plug.answer = SECOND;
  await w.pass(10 * MINUTE);
  assert.equal(await w.key(), SECOND);
  w.secretFree(FIRST, SECOND);
});

test('after a renewal a connection whose key was refused is checked again', async () => {
  const w = world();
  w.plug.answer = () => ({ value: FIRST, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  w.service.markUnavailable(ID, 'key_refused');
  assert.equal(w.account()?.state, 'key_refused');
  w.plug.answer = SECOND;
  await w.pass(56 * MINUTE);
  assert.equal(w.account()?.state, 'ok');
});

// ------------------------------------------------------------------ the person's yes

test('the yes to a key goes on over its renewals, the credits mark ends with each', async () => {
  const w = world();
  w.plug.answer = () => ({ value: `${FIRST}-${w.plug.asks.length}`, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  w.service.keyByPerson(ID, true);
  w.service.update(ID, { credits: true });
  await w.pass(56 * MINUTE);
  assert.equal(await w.key(), `${FIRST}-2`);
  assert.equal(enteredKey(w.account()!), true);
  assert.ok(!w.account()!.credits);
  await w.pass(56 * MINUTE);
  assert.deepEqual([await w.key(), enteredKey(w.account()!)], [`${FIRST}-3`, true]);
});

test('a renewal gives no yes: not where there was none, and not to a connection switched off', async () => {
  const w = world();
  w.plug.answer = () => ({ value: `${FIRST}-${w.plug.asks.length}`, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  await w.pass(56 * MINUTE);
  assert.equal(enteredKey(w.account()!), false);
  w.service.keyByPerson(ID, true);
  w.service.update(ID, { enabled: false });
  await w.pass(56 * MINUTE);
  assert.deepEqual([await w.key(), enteredKey(w.account()!), w.account()!.enabled], [`${FIRST}-3`, false, false]);
});

test('the yes is for one plugin, one provider, one address', async () => {
  const w = world({ folders: ['corp', 'other'] });
  await w.settle();
  w.service.keyByPerson(ID, true);
  // another provider of the same plugin, and another plugin with the same provider id
  await w.offers([plugin([offer(), offer({ id: 'second' })]), plugin([offer()], 'other')]);
  assert.equal(enteredKey(w.account()!), true);
  assert.equal(enteredKey(w.account('plugin-corp--second')!), false);
  assert.equal(enteredKey(w.account('plugin-other--main')!), false);
  // the same provider at another address, though its key is the same
  await w.offers([plugin([offer({ url: 'https://elsewhere.example.com/v1' })])]);
  assert.equal(w.account()?.baseUrl, 'https://elsewhere.example.com/v1');
  assert.equal(enteredKey(w.account()!), false);
  // and speaking another protocol
  w.service.keyByPerson(ID, true);
  await w.offers([plugin([offer({ url: 'https://elsewhere.example.com/v1', protocol: 'anthropic' })])]);
  assert.deepEqual([w.account()?.provider, enteredKey(w.account()!)], ['anthropic', false]);
});

test('an address the person wrote into the entry stays, and a renewal takes no yes there', async () => {
  const w = world();
  w.plug.answer = () => ({ value: `${FIRST}-${w.plug.asks.length}`, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  w.service.keyByPerson(ID, true);
  w.settings.update({ providers: { [ID]: { url: 'https://proxy.example.com/v1' } } } as never);
  await w.pass(56 * MINUTE);
  assert.deepEqual([w.entry()?.url, enteredKey(w.account()!)], ['https://proxy.example.com/v1', false]);
});

// ------------------------------------------------------------------ the address

test('a server of the plugin on 127.0.0.1 may come back on another port: the same connection, a fresh key', async () => {
  const w = world({ offers: [plugin([offer({ url: 'http://127.0.0.1:41001/v1' })])] });
  await w.settle();
  assert.equal(w.account()?.auth, 'api_key');
  w.plug.answer = SECOND;
  await w.offers([plugin([offer({ url: 'http://127.0.0.1:41002/v1' })])]);
  assert.deepEqual([w.entry()?.url, w.account()?.baseUrl, await w.key()], ['http://127.0.0.1:41002/v1', 'http://127.0.0.1:41002/v1', SECOND]);
  assert.deepEqual(Object.keys(w.settings.get().providers ?? {}), [ID]);
});

test('no connection: http to another machine, a local model server\'s own address, a model name with spaces', async () => {
  for (const patch of [{ url: 'http://ai.example.com/v1' }, { url: 'http://127.0.0.1:11434/v1' }, { models: ['two words'] }]) {
    const w = world({ offers: [plugin([offer(patch)])] });
    await w.settle();
    assert.deepEqual([w.entry(), w.secrets()], [undefined, []], JSON.stringify(patch));
    assert.ok(w.heard.some((text) => text.includes('a plugin gave no key')));
    w.secretFree(FIRST);
  }
});

// ------------------------------------------------------------------ it goes, and what stays

test('paused: entry and key go at once; resumed: they return with the person\'s name and switch', async () => {
  const w = world();
  await w.settle();
  w.service.update(ID, { label: 'My corp', enabled: false });
  await w.pause(['corp']);
  assert.deepEqual([w.entry(), w.account(), w.secrets()], [undefined, undefined, []]);
  await w.pass(HOUR);
  assert.equal(w.plug.asks.length, 1, 'a paused plugin is not asked');
  await w.pause([]);
  assert.deepEqual([w.entry()?.name, w.account()?.label, w.account()?.enabled, await w.key()], ['My corp', 'My corp', false, FIRST]);
});

test('paused while its key is on the way: nothing appears', async () => {
  let give!: (key: string) => void;
  const w = world({ answer: () => new Promise<string>((done) => { give = done; }) });
  await w.settle();
  await w.pause(['corp']);
  give(FIRST);
  await w.settle();
  assert.deepEqual([w.entry(), w.secrets()], [undefined, []]);
});

test('removed: entry, key and record go after a minute; a folder that was only replaced keeps them', async () => {
  const w = world();
  await w.settle();
  await w.remove();
  await w.pass(30_000);
  assert.ok(w.entry(), 'a folder being replaced is gone for a moment');
  w.plug.folders = ['corp'];
  w.bus.emit('plugins.updated', { plugins: [{ id: 'corp' }] } as never);
  await w.offers([plugin()]);
  await w.pass(5 * MINUTE);
  assert.ok(w.entry());
  await w.remove();
  await w.pass(2 * MINUTE);
  assert.deepEqual([w.entry(), w.account(), w.secrets()], [undefined, undefined, []]);
  assert.equal((w.db.get('SELECT count(*) AS n FROM kv WHERE ns = ?', ['plugin-providers']) as { n: number }).n, 0);
});

test('a plugin that offers nothing for another reason keeps its connection for an hour', async () => {
  const w = world();
  await w.settle();
  await w.offers([]);
  await w.pass(50 * MINUTE);
  assert.equal(await w.key(), FIRST);
  await w.offers([plugin()]);
  await w.offers([]);
  await w.pass(50 * MINUTE);
  assert.ok(w.entry(), 'it was back in between');
  await w.pass(20 * MINUTE);
  assert.deepEqual([w.entry(), w.secrets()], [undefined, []]);
  await w.offers([plugin()]);
  assert.equal(await w.key(), FIRST);
});

test('a plugin whose folder the store could not put back yet keeps its connection for an hour, and has it again once it is back', async () => {
  const w = world();
  await w.settle();
  w.plug.waiting = ['corp'];
  await w.remove();
  await w.pass(50 * MINUTE);
  assert.equal(await w.key(), FIRST);
  await w.pass(20 * MINUTE);
  assert.deepEqual([w.entry(), w.secrets()], [undefined, []]);
  Object.assign(w.plug, { waiting: [], folders: ['corp'] });
  await w.offers([plugin()]);
  assert.equal(await w.key(), FIRST);
});

test('a restart keeps entry, key, account and yes, also before the plugin has said anything', async () => {
  const before = world();
  before.plug.answer = () => ({ value: FIRST, expiresAt: before.clock.now() + HOUR });
  await before.settle();
  before.service.keyByPerson(ID, true);
  const providers = before.settings.get().providers;
  before.stop();
  const w = world({ db: before.db, offers: [], providers });
  await w.settle();
  await w.pass(5 * MINUTE);
  assert.deepEqual([await w.key(), enteredKey(w.account()!)], [FIRST, true]);
  await w.offers([plugin()]);
  assert.equal(w.plug.asks.length, 0, 'its key still holds');
  w.plug.answer = SECOND;
  await w.pass(51 * MINUTE);
  assert.deepEqual([await w.key(), w.plug.asks.length, enteredKey(w.account()!)], [SECOND, 1, true]);
});

test('ended: nothing is asked or written any more', async () => {
  const w = world({ answer: { value: FIRST, expiresAt: Date.UTC(2026, 9, 17, 10) } });
  await w.settle();
  w.stop();
  await w.offers([]);
  await w.pass(3 * HOUR);
  assert.equal(w.plug.asks.length, 1);
  assert.ok(w.entry());
});

// ------------------------------------------------------------------ the person's own

test('an entry the person made under the same id stays untouched, also when the plugin goes', async () => {
  const w = world({ offers: [] });
  await w.vault.save({ id: 'mine', label: 'Mine', kind: 'api_key', value: 'sk-mine-0123456789abcdef' });
  const mine = { name: 'Mine', protocol: 'openai-chat', url: 'https://mine.example.com/v1', key: 'secret://mine' };
  w.settings.update({ providers: { [ID]: mine } } as never);
  await w.offers([plugin()]);
  assert.deepEqual(w.entry(), mine);
  assert.equal(w.entry(`${ID}-2`)?.url, URL);
  await w.remove();
  await w.pass(2 * MINUTE);
  assert.deepEqual([w.entry(), w.entry(`${ID}-2`), w.secrets()], [mine, undefined, ['mine']]);
});

test('removed in Settings while the plugin runs: it stays away, also after a restart, until the plugin was paused and resumed', async () => {
  const w = world();
  w.plug.answer = () => ({ value: FIRST, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  await w.service.remove(ID);
  await w.settle();
  await w.pass(3 * HOUR);
  await w.offers([plugin([offer({ models: ['new'] })])]);
  assert.deepEqual([w.entry(), w.account(), w.secrets(), w.plug.asks.length], [undefined, undefined, [], 1]);
  w.stop();
  const next = world({ db: w.db });
  await next.settle();
  assert.deepEqual([next.entry(), next.plug.asks.length], [undefined, 0]);
  await next.pause(['corp']);
  await next.pause([]);
  assert.equal(await next.key(), FIRST);
});

test('a key the person puts in makes the connection theirs: no renewal, and it outlives the plugin', async () => {
  const w = world();
  w.plug.answer = () => ({ value: FIRST, expiresAt: w.clock.now() + HOUR });
  await w.settle();
  await w.service.replaceKey(ID, 'sk-mine-0123456789abcdef');
  await w.pass(3 * HOUR);
  assert.deepEqual([await w.key(), w.plug.asks.length], ['sk-mine-0123456789abcdef', 1]);
  assert.equal(w.secrets().includes(`${ID}-key`), false);
  await w.pause(['corp']);
  assert.equal(await w.key(), 'sk-mine-0123456789abcdef');
  await w.pause([]);
  assert.deepEqual([await w.key(), await w.key(`${ID}-2`)], ['sk-mine-0123456789abcdef', FIRST]);
});

test('the plugin\'s new name and models are followed, the person\'s own name is kept', async () => {
  const w = world();
  await w.settle();
  await w.offers([plugin([offer({ name: 'Corp 2', models: ['a', { id: 'b', name: 'B' }] })])]);
  assert.deepEqual([w.entry()?.name, w.entry()?.models, w.plug.asks.length], ['Corp 2 (plugin Corp login)', ['a', { id: 'b', name: 'B' }], 1]);
  w.service.update(ID, { label: 'My corp' });
  await w.offers([plugin([offer({ name: 'Corp 3' })])]);
  assert.deepEqual([w.entry()?.name, w.entry()?.models], ['My corp', undefined]);
});

// ------------------------------------------------------------------ a turn that runs meanwhile

test('a turn that runs while its key is renewed goes on with the new one, on the yes it began with', async (t) => {
  const { server, state, url } = await provider(t);
  const w = world({ real: true, offers: [plugin([offer({ url })])] });
  w.plug.answer = () => ({ value: w.plug.asks.length === 1 ? FIRST : SECOND, expiresAt: w.clock.now() + HOUR });
  await w.offers(w.plug.offers);
  for (let i = 0; i < 50 && w.account()?.state !== 'ok'; i++) { await new Promise((done) => setTimeout(done, 10)); await w.settle(); }
  w.service.keyByPerson(ID, true);
  const before = server.requests.length;
  state.during = async () => { await w.pass(56 * MINUTE); state.key = SECOND; }; // the plugin renews, and the old key ends
  const result = await turn(w);
  assert.equal(result.text, 'hello', JSON.stringify(result.error));
  assert.deepEqual(server.requests.slice(before).map((request) => request.headers.authorization), [`Bearer ${FIRST}`, `Bearer ${SECOND}`]);
  assert.deepEqual([w.account()?.state, enteredKey(w.account()!)], ['ok', true]);
  w.secretFree(FIRST, SECOND);
});
