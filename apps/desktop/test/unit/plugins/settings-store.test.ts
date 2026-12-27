// What the person gave a plugin, over the real vault and kv: what each side gets, what is refused, and what stays when the
// plugin goes. After each case the values are looked for in everything that is said, logged or kept.
// Owns: PluginSettingsStore. Never: who may call it (settings-calls.test.ts), or when code starts.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../accounts/harness.ts';
import { KEY, KEY2, NS, settled, WEATHER, world } from './settings-world.ts';

type World = ReturnType<typeof world>;

function start(t: TestContext, folders?: Record<string, unknown>) {
  const h = harness();
  const w = world(h as never, folders);
  t.after(w.store.follow());
  return { ...w, clock: h.clock };
}
const thrown = async (run: () => unknown): Promise<{ code: string; message: string }> => {
  try { await run(); } catch (error) { return error as { code: string; message: string }; }
  assert.fail('nothing was refused');
};
const tell = (w: World): string => JSON.stringify([w.store.view('weather'), w.store.needs('weather'), w.kv.list(NS), w.state.heard, w.vault.list()]);
const clean = (w: World, ...more: string[]) => { for (const text of [tell(w), ...more]) for (const key of [KEY, KEY2]) assert.ok(!text.includes(key), 'a key stands in the open'); };
/** A new entry of the person's own. */
const entry = async (w: World, kind = 'api_key', value = KEY, label = 'Mine') => (await w.vault.save({ label, kind: kind as never, value })).id;

test('nothing given: what is missing is named; given: the window sees plain values and only that a key is set', async (t) => {
  const w = start(t);
  assert.deepEqual(w.store.view('weather'), { needs: ['your town', 'unit'], fields: [
    { name: 'town', type: 'string', label: 'your town', optional: false, set: false },
    { name: 'unit', type: 'choice', label: 'unit', optional: false, choices: ['C', 'F'], set: false },
    { name: 'token', type: 'key', label: 'from your account at example.com', optional: true, set: false },
  ] });
  assert.deepEqual(await w.store.code('weather'), { values: {}, needs: ['your town', 'unit'] });

  const after = await w.store.set('weather', { town: ' Vienna ', unit: 'F', token: `${KEY}\n` });
  assert.deepEqual(after.needs, []);
  assert.deepEqual(after.fields.map(({ name, set, value }) => [name, set, value]), [['town', true, 'Vienna'], ['unit', true, 'F'], ['token', true, undefined]]);
  assert.deepEqual(await w.store.code('weather'), { values: { town: 'Vienna', unit: 'F', token: KEY }, needs: [] });
  const id = w.row()!.fields.token.secret!;
  assert.ok(!JSON.stringify(after).includes(id) && !JSON.stringify(after).includes('secret://'));
  const saved = w.vault.list().find((one) => one.id === id)!;
  assert.equal(saved.label, 'Weather: a key from your account at example.com');
  assert.equal(saved.createdBy, undefined, 'the person finds it in Settings › Secrets');
  clean(w);
});

test('an error names the field and what it takes, never the value or a handle, and nothing is written', async (t) => {
  const w = start(t, { weather: { ...WEATHER, days: 'integer', on: 'boolean' } });
  const card = (await w.vault.saveGroup({ label: 'Visa', kind: 'card', fields: [{ field: 'number', kind: 'card', value: '4111111111111111' }, { field: 'cvc', kind: 'password', value: '123' }] })).fields;
  const login = await w.vault.saveGroup({ label: 'Shop', kind: 'login', fields: [{ field: 'password', kind: 'password', value: KEY2 }] });
  const refused: Array<[string, unknown]> = [
    ['town', 5], ['town', 'x'.repeat(5000)], ['town', `secret://${login.fields[0].id}`], ['unit', 'K'], ['days', '3'], ['on', 'yes'], ['token', 7], ['token', { value: KEY }],
    ['token', 'k'.repeat(17_000)], ['token', `Bearer secret://${login.fields[0].id}`], ['token', 'secret://no_such_entry'], ['token', `secret://${login.group.id}`],
    ...card.map((field): [string, unknown] => ['token', `secret://${field.id}`]),
    ['token', `secret://${await entry(w, 'totp', 'JBSWY3DPEHPK3PXP')}`], ['token', `secret://${await entry(w, 'note', KEY)}`], ['token', `secret://${await entry(w, 'text', KEY)}`],
  ];
  for (const [name, value] of refused) {
    const error = await thrown(() => w.store.set('weather', { town: 'Graz', [name]: value }));
    assert.equal(error.code, 'bad_request');
    assert.match(error.message, new RegExp(`^The setting "${name}" takes `));
    assert.ok(typeof value !== 'string' || !error.message.includes(value));
    assert.doesNotMatch(error.message, /sec_|grp_/);
  }
  const unknown = await thrown(() => w.store.set('weather', { town: 'Graz', [KEY]: 'x' }));
  assert.equal(unknown.message, 'This plugin has no setting of that name. It has "town", "unit", "token", "days", "on".');
  assert.equal(w.row(), undefined);
  assert.deepEqual(w.state.restarts, []);
});

test('an input recording is refused too', async (t) => {
  const w = start(t);
  w.db.run("INSERT INTO secrets (id, label, kind, cipher, agents, domains, created_at) VALUES ('sec_rec', 'Pattern', 'input-sequence', x'01', '[\"*\"]', '[]', 0)");
  assert.equal((await thrown(() => w.store.set('weather', { token: 'secret://sec_rec' }))).code, 'bad_request');
});

test('a picked entry gives its value and stays when the plugin goes; a password of a login can be picked', async (t) => {
  const w = start(t);
  const login = await w.vault.saveGroup({ label: 'Shop', kind: 'login', fields: [{ field: 'password', kind: 'password', value: KEY2 }] });
  await w.store.set('weather', { token: `secret://${login.fields[0].id}` });
  assert.equal((await w.store.code('weather')).values.token, KEY2);
  const mine = await entry(w);
  assert.equal((await w.store.set('weather', { token: `secret://${mine}` })).fields[2].set, true);
  assert.equal((await w.store.code('weather')).values.token, KEY);
  delete w.state.folders.weather;
  assert.deepEqual(await w.store.remove('weather'), { kept: [] });
  assert.deepEqual(w.vault.list().map((one) => one.id).sort(), [login.fields[0].id, mine].sort());
  assert.equal(w.row(), undefined);
});

test('a handle works only in a field that is a key now, and a value that no longer fits is not given', async (t) => {
  const w = start(t);
  await w.store.set('weather', { town: 'Vienna', unit: 'F', token: KEY });
  const id = w.row()!.fields.token.secret!;
  w.state.folders.weather = { town: 'key: x', unit: ['C', 'K'], token: 'string: your token' };
  const view = w.store.view('weather');
  assert.deepEqual(view.fields.map(({ set, value }) => [set, value]), [[false, undefined], [false, undefined], [false, undefined]]);
  assert.deepEqual(await w.store.code('weather'), { values: {}, needs: ['x (a key)', 'unit', 'your token'] });
  assert.ok(!JSON.stringify(view).includes(id));
  clean(w);
  w.state.folders.weather = WEATHER;
  assert.equal((await w.store.code('weather')).values.token, KEY, 'the update is taken back');
});

test('a default counts until the person gives a value, and again when they clear it', async (t) => {
  const w = start(t, { weather: { town: { type: 'string', default: 'Vienna' } } });
  assert.deepEqual(w.store.view('weather').fields[0], { name: 'town', type: 'string', label: 'town', optional: false, set: true, value: 'Vienna' });
  assert.deepEqual(w.store.needs('weather'), []);
  await w.store.set('weather', { town: 'Graz' });
  assert.equal((await w.store.code('weather')).values.town, 'Graz');
  assert.equal((await w.store.set('weather', { town: null })).fields[0].value, 'Vienna');
  assert.equal(w.row(), undefined, 'an empty row goes');
});

test('names like constructor and __proto__ do no harm', async (t) => {
  const w = start(t, { weather: JSON.parse('{"constructor": "string?", "toString": "key?", "town": "string?"}') });
  assert.deepEqual(w.store.view('weather').fields.map((field) => field.set), [false, false, false]);
  await w.store.set('weather', JSON.parse(`{"constructor": "Ada", "toString": "${KEY}"}`));
  const { values } = await w.store.code('weather');
  assert.deepEqual(Object.entries(values), [['constructor', 'Ada'], ['toString', KEY]]);
  assert.equal((await thrown(() => w.store.set('weather', JSON.parse('{"__proto__": "x"}')))).code, 'bad_request');
  assert.deepEqual(await w.store.own('weather', '__proto__'), {});
  await w.store.own('weather', '__proto__', KEY2);
  await w.store.own('weather', 'constructor', KEY);
  assert.deepEqual(await w.store.own('weather', '__proto__'), { value: KEY2 });
  assert.equal(({} as { value?: unknown }).value, undefined);
});

test('one change starts the program again once, the same value not at all', async (t) => {
  const w = start(t);
  await w.store.set('weather', { town: 'Vienna', unit: 'C', token: KEY });
  await w.store.code('weather');
  w.state.restarts.length = 0;
  await w.store.set('weather', { town: 'Vienna', token: KEY });
  await settled();
  assert.deepEqual(w.state.restarts, []);
  await w.store.set('weather', { town: 'Graz', token: KEY2 });
  await settled();
  assert.deepEqual(w.state.restarts, ['weather']);
  assert.ok(w.state.updates >= 3, 'the windows read again after each save');
});

test('a changed plugin.json: a program that would get something else starts again once', async (t) => {
  const w = start(t, { weather: { town: { type: 'string', default: 'Vienna' }, note: 'string?' } });
  const change = (settings: unknown) => { w.state.folders.weather = settings; return w.store.check('weather'); };
  await change({ town: { type: 'string', default: 'Linz' }, note: 'string?' });
  assert.deepEqual(w.state.restarts, [], 'it never started');
  await w.store.set('weather', { note: 'hello' });
  await w.store.code('weather');
  w.state.restarts.length = 0;
  w.state.title = 'Weather 2';
  await w.store.check('weather');
  await change({ town: { type: 'string', default: 'Linz', description: 'other words' }, note: 'string?' });
  assert.deepEqual(w.state.restarts, [], 'a title or a label is no value');
  await change({ town: { type: 'string', default: 'Graz' }, note: 'string?' });
  await w.store.check('weather');
  assert.deepEqual(w.state.restarts, ['weather'], 'a new default');
  await change({ town: { type: 'string', default: 'Graz' } });
  assert.deepEqual(w.state.restarts, ['weather', 'weather'], 'a field less');
  assert.deepEqual((await w.store.code('weather')).values, { town: 'Graz' });
  delete w.state.folders.weather;
  await w.store.check('weather');
  assert.equal(w.state.restarts.length, 2, 'a plugin that is gone');
});

test('a new key replaces the one made here in the same entry, and never changes an entry the person picked', async (t) => {
  const w = start(t);
  await w.store.set('weather', { token: KEY });
  const made = w.row()!.fields.token.secret!;
  await w.store.set('weather', { token: KEY2 });
  assert.equal(w.row()!.fields.token.secret, made);
  const mine = await entry(w);
  await w.store.set('weather', { token: `secret://${mine}` });
  assert.deepEqual(w.vault.list().map((one) => one.id), [mine], 'the entry made here has no use any more');
  await w.store.set('weather', { token: KEY2 });
  assert.equal(await w.vault.use(mine, 'ag'), KEY);
  assert.notEqual(w.row()!.fields.token.secret, mine);
});

test('changing a form key here leaves the one a linked PC may be using intact', async (t) => {
  const w = start(t);
  await w.store.set('weather', { town: 'Vienna', token: KEY });
  const first = w.vault.list()[0]!;
  w.state.elsewhere = true;
  const after = await w.store.set('weather', { token: KEY2 });
  const next = w.row()!.fields.token.secret!;
  assert.notEqual(next, first.id);
  assert.deepEqual(after.kept, [first.label]);
  assert.equal(await w.vault.use(first.id, 'ag'), KEY);
  assert.equal((await w.store.code('weather')).values.token, KEY2);
  assert.deepEqual(new Set(w.vault.list().map((one) => one.label)), new Set([first.label, first.label + ' (2)']));
  clean(w, JSON.stringify(after));
});

test('the key changes, goes or cannot be read in the catalog: the program follows, a required field is missing', async (t) => {
  const w = start(t, { weather: { token: 'key: your token' } });
  const mine = await entry(w);
  await w.store.set('weather', { token: `secret://${mine}` });
  await w.store.code('weather');
  w.state.restarts.length = 0;
  await w.vault.save({ id: mine, label: 'Another name', kind: 'api_key' });
  await settled();
  assert.deepEqual(w.state.restarts, [], 'a new name is no new key');
  await w.vault.save({ id: mine, label: 'Mine', kind: 'api_key', value: KEY2 });
  await settled();
  assert.deepEqual(w.state.restarts, ['weather']);
  w.state.keychain = false;
  assert.deepEqual(await w.store.code('weather'), { values: {}, needs: ['your token'] });
  assert.deepEqual(w.store.needs('weather'), ['your token']);
  w.state.keychain = true;
  w.vault.remove(mine);
  await settled();
  assert.deepEqual(w.store.view('weather').needs, ['your token']);
  clean(w);
});

test('an entry the form made on another PC is offered to the same plugin and field only, and picking it leaves it alone', async (t) => {
  const w = start(t, { weather: WEATHER, other: WEATHER });
  await w.store.set('weather', { token: KEY });
  const { secret } = w.row()!.fields.token;
  w.kv.delete(NS, 'weather'); // as on the second PC: the entry came with the sync, the row did not
  const field = w.store.view('weather').fields[2];
  assert.deepEqual([field.set, field.from], [false, [{ id: secret, label: 'Weather: a key from your account at example.com' }]]);
  assert.equal(w.store.view('other').fields[2].from, undefined);
  assert.deepEqual(await w.store.code('weather'), { values: {}, needs: ['your town', 'unit'] }, 'an offer gives nothing by itself');
  const after = await w.store.set('weather', { token: `secret://${secret}` });
  assert.deepEqual([after.fields[2].set, after.fields[2].from], [true, undefined]);
  await w.store.remove('weather');
  assert.equal(w.vault.list().length, 1);
});

test('Remove takes what was made here, unless another PC may have the plugin or another plugin uses it: then it says so', async (t) => {
  const w = start(t, { weather: WEATHER, other: WEATHER });
  await w.store.set('weather', { token: KEY });
  await w.store.own('weather', 'refresh', KEY2);
  assert.deepEqual(await w.store.remove('weather'), { kept: [] });
  assert.deepEqual(w.vault.list(), []);

  w.state.elsewhere = true;
  await w.store.set('weather', { token: KEY });
  await w.store.own('weather', 'refresh', KEY2);
  const { kept } = await w.store.remove('weather');
  assert.deepEqual(kept, ['Weather: a key from your account at example.com'], 'what the program got by itself is known to this PC alone, so it goes');
  assert.deepEqual(w.vault.list().map((one) => one.label), kept);
  assert.equal(w.row(), undefined);

  w.state.elsewhere = false;
  await w.store.set('weather', { token: 'tok-third-0123456789abcdef' });
  const shared = w.row()!.fields.token.secret!;
  await w.store.set('other', { token: `secret://${shared}` });
  assert.equal((await w.store.remove('weather')).kept.length, 1);
  assert.equal((await w.store.code('other')).values.token, 'tok-third-0123456789abcdef');
  clean(w, kept.join());
});

test('a key taken out of the form while another PC may have the plugin stays, and the answer names it', async (t) => {
  const w = start(t);
  w.state.elsewhere = true;
  await w.store.set('weather', { town: 'Vienna', token: KEY });
  const after = await w.store.set('weather', { token: null });
  assert.deepEqual(after.kept, ['Weather: a key from your account at example.com']);
  assert.deepEqual(after.fields[2].from?.map((one) => one.label), after.kept, 'and it can be taken again');
  w.state.elsewhere = false;
  await w.store.set('weather', { token: KEY2 });
  assert.equal((await w.store.set('weather', { token: null })).kept, undefined, 'gone: nothing to say');
  assert.equal(w.vault.list().length, 1);
});

test('an entry an agent put into the catalog is not offered, whatever it is tagged with', async (t) => {
  const w = start(t);
  await w.store.set('weather', { token: KEY });
  const { tags } = w.vault.list()[0];
  assert.equal(tags?.length, 1);
  await w.store.set('weather', { token: null });
  await w.vault.save({ label: 'Weather: a key from your account at example.com', kind: 'api_key', value: KEY2, tags, createdBy: 'ag_1' } as never);
  assert.ok(w.vault.list()[0].createdBy, 'the catalog knows whose it is');
  assert.equal(w.store.view('weather').fields[2].from, undefined);
});

test('what a plugin prints never shows a key it had: an old one, a short one, or one encoded for a header', async (t) => {
  const w = start(t, { weather: WEATHER, other: WEATHER });
  const pin = '4711';
  await w.store.set('weather', { town: 'Vienna', unit: 'C', token: KEY });
  await w.store.code('weather');
  await w.store.set('weather', { token: pin });
  await w.store.code('weather');
  await w.store.own('weather', 'refresh', 'old-refresh');
  await w.store.own('weather', 'refresh', 'new-refresh');
  const said = `${KEY} ${pin} old-refresh new-refresh ${Buffer.from(KEY).toString('base64')} in Vienna`;
  const masked = w.store.mask('weather', said);
  for (const word of [KEY, pin, 'old-refresh', 'new-refresh', Buffer.from(KEY).toString('base64')]) assert.ok(!masked.includes(word), word);
  assert.match(masked, / in Vienna$/);
  assert.equal(w.store.mask('other', pin), pin, 'the number of one plugin blots out nothing in another');
  await w.store.remove('weather');
  assert.equal(w.store.mask('weather', pin), pin);
});

test('a folder deleted by hand: a key that stays in the catalog is named in the log, and the windows read again', async (t) => {
  const w = start(t);
  w.state.elsewhere = true;
  await w.store.set('weather', { town: 'Vienna', token: KEY });
  await w.store.own('weather', 'refresh', KEY2);
  delete w.state.folders.weather;
  w.store.look();
  w.clock.advance(60_000);
  const before = w.state.updates;
  for (const run of w.state.timers.splice(0)) run();
  await settled();
  assert.equal(w.row(), undefined);
  assert.deepEqual(w.vault.list().map((one) => one.label), ['Weather: a key from your account at example.com']);
  assert.match(w.state.heard.join('\n'), /stay in the secrets catalog.*Weather: a key from your account at example\.com/);
  assert.equal(w.state.updates, before + 1);
  for (const key of [KEY, KEY2]) assert.ok(!w.state.heard.join().includes(key));
});

test('a folder that is gone for a minute loses its row, a short absence or an unreadable list does not', async (t) => {
  const w = start(t);
  await w.store.set('weather', { town: 'Vienna', unit: 'C', token: KEY });
  const folder = w.state.folders.weather;
  delete w.state.folders.weather;
  w.store.look();
  w.clock.advance(30_000);
  w.state.folders.weather = folder;
  w.store.look();
  delete w.state.folders.weather;
  w.clock.advance(59_000);
  w.store.look();
  await settled();
  assert.ok(w.row(), 'the minute begins again');
  w.clock.advance(60_000);
  w.state.listUnreadable = true;
  w.store.look();
  await settled();
  assert.ok(w.row());
  w.state.listUnreadable = false;
  for (const run of w.state.timers.splice(0)) run();
  await settled();
  assert.equal(w.row(), undefined);
  assert.deepEqual(w.vault.list(), []);
  w.state.folders.weather = folder; // a new folder with the old name
  assert.deepEqual(await w.store.code('weather'), { values: {}, needs: ['your town', 'unit'] });
  assert.deepEqual(await w.store.own('weather', 'refresh'), {});
});

test('a plugin removed while its key is being encrypted leaves nothing behind', async (t) => {
  const w = start(t);
  const folder = w.state.folders.weather;
  w.state.whileEncrypting = () => { delete w.state.folders.weather; };
  assert.equal((await thrown(() => w.store.set('weather', { token: KEY }))).code, 'not_found');
  w.state.folders.weather = folder;
  assert.equal((await thrown(() => w.store.own('weather', 'refresh', KEY))).code, 'not_found');
  assert.deepEqual([w.row(), w.vault.list()], [undefined, []]);
});

test('two saves at once both count', async (t) => {
  const w = start(t);
  await Promise.all([w.store.set('weather', { token: KEY }), w.store.set('weather', { town: 'Vienna', unit: 'C' }), w.store.own('weather', 'refresh', KEY2)]);
  assert.deepEqual((await w.store.code('weather')).values, { town: 'Vienna', unit: 'C', token: KEY });
  assert.deepEqual(await w.store.own('weather', 'refresh'), { value: KEY2 });
});

test('autark.secret: keeps, reads, replaces and takes out; a handle, a wrong name and too much are refused', async (t) => {
  const w = start(t);
  assert.deepEqual(await w.store.own('weather', 'refresh'), {});
  assert.deepEqual(await w.store.own('weather', 'refresh', KEY), {});
  assert.deepEqual(await w.store.own('weather', 'refresh'), { value: KEY });
  await w.store.own('weather', 'refresh', KEY2);
  assert.equal(w.vault.list().length, 1);
  const mine = await entry(w);
  for (const [name, value] of [['x', `secret://${mine}`], ['x', `a secret://${mine}`], ['x', ''], ['x', 5], ['x', 'k'.repeat(16_385)], [KEY.repeat(4), 'v'], [5, 'v']]) {
    const error = await thrown(() => w.store.own('weather', name, value));
    assert.equal(error.code, 'bad_request');
    assert.ok(!error.message.includes(mine) && !error.message.includes(KEY));
  }
  for (let index = 1; index < 20; index++) await w.store.own('weather', `k${index}`, `value-${index}`);
  assert.equal((await thrown(() => w.store.own('weather', 'one-more', 'v'))).code, 'bad_request');
  assert.deepEqual(await w.store.own('weather', 'refresh', null), {});
  assert.deepEqual(await w.store.own('weather', 'refresh'), {});
  await w.store.own('weather', 'one-more', 'v');
  assert.equal(w.store.view('weather').fields.some((field) => field.set || field.from), false, 'the form shows nothing of them');
  assert.equal((await thrown(() => w.store.own('gone', 'refresh'))).code, 'not_found');
  clean(w);
});

test('the vault fails: the words are ours and say nothing of the key', async (t) => {
  const w = start(t);
  w.state.whileEncrypting = () => { throw new Error(`cannot encrypt ${KEY}`); };
  for (const run of [() => w.store.set('weather', { token: KEY }), () => w.store.own('weather', 'refresh', KEY)]) {
    assert.equal((await thrown(run)).message, 'The key could not be saved in the secrets catalog. Try again.');
  }
  clean(w);
});
