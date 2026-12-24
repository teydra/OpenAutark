// Models newer than the ones Claude Code names (engines/claude/tries.ts, 24.12.2026: Opus 5.6 and Sonnet 5.6 answered on a PC
// whose Claude Code 2.1.352 named only 5.5): asked for once on the account, listed after a yes, never in the way of a listing.
// The result lines are shapes recorded live on 2.1.354. Owns: nothing in production; every CLI here is scripted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeAccount as bareAccount, claudeSetup, until, type ClaudeScript } from './claude-fixture.ts';
import { tick, type SpawnCall } from './fakes.ts';
import { readTry } from '../../../src/runtime/engines/claude/tries.ts';
import { limitViews } from '../../../src/runtime/accounts/limits.ts';
import { CLAUDE_MODELS, newerKnown } from '../../../src/runtime/engines/claude/models.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';

const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5-6';
const EFFORTS = { supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] };
const named = (...ids: string[]) => ({ models: ids.map((id) => ({ value: id, resolvedModel: id, displayName: id, description: '', ...EFFORTS })) });
const OLD = named('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5');

const NOW = 1_800_000_000_000; // the fixture's clock
const weekly = (usedPercent: number, resetsAt?: number) => ({ name: 'weekly', windowMinutes: 10_080, usedPercent, ...(resetsAt ? { resetsAt } : {}) });
/** A plan with included quota left by its last reading: without one, extra usage cannot be ruled out and nothing is tried. */
const claudeAccount = (patch: Record<string, unknown> = {}) => bareAccount({ plan: 'max', limits: { windows: [weekly(20, NOW + 90 * 24 * 60 * 60_000)], readAt: NOW }, ...patch });

const modelOf = (call: SpawnCall) => call.args[call.args.indexOf('--model') + 1]!;
const yes = (model: string, contextWindow = 1_000_000) => ({ type: 'result', subtype: 'success', is_error: false, api_error_status: null, result: 'OK', modelUsage: { [model]: { inputTokens: 9, outputTokens: 4, contextWindow } } });
const no = () => ({ type: 'result', subtype: 'success', is_error: true, api_error_status: 404, result: 'There is an issue with the selected model', modelUsage: {} });
const unclear = () => ({ type: 'result', subtype: 'success', is_error: true, api_error_status: null, result: 'OAuth session expired', modelUsage: {} });

function emptyStore(): KvRepo {
  const db = new Db(':memory:');
  migrate(db);
  return new KvRepo(db);
}

/** What the program reports of the plan: a week with this much used. */
const usageOf = (percent: number, resetsAt = NOW + 90 * 24 * 60 * 60_000) => ({ subscription_type: 'max', rate_limits_available: true, rate_limits: { seven_day: { utilization: percent, resets_at: new Date(resetsAt).toISOString() } } });

/** The engine over a program that names `init` (default: only 5.5) and reports quota left, every try answered by `answer`. */
function setup(answer: (model: string) => unknown[], options: { init?: ClaudeScript['init']; store?: KvRepo; off?: boolean; script?: ClaudeScript } = {}) {
  const store = options.store ?? emptyStore();
  const told: string[] = [];
  const s = claudeSetup({ init: options.init ?? OLD, usage: usageOf(20), turn: (call) => answer(modelOf(call)), ...options.script }, options.off ? {} : { tries: { store, onModels: (id) => { told.push(id); } } });
  const tried = () => s.cli.of('turn').map(modelOf);
  const list = async (account = claudeAccount()) => (await s.engine.listModels(account)).map((entry) => entry.model);
  const settle = async () => { for (let i = 0; i < 60; i++) await tick(); };
  /** Past the cached check, so the next listing asks the program again. */
  const later = (ms = 2 * 60_000) => { s.clock.now += ms; };
  return { ...s, store, told, tried, list, settle, later };
}

test('a program naming only 5.5 gets 5.6 listed after a yes: the first list is as before, the catalog is told once', async () => {
  const s = setup((model) => [yes(model, 400_000)]);
  const before = await s.list();
  assert.ok(!before.includes(OPUS) && before.includes('claude-opus-5-5'));
  await until(() => s.told.length > 0, 400);
  assert.deepEqual(s.told, ['acc_claude']);
  assert.deepEqual(s.tried(), [OPUS, SONNET]);
  s.later();
  const models = await s.engine.listModels(claudeAccount());
  assert.deepEqual(models.map((entry) => entry.model), [OPUS, SONNET, ...before]);
  assert.equal(models[0]!.contextTokens, 400_000, 'the window this program reported, not the table\'s');
  assert.deepEqual(models[0]!.efforts, CLAUDE_MODELS.find((entry) => entry.model === OPUS)!.efforts);
  await s.settle();
  assert.equal(s.tried().length, 2, 'asked once');
});

test('a try runs without tools, hub, transcript or a key, in the temp folder', async () => {
  const s = setup((model) => [yes(model)]);
  await s.list();
  await until(() => s.told.length > 0, 400);
  const call = s.cli.of('turn')[0]!;
  for (const flag of ['--no-session-persistence', '--strict-mcp-config', '--tools']) assert.ok(call.args.includes(flag), flag);
  assert.equal(call.options.cwd, '/fake-temp/workforce');
  assert.equal(call.options.env?.ANTHROPIC_API_KEY, undefined);
});

test('after a no it is not listed and not asked again until Claude Code changes', async () => {
  const s = setup(() => [no()]);
  await s.list();
  await until(() => s.tried().length === 2, 400);
  await s.settle();
  s.later(3 * 24 * 60 * 60_000);
  assert.ok(!(await s.list()).includes(OPUS));
  await s.settle();
  assert.deepEqual([s.tried().length, s.told], [2, []]);
  s.engine.cliChanged();
  await s.list();
  await until(() => s.tried().length === 4, 400);
  assert.equal(s.tried().length, 4);
});

test('an unclear answer is no "no": not asked at every listing, asked again after an hour, listed once it answers', async () => {
  let online = false;
  const s = setup((model) => [online ? yes(model) : unclear()]);
  await s.list();
  await until(() => s.tried().length === 2, 400);
  await s.settle();
  online = true;
  s.later();
  assert.ok(!(await s.list()).includes(OPUS));
  await s.settle();
  assert.equal(s.tried().length, 2, 'not at the next listing');
  s.later(60 * 60_000);
  await s.list();
  await until(() => s.told.length > 0, 400);
  assert.equal(s.tried().length, 4);
  s.later();
  assert.ok((await s.list()).includes(OPUS));
});

test('nothing is tried when the program names the newest, without the store (test profile, demo), signed out or resting', async () => {
  const cases: Array<[string, Parameters<typeof setup>[1], Record<string, unknown>]> = [
    ['names 5.6', { init: named(OPUS, SONNET, 'claude-haiku-5-5') }, {}],
    ['names something newer', { init: named('claude-opus-5-7', 'claude-sonnet-6') }, {}],
    ['no store', { off: true }, {}],
    ['program too old to name any', { init: 'error' }, {}],
    ['signed out', {}, { state: 'needs_login' }],
    ['resting', {}, { coolingUntil: NOW + 60 * 60_000 }],
  ];
  for (const [what, options, patch] of cases) {
    const s = setup((model) => [yes(model)], options);
    await s.list(claudeAccount(patch));
    await s.settle();
    assert.deepEqual(s.tried(), [], what);
  }
});

test('nothing is tried where the run could cost money beyond the plan: the cost lock decides, as for every turn', async () => {
  const HOUR = 60 * 60_000;
  const left = [weekly(20, NOW + 24 * HOUR)];
  const cases: Array<[string, Record<string, unknown>, ClaudeScript?]> = [
    ['signed in with a Console login, billed per use', { plan: 'api' }],
    ['out of quota', { limits: { windows: [weekly(100, NOW + HOUR)], readAt: NOW } }],
    ['out of quota, its reset unknown', { limits: { windows: [weekly(100)], readAt: NOW } }],
    ['already on extra usage', { limits: { windows: left, readAt: NOW, overageUntil: NOW + HOUR } }],
    ['no reading', { limits: undefined }, { usage: undefined }],
    ['quota left hours ago, and the program reports nothing now', { limits: { windows: left, readAt: NOW - 4 * HOUR } }, { usage: undefined }],
    ['a reading from before the reset', { limits: { windows: [weekly(20, NOW - HOUR)], readAt: NOW - 2 * HOUR } }, { usage: usageOf(20, NOW - HOUR) }],
    ['only the windows of the newer models used up', { limits: { windows: [...left, { ...weekly(100, NOW + HOUR), name: 'weekly-opus' }, { ...weekly(100, NOW + HOUR), name: 'weekly-sonnet' }], readAt: NOW } }],
  ];
  for (const [what, patch, script] of cases) {
    const s = setup((model) => [yes(model)], { script });
    assert.ok(!(await s.list(claudeAccount(patch))).includes(OPUS), what);
    await s.settle();
    assert.deepEqual(s.tried(), [], what);
  }
});

test('extra usage a turn reported since is not taken back by the cached, older reading of the probe', async () => {
  const DAY = 24 * 60 * 60_000;
  const usage = { subscription_type: 'max', rate_limits_available: true, rate_limits: { seven_day: { utilization: 20, resets_at: new Date(NOW + DAY).toISOString() } } };
  const s = setup((model) => [yes(model)], { script: { usage } });
  await s.list(claudeAccount({ limits: { windows: [weekly(20, NOW + DAY)], readAt: NOW + 30_000, overageUntil: NOW + 60 * 60_000 } }));
  await s.settle();
  assert.deepEqual(s.tried(), [], 'the turn is newer than the probe');
  const fresh = setup((model) => [yes(model)], { script: { usage } });
  await fresh.list(claudeAccount({ limits: undefined }));
  await until(() => fresh.told.length > 0, 400);
  assert.deepEqual(fresh.tried(), [OPUS, SONNET], 'the probe\'s own reading is enough');
});

test('a yes outlives a restart, is asked again after a week, and a no then takes the model off the list', async () => {
  const first = setup((model) => [yes(model)]);
  await first.list();
  await until(() => first.told.length > 0, 400);
  const again = setup(() => [no()], { store: first.store });
  assert.ok((await again.list()).includes(OPUS), 'listed at once');
  await again.settle();
  assert.deepEqual(again.tried(), []);
  again.later(8 * 24 * 60 * 60_000);
  assert.ok((await again.list()).includes(OPUS), 'listed while it is asked');
  await until(() => again.told.length > 0, 400);
  again.later();
  assert.ok(!(await again.list()).includes(OPUS));
});

test('a window the probe saw used up counts, also when a turn has reported another window since', async () => {
  const DAY = 24 * 60 * 60_000;
  const used = (weeklyPercent: number) => ({ subscription_type: 'max', rate_limits_available: true, rate_limits: { five_hour: { utilization: 25, resets_at: new Date(NOW + DAY / 8).toISOString() }, seven_day: { utilization: weeklyPercent, resets_at: new Date(NOW + DAY).toISOString() } } });
  // the week as it stood ten minutes ago, the five hours as a turn just reported them
  const limits = { windows: [{ name: '5h', windowMinutes: 300, usedPercent: 30, resetsAt: NOW + DAY / 8 }, weekly(95, NOW + DAY)], readAt: NOW + 30_000 };
  for (const [weeklyPercent, tried] of [[100, []], [96, [OPUS, SONNET]]] as const) {
    const s = setup((model) => [yes(model)], { script: { usage: used(weeklyPercent) } });
    await s.list(claudeAccount({ limits }));
    await s.settle();
    assert.deepEqual(s.tried(), tried, `week at ${weeklyPercent} %`);
  }
});

test('limitViews: a reading as old as the stored limits takes back no extra usage, a newer one stands alone', () => {
  const stored = { windows: [weekly(20, NOW + 60_000)], readAt: NOW, overageUntil: NOW + 60_000 };
  const reading = (readAt: number) => ({ windows: [weekly(40, NOW + 60_000)], readAt });
  assert.deepEqual(limitViews(stored, undefined), [stored]);
  assert.deepEqual(limitViews(undefined, reading(NOW)), [reading(NOW)]);
  assert.deepEqual(limitViews(stored, reading(NOW)), [stored, reading(NOW)]);
  assert.deepEqual(limitViews(stored, reading(NOW - 1)), [stored, reading(NOW - 1)]);
  assert.deepEqual(limitViews(stored, reading(NOW + 1)), [reading(NOW + 1)]);
});

test('a yes on one account says nothing about another', async () => {
  const s = setup((model) => [yes(model)]);
  await s.list();
  await until(() => s.told.length > 0, 400);
  assert.ok(!(await s.list(claudeAccount({ id: 'acc_other' }))).includes(OPUS));
  await until(() => s.told.length > 1, 400);
  assert.deepEqual(s.told, ['acc_claude', 'acc_other']);
});

test('a try that hangs holds up no listing, and an account has one at a time', async () => {
  const s = setup(() => [], { script: { exit: false } });
  await s.list();
  await until(() => s.tried().length === 1, 400);
  s.later();
  assert.ok((await s.list()).includes('claude-opus-5-5'));
  await s.settle();
  assert.deepEqual(s.tried(), [OPUS]);
  s.cli.of('turn')[0]!.child.exit(1);
  await until(() => s.tried().length === 2, 400);
  s.cli.of('turn')[1]!.child.exit(1);
});

test('newerKnown: the newest known of each family named, never an older one or a family not named', () => {
  const ids = (...models: string[]) => newerKnown(models.map((model) => ({ model, name: model, efforts: [] }))).map((entry) => entry.model);
  assert.deepEqual(ids('claude-opus-5-5', 'claude-sonnet-5-5'), [OPUS, SONNET]);
  assert.deepEqual(ids('claude-opus-5-5-1m'), [OPUS]);
  assert.deepEqual(ids(OPUS, 'claude-opus-5-5'), []);
  assert.deepEqual(ids('claude-opus-6'), []);
  assert.deepEqual(ids(), []);
});

test('readTry: "success" on a failed sign-in is no yes, and only a 404 is a no', () => {
  const read = (line: unknown) => readTry(`{"type":"system"}\n${JSON.stringify(line)}\n`, OPUS);
  assert.deepEqual(read(yes(OPUS)), { say: 'yes', window: 1_000_000 });
  assert.deepEqual(read(yes(`${OPUS}-20261210`)), { say: 'yes', window: 1_000_000 });
  assert.deepEqual(read(yes('claude-haiku-5-5')), { say: 'unclear' }, 'another model answered');
  assert.deepEqual(read(no()), { say: 'no' });
  assert.deepEqual(read(unclear()), { say: 'unclear' });
  assert.deepEqual(read({ ...no(), api_error_status: 429 }), { say: 'unclear' });
  assert.deepEqual(readTry('', OPUS), { say: 'unclear' });
});
