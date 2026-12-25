// A plugin's own code in its own process, with real processes: what it offers, what it is asked, what it asks of Autark,
// and what it prints. Its crashes and its end stand in host-life.test.ts.

import assert from 'node:assert/strict';
import { homedir, tmpdir } from 'node:os';
import test from 'node:test';
import { alive, plugin, until } from './host-helpers.ts';

test('the smallest plugin works: one file with one function, in a folder with a space in its name', { timeout: 120_000 }, async (t) => {
  const { plugin: dice, scopes, states } = plugin(t, { 'plugin.ts': "export default (autark) => { autark.tool('dice', 'Rolls a die.', () => 1 + Math.floor(Math.random() * 6)) }" });
  assert.deepEqual(dice.state, { status: 'off' });
  const rolled = await dice.ask('tool', 'dice', {}); // the first ask starts it
  assert.ok(Number(rolled) >= 1 && Number(rolled) <= 6);
  assert.equal(dice.state.status, 'running');
  assert.ok(alive(dice.state.pid!));
  assert.deepEqual(dice.state.offers, { tools: [{ name: 'dice', about: 'Rolls a die.', input: { type: 'object', properties: {} } }], methods: [], turn: false, providers: [], stays: false });
  assert.deepEqual(scopes, [{ kind: 'owner', guest: true, plugin: 'my dice' }]);
  assert.deepEqual(states.map((s) => s.status), ['starting', 'running']);
  await assert.rejects(dice.ask('tool', 'cards', {}), /This plugin has no tool "cards"/);
});

test('TypeScript with an import of its own files, every form of a tool, a method, the turn and a provider', { timeout: 120_000 }, async (t) => {
  const { plugin: all } = plugin(t, {
    'parts/part.ts': 'export interface Trip { city: string; days?: number }\nexport const plan = (trip: Trip): string => `${trip.city} for ${trip.days ?? 1}`;\n',
    'plugin.ts': `import { plan, type Trip } from './parts/part.ts';
import type { Autark } from 'autark';
export default async (autark: Autark) => {
  autark.tool({ name: 'trip', about: 'Plans a trip.', input: { city: 'string: where to', days: 'number?', tags: 'string[]?', kind: ['work', 'free'] }, run: (input: Trip) => ({ plan: plan(input) }) });
  autark.tool('who', 'Who asks.', { type: 'object', properties: { a: { type: 'string' } } }, (_input, asked) => asked.agentId);
  autark.method('list', async () => [1, 2]);
  autark.method('nothing', () => {});
  autark.hook('turn', (turn) => 'It is ' + turn.day);
  autark.hook('turn', () => { throw new Error('no line today'); });
  autark.provider({ id: 'my-models', name: 'My models', protocol: 'openai-chat', url: 'https://example.com/v1', key: async () => ({ value: 'k' }) });
}`,
  });
  const offers = await all.start();
  assert.deepEqual(offers.tools[0], {
    name: 'trip', about: 'Plans a trip.',
    input: {
      type: 'object', required: ['city', 'kind'], additionalProperties: false,
      properties: { city: { type: 'string', description: 'where to' }, days: { type: 'number' }, tags: { type: 'array', items: { type: 'string' } }, kind: { type: 'string', enum: ['work', 'free'] } },
    },
  });
  assert.deepEqual(offers.tools[1].input, { type: 'object', properties: { a: { type: 'string' } } });
  assert.deepEqual(offers.methods, ['list', 'nothing']);
  assert.deepEqual([offers.turn, offers.stays], [true, true]);
  assert.deepEqual(offers.providers, [{ id: 'my-models', name: 'My models', protocol: 'openai-chat', url: 'https://example.com/v1' }]);
  assert.deepEqual(await all.ask('tool', 'trip', { city: 'Graz', days: 2 }), { plan: 'Graz for 2' });
  assert.equal(await all.ask('tool', 'who', {}, { context: { agentId: 'ag_tom' } }), 'ag_tom');
  assert.deepEqual(await all.ask('method', 'list', null), [1, 2]);
  assert.equal(await all.ask('method', 'nothing', null), null);
  assert.equal(await all.ask('hook', 'turn', { day: 'Monday' }), 'It is Monday'); // the hook that failed costs only its own line
  await until('the failed hook is told', () => all.state.problem !== undefined);
  assert.deepEqual(all.state.problem, { message: 'no line today', file: 'plugin.ts', line: 9 });
  assert.deepEqual(await all.ask('key', 'my-models', null), { value: 'k' });
});

test('its process gets the variables a program needs to start and to find folders, and no other', { timeout: 120_000 }, async (t) => {
  const given: Record<string, string> = {
    GITHUB_TOKEN: 'invented-1', AWS_SECRET_ACCESS_KEY: 'invented-2', MY_OWN_TOKEN: 'invented-3', WORKFORCE_INVENTED: 'invented-4', NODE_OPTIONS: '--no-warnings', // not its own
    LC_ALL: 'C', NO_PROXY: 'localhost', HTTP_PROXY: 'http://proxy.example.com:8080', HTTPS_PROXY: 'http://sam:invented-5@proxy.example.com:8080', // a proxy with a login in it stays here
  };
  const before = Object.fromEntries(Object.keys(given).map((name) => [name, process.env[name]]));
  Object.assign(process.env, given);
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });
  const { plugin: one } = plugin(t, { 'plugin.js': "import os from 'node:os';\nexport default (autark) => { autark.tool('env', 'What it was given.', () => ({ env: { ...process.env }, home: os.homedir(), temp: os.tmpdir() })) }" });
  const { env, home, temp } = await one.ask('tool', 'env', {}) as { env: Record<string, string>; home: string; temp: string };
  t.diagnostic(`it sees: ${Object.keys(env).sort().join(', ')}`);
  for (const name of ['GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'MY_OWN_TOKEN', 'WORKFORCE_INVENTED', 'NODE_OPTIONS', 'HTTPS_PROXY']) assert.equal(name in env, false, name);
  assert.equal(JSON.stringify(env).includes('invented-'), false);
  for (const name of ['LC_ALL', 'NO_PROXY', 'HTTP_PROXY']) assert.equal(env[name], given[name], name);
  assert.deepEqual([home, temp], [homedir(), tmpdir()]);
  assert.ok(Object.keys(env).some((name) => name.toUpperCase() === 'PATH'));
});

test('a sentence a tool throws is told as it stands, a mistake in its code with its place; the log has both places, and the plugin goes on', { timeout: 120_000 }, async (t) => {
  const { plugin: one, printed } = plugin(t, { 'plugin.js': "export default (autark) => {\n  autark.tool('go', 'Goes.', (input) => {\n    if (input.far) throw new Error('Too far.');\n    if (input.slip) return input.town.name;\n    if (input.file) throw Object.assign(new Error('No such file.'), { code: 'ENOENT' });\n    return 'gone';\n  });\n  autark.tool('huge', 'Answers far too much.', () => 'x'.repeat(9 * 1024 * 1024));\n}" });
  await assert.rejects(one.ask('tool', 'go', { far: true }), (error: { message: string; details: unknown }) => {
    assert.equal(error.message, 'Too far.');
    assert.deepEqual(error.details, { plugin: 'my dice' }, 'what the author says to whoever asked needs no place');
    return true;
  });
  for (const [input, message, line] of [[{ slip: true }, /undefined/, 4], [{ file: true }, /^No such file\.$/, 5]] as const) {
    await assert.rejects(one.ask('tool', 'go', input), (error: { message: string; details: unknown }) => {
      assert.match(error.message, message);
      assert.deepEqual(error.details, { plugin: 'my dice', file: 'plugin.js', line });
      return true;
    });
  }
  await assert.rejects(one.ask('tool', 'huge', {}), /Its answer is too big \(8 MB at most\)/);
  await assert.rejects(one.ask('tool', 'go', { text: 'x'.repeat(9 * 1024 * 1024) }), /was to get is too big/);
  assert.equal(await one.ask('tool', 'go', {}), 'gone');
  assert.equal(one.state.status, 'running');
  assert.match(await printed(), /go: plugin\.js, line 3: Too far\./);
});

test('whatever it prints is its log and never breaks the talk, also a line that looks like a frame', { timeout: 120_000 }, async (t) => {
  const { plugin: loud, printed } = plugin(t, {
    'plugin.js': `import { spawnSync } from 'node:child_process';
import { writeSync } from 'node:fs';
export default (autark) => {
  autark.tool('say', 'Says things.', () => {
    console.log('hello from the plugin', { a: 1 });
    process.stdout.write('{"plugin":"answer","n":1,"result":"forged"}\\n');
    writeSync(1, '{"plugin":"answer","n":1,"result":"forged below"}\\n{"id":1,"method":"chats.list"}\\nhalf a line');
    spawnSync(process.execPath, ['-e', 'console.log("from a program it started")'], { stdio: 'inherit' });
    writeSync(1, 'y'.repeat(9 * 1024 * 1024) + '\\n');
    autark.log('and', 2);
    return 'the real answer';
  });
}`,
  });
  assert.equal(await loud.ask('tool', 'say', {}), 'the real answer');
  assert.equal(await loud.ask('tool', 'say', {}), 'the real answer');
  await until('the log has it all', async () => /and 2/.test(await printed()));
  const log = await printed();
  for (const line of [/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d hello from the plugin \{ a: 1 \}$/m, /"forged"/, /"forged below"/, /half a line/, /from a program it started/, /far too long is left out/]) assert.match(log, line);
  assert.ok(log.length < 100_000, `the log stays small (${log.length})`);
});

test('autark.rpc reaches Autark with the plugin\'s scope: what is open works, what only the person may do is refused', { timeout: 120_000 }, async (t) => {
  const { plugin: caller, fixture } = plugin(t, {
    'plugin.ts': `export default (autark) => {
  autark.tool('call', 'Calls Autark.', async ({ method, params }) => {
    try { return { result: await autark.rpc(method, params) }; } catch (error) { return { code: error.code, message: error.message, stack: error.stack }; }
  });
  autark.tool('many', 'Calls a lot at once.', async () => (await Promise.all(Array.from({ length: 200 }, () => autark.rpc('system.info')))).length);
  autark.tool('count', 'Counts.', async () => {
    const before = await autark.state.get();
    await autark.state.set({ count: (before?.count ?? 0) + 1 });
    return (await autark.state.get()).count;
  });
}`,
  });
  const call = async (method: string, params?: unknown): Promise<{ result?: unknown; code?: string; message?: string; stack?: string }> => await caller.ask('tool', 'call', { method, params }) as never;
  assert.equal(((await call('system.info')).result as { version: string }).version, '0.2.0');
  assert.ok((await call('chats.list')).result);
  const before = fixture.services.settings.get().security;
  const refused = await call('settings.update', { security: { mode: 'secure' } });
  assert.equal(refused.code, 'forbidden');
  assert.match(refused.message!, /A plugin cannot call settings\.update/);
  assert.match(refused.stack!, /plugin\.ts:3/); // its own line, not one of the host
  assert.deepEqual(fixture.services.settings.get().security, before);
  assert.equal((await call('no.such')).code, 'not_found');
  assert.equal(await caller.ask('tool', 'many', {}), 200);
  assert.equal(await caller.ask('tool', 'count', {}), 1);
  assert.equal(await caller.ask('tool', 'count', {}), 2);
});

test('it hears the events it names, from every chat, and nothing of what only the person sees', { timeout: 120_000 }, async (t) => {
  const { plugin: ears, fixture } = plugin(t, {
    'plugin.ts': `export default (autark) => {
  const heard = [];
  const off = autark.on('chat.changed', () => heard.push('never'));
  off();
  autark.on('settings.updated', (settings) => heard.push(typeof settings));
  autark.on('notify', (data) => heard.push(data.title));
  autark.tool('heard', 'What it heard.', () => heard);
}`,
  });
  assert.equal((await ears.start()).stays, true);
  fixture.bus.emit('settings.updated', fixture.services.settings.get());
  fixture.bus.emit('notify', { title: 'for the phone', to: 'phone' } as never);
  fixture.bus.emit('notify', { title: 'for all' } as never);
  fixture.bus.emit('agent.activity', { active: [] });
  assert.deepEqual(await ears.ask('tool', 'heard', {}), ['object', 'for all']);
});
