// Claude Code as what hears a dictation (runtime/voice/claude/hearing.ts): it is unofficial, so nothing but the person's own yes on this PC
// starts it, switching it off takes that yes back, and "auto" never picks it. The ear itself is a stand-in here (claude-ear.test.ts runs it).
// Owns: these assertions. Never: the program, a microphone or a real sign-in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeHearing } from '../../../src/runtime/voice/claude/hearing.ts';
import { ClaudeEarError } from '../../../src/runtime/voice/claude/ear.ts';
import { register } from '../../../src/runtime/rpc/handlers/voice-claude.ts';
import { HandlerTable, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

const login = (id: string, more: Partial<Account> = {}): Account => ({
  id, provider: 'claude', label: id, auth: 'cli', home: `/home/${id}`, state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...more,
} as Account);

const code = (wanted: string) => (error: unknown) => error instanceof WorkforceError && error.code === wanted;

/** `listens`: what the ear does with a login's home; `kept`: the yes of an earlier run. */
function rig(options: { accounts?: Account[]; listens?: (home: string) => Promise<void>; onPhone?: boolean; stt?: string; kept?: string } = {}) {
  let settings = { routing: { stt: options.stt ?? 'auto' }, voice: { localStt: 'a' } };
  const store = new Map<string, unknown>(options.kept ? [['claude-hearing/accepted', options.kept]] : []);
  const followers: Array<() => void> = [];
  const ear = { asked: [] as Array<{ take: string; home: string; language?: string }>, cancelled: [] as string[], closed: 0 };
  const update = (patch: { routing?: object; voice?: object }) => {
    settings = { routing: { ...settings.routing, ...patch.routing }, voice: { ...settings.voice, ...patch.voice } };
    for (const follow of followers) follow();
  };
  const hearing = new ClaudeHearing({
    services: () => ({
      accounts: { list: () => options.accounts ?? [login('a')] },
      settings: { get: () => settings, update },
      bus: { on: (_event: string, follow: () => void) => { followers.push(follow); return () => undefined; } },
      clock: { now: () => 5 },
    }) as never,
    kv: { get: (ns: string, key: string) => store.get(`${ns}/${key}`), set: (ns: string, key: string, value: unknown) => { store.set(`${ns}/${key}`, value); } } as never,
    ear: {
      start: async (input: { take: string; home: string; language?: string }) => { ear.asked.push(input); await options.listens?.(input.home); },
      stop: async (take: string) => `words of ${take}`,
      cancel: (take: string) => { ear.cancelled.push(take); },
      close: async () => { ear.closed += 1; },
    } as never,
    ...(options.onPhone ? { onPhone: true } : {}),
  }).follow();
  return { hearing, ear, update, stt: () => settings.routing.stt, voice: () => settings.voice };
}

test('without the person\'s yes nothing starts it: not "auto", not the setting an agent wrote or another PC sent', async () => {
  const { hearing, ear, update } = rig();
  assert.deepEqual(hearing.state(), { can: true, on: false, again: false });
  await assert.rejects(hearing.start('t1'), code('unavailable'));
  update({ routing: { stt: 'claude' } });
  assert.equal(hearing.state().on, false);
  await assert.rejects(hearing.start('t1'), code('unavailable'));
  assert.deepEqual(ear.asked, []);
});

test('the yes chooses it and it listens; its words come back', async () => {
  const { hearing, ear, stt, voice } = rig();
  hearing.accept();
  assert.equal(stt(), 'claude');
  assert.equal(voice().localStt, '');
  assert.deepEqual(hearing.state(), { can: true, on: true, again: false });
  await hearing.start('t1', 'de-DE');
  assert.deepEqual(ear.asked, [{ take: 't1', home: '/home/a', language: 'de-DE' }]);
  assert.equal(await hearing.stop('t1'), 'words of t1');
  hearing.cancel('t1');
  assert.deepEqual(ear.cancelled, ['t1']);
});

test('switched off: it stops, the yes is gone, and the next one is asked twice', async () => {
  const { hearing, ear, update } = rig();
  hearing.accept();
  update({ routing: { stt: 'auto' } });
  assert.equal(ear.closed, 1);
  assert.deepEqual(hearing.state(), { can: true, on: false, again: true });
  update({ routing: { stt: 'claude' } }); // chosen again without the yes
  assert.deepEqual(hearing.state(), { can: true, on: false, again: true });
  await assert.rejects(hearing.start('t1'), code('unavailable'));
  hearing.accept();
  assert.deepEqual(hearing.state(), { can: true, on: true, again: false });
});

test('switched off while Autark was not running: noticed at the start; still on: it stays on', () => {
  assert.deepEqual(rig({ kept: '1', stt: 'auto' }).hearing.state(), { can: true, on: false, again: true });
  assert.deepEqual(rig({ kept: '1', stt: 'claude' }).hearing.state(), { can: true, on: true, again: false });
});

test('only a plan login of this PC that is on counts; a key, another PC\'s or a signed-out one does not, and on a phone none does', () => {
  const out = [login('key', { auth: 'api_key' }), login('far', { deviceId: 'dev_2' }), login('off', { enabled: false }), login('gone', { state: 'needs_login' }),
    login('homeless', { home: undefined }), login('codex', { provider: 'codex' })];
  const { hearing, stt } = rig({ accounts: out });
  assert.equal(hearing.state().can, false);
  assert.throws(() => hearing.accept(), code('unavailable'));
  assert.equal(stt(), 'auto');
  assert.equal(rig({ accounts: [...out, login('a')] }).hearing.state().can, true);
  assert.equal(rig({ onPhone: true }).hearing.state().can, false);
});

test('a login Claude Code cannot listen with is passed over, and the one that listened is asked first from then on', async () => {
  const { hearing, ear } = rig({
    accounts: [login('a'), login('b', { priority: 1 })],
    listens: async (home) => { if (home === '/home/a') throw new ClaudeEarError('login'); },
  });
  hearing.accept();
  await hearing.start('t1');
  await hearing.start('t2');
  assert.deepEqual(ear.asked.map(({ take, home }) => [take, home]), [['t1', '/home/a'], ['t1', '/home/b'], ['t2', '/home/b']]);
});

test('no sound, or not started: said at once, no other login is tried', async () => {
  for (const reason of ['unsupported', 'microphone', 'silent'] as const) {
    const { hearing, ear } = rig({ accounts: [login('a'), login('b', { priority: 1 })], listens: async () => { throw new ClaudeEarError(reason); } });
    hearing.accept();
    await assert.rejects(hearing.start('t1'), (error: unknown) => error instanceof ClaudeEarError && error.reason === reason);
    assert.equal(ear.asked.length, 1);
  }
});

test('only the person in the app on this PC reaches it: no agent, no linked device, no other person', async () => {
  const table = new HandlerTable();
  register(table);
  const { hearing, ear } = rig();
  const call = async (method: string, params: unknown, scope: object, claude: unknown = hearing) =>
    table.get(method)!.handler(params as never, { scope, extras: { voice: { claude } }, topics: new Set(), signal: new AbortController().signal } as unknown as HandlerContext);
  const me = { kind: 'owner', person: true };
  for (const method of ['voice.claudeAccept', 'voice.claudeStart', 'voice.claudeStop', 'voice.claudeCancel']) {
    const params = method === 'voice.claudeAccept' ? {} : { take: 't1' };
    await assert.rejects(call(method, params, { kind: 'device', deviceId: 'dev_2' }), code('forbidden'), method);
    await assert.rejects(call(method, params, { kind: 'person', person: { id: 'p2' } }), code('forbidden'), method);
    await assert.rejects(call(method, params, { kind: 'owner' }), code('forbidden'), method); // an owner session that is not the person: an agent, a page
    assert.equal(table.get(method)!.rule.secure, true, method);
  }
  assert.equal(hearing.state().on, false);
  await assert.rejects(call('voice.claudeStart', { take: 't1' }, me, null), code('unavailable'));
  assert.deepEqual(await call('voice.claudeAccept', {}, me), { ok: true });
  assert.deepEqual(await call('voice.claudeStart', { take: 't1', language: 'en' }, me), { ok: true });
  assert.deepEqual(await call('voice.claudeStop', { take: 't1' }, me), { text: 'words of t1' });
  assert.deepEqual(await call('voice.claudeCancel', { take: 't1' }, me), { ok: true });
  await assert.rejects(call('voice.claudeStart', { take: 'x'.repeat(65) }, me));
  assert.equal(ear.asked.length, 1);
});

test('the page goes away while it listens or still starts: the take is cancelled, so no microphone stays open', async () => {
  const table = new HandlerTable();
  register(table);
  const page = () => {
    const gone = new AbortController();
    const start = (claude: ClaudeHearing, take: string) => table.get('voice.claudeStart')!.handler({ take } as never, { scope: { kind: 'owner', person: true }, extras: { voice: { claude } }, topics: new Set(), signal: gone.signal } as unknown as HandlerContext);
    return { gone, start };
  };
  const listening = rig({ stt: 'claude', kept: 'yes' });
  listening.hearing.accept();
  const first = page();
  await first.start(listening.hearing, 't1');
  await first.start(listening.hearing, 't2');
  assert.deepEqual(listening.ear.cancelled, []);
  first.gone.abort();
  assert.deepEqual(listening.ear.cancelled, ['t2']); // its last one; the one before had ended

  const gate = Promise.withResolvers<void>();
  const starting = rig({ listens: () => gate.promise });
  starting.hearing.accept();
  const second = page();
  const start = second.start(starting.hearing, 't3');
  second.gone.abort();
  assert.deepEqual(starting.ear.cancelled, ['t3']);
  gate.resolve();
  await start;
  await assert.rejects(Promise.resolve(second.start(starting.hearing, 't4')));
  assert.equal(starting.ear.asked.length, 1); // nobody is there for a take any more
});
