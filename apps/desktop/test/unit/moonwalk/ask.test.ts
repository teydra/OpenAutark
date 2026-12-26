// Moonwalk's model line over a key: the request, the lines as they come, the breaks, the time, the other account and the bill.
// Owns: what a job hears and pays in each of these cases. Never: a real provider or key.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { account, entered } from '../models/harness.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { isPaidLock } from '../../../src/runtime/accounts/paid-lock.ts';
import { openMoonLine } from '../../../src/runtime/moonwalk/ask.ts';
import { answered, begins, bills, company, ends, gate, noPause, provider, question, refused, says, silent, streamed } from './ask-company.ts';

const key = entered('acc_key', 'anthropic');
const code = (expected: string) => (error: unknown) => error instanceof WorkforceError && error.code === expected;

/** A company with `accounts` whose provider plays `answers`; `ask` collects the lines. */
async function line(answers: Parameters<typeof provider>, accounts = [key], options: { paid?: boolean } = {}) {
  const h = await company(accounts, options);
  const web = provider(...answers);
  const used: string[] = [];
  const moon = openMoonLine(h.services, { fetch: web.fetch, pause: noPause, onUsage: ({ account: on, usage }) => used.push(`${on.id} ${usage.inputTokens}/${usage.outputTokens}`) });
  const lines: string[] = [];
  const bill = bills();
  const ask = (patch: Parameters<typeof question>[0] = {}) => moon.ask(question({ onLine: (one) => lines.push(one), ...patch }), bill);
  return { h, sent: web.sent, used, lines, bill, ask, moon };
}

test('the request: streamed, short, cached on the standing text and the newest message', async () => {
  const t = await line([() => answered('done')]);
  await t.ask({ messages: [{ role: 'user', content: 'one' }, { role: 'assistant', content: 'click 1' }, { role: 'user', content: 'two' }] });
  const [{ url, key: sentKey, body }] = t.sent;
  const cache_control = { type: 'ephemeral' };
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sentKey, 'key-of-acc_key');
  assert.deepEqual(body, {
    model: 'claude-sonnet-5-6', max_tokens: 1200, stream: true,
    system: [{ type: 'text', text: 'The rules.', cache_control }],
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'one' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'click 1' }] },
      { role: 'user', content: [{ type: 'text', text: 'two', cache_control }] },
    ],
    output_config: { effort: 'low' },
  });
});

test('a login is picked without thinking, a second check at medium', async () => {
  const t = await line([() => answered('done')]);
  await t.ask({ role: 'pick-login', max: 40 });
  await t.ask({ role: 'second-check' });
  assert.deepEqual([t.sent[0].body.model, t.sent[0].body.max_tokens, t.sent[0].body.thinking, t.sent[0].body.output_config], ['claude-haiku-5-5', 40, { type: 'disabled' }, undefined]);
  assert.deepEqual([t.sent[1].body.model, t.sent[1].body.thinking, t.sent[1].body.output_config], ['claude-haiku-5-5', undefined, { effort: 'medium' }]);
});

test('a key cannot substitute Sonnet on the second check; its usage still counts and its account stays ready', async () => {
  const reply = (model: string) => streamed([
    { type: 'message_start', message: { model, usage: { input_tokens: 41 } } }, says('YES'), ends(6),
  ]);
  const t = await line([() => reply('claude-sonnet-5-6'), () => reply('claude-haiku-5-5-20261201')]);
  await assert.rejects(t.ask({ role: 'second-check', tries: 2 }), code('unavailable'));
  assert.equal(t.sent.length, 1);
  assert.deepEqual(t.used, ['acc_key 41/6']);
  assert.deepEqual(t.bill.map((b) => [b.in, b.out, b.cut]), [[41, 6, true]]);
  assert.equal(t.h.accounts.get(key.id)?.state, 'ok');
  assert.equal(await t.ask({ role: 'second-check', tries: 1 }), 'YES');
});

test('a line is heard while the model still writes the next one', async () => {
  const pressed = gate();
  const t = await line([() => streamed([begins(), says('click 1\ncli'), () => pressed.wait, says('ck 2\ndone'), ends()])]);
  const text = await t.ask({ onLine: (one) => { t.lines.push(one); if (one === 'click 1') pressed.open(); } }); // the rest comes only after the first press
  assert.deepEqual(t.lines, ['click 1', 'click 2', 'done']);
  assert.equal(text, 'click 1\nclick 2\ndone');
});

test('one bill line and one usage report per call, with the cache and the dollars of a key', async () => {
  const t = await line([() => streamed([begins(10, 900, 90), says('done'), ends(20)])]);
  await t.ask();
  assert.equal(t.bill.length, 1);
  const { dollars, first, ms, ...rest } = t.bill[0];
  assert.deepEqual(rest, { model: 'claude-sonnet-5-6', in: 10, write: 90, read: 900, out: 20 });
  assert.ok(dollars !== undefined && dollars > 0 && dollars < 0.01, `${dollars}`);
  assert.ok(first <= ms);
  assert.deepEqual(t.used, ['acc_key 1000/20']);
});

for (const [name, broken] of [
  ['an overloaded provider', () => refused(529)],
  ['a server error', () => refused(500)],
  ['an error inside the stream', () => streamed([begins(), { type: 'error', error: { type: 'overloaded_error' } }])],
  ['a lost connection', () => streamed([begins(), says('cli')], 'lost')],
  ['a stream that stops without a reason', () => streamed([begins(), says('cli')])],
] as const) {
  test(`before the first command, ${name} is asked again and the job hears only the good answer`, async () => {
    const t = await line([broken, () => answered('click 1\ndone')]);
    assert.equal(await t.ask(), 'click 1\ndone');
    assert.deepEqual(t.lines, ['click 1', 'done']);
    assert.equal(t.sent.length, 2);
    assert.equal(t.h.accounts.get('acc_key')?.state, 'ok');
  });
}

test('a break after a command ends the answer with what came, and it is paid', async () => {
  const t = await line([() => streamed([begins(), says('click 1\npress 1')], 'lost')]);
  assert.equal(await t.ask(), 'click 1');
  assert.deepEqual(t.lines, ['click 1'], 'half a command is none');
  assert.equal(t.sent.length, 1, 'the press is made, so nothing is asked again');
  assert.equal(t.bill.length, 1);
  assert.equal(t.bill[0].cut, true);
  assert.ok(t.bill[0].out > 0);
  assert.equal(t.used.length, 1);
});

test('what a failed try used stands on the bill too', async () => {
  const t = await line([() => streamed([begins(50), says('cli')], 'lost'), () => answered('done')]);
  await t.ask();
  assert.deepEqual(t.bill.map((one) => [one.in, one.cut]), [[50, true], [10, undefined]]);
  assert.equal(t.used.length, 2);
});

test('the last line of an answer cut by its length limit is no command', async () => {
  const t = await line([() => streamed([begins(), says('click 1\npress 1'), ends(1200, 'max_tokens')])]);
  assert.equal(await t.ask(), 'click 1');
  assert.deepEqual(t.lines, ['click 1']);
});

test('only end_turn makes the final line a whole command', async () => {
  const t = await line([() => streamed([begins(), says('click 1\npress 1'), ends(12, 'pause_turn')])]);
  assert.equal(await t.ask(), 'click 1');
  assert.deepEqual(t.lines, ['click 1']);
  assert.equal(t.bill[0].cut, true);
});

test('a complete first line is never enough for a cut check or login choice', async () => {
  for (const role of ['check', 'second-check', 'pick-login'] as const) {
    for (const reason of ['max_tokens', 'pause_turn']) {
      const t = await line([() => streamed([begins(), says('harmless\nmore'), ends(12, reason)])]);
      await assert.rejects(t.ask({ role, tries: 1 }), code('unavailable'));
      assert.deepEqual(t.lines, []);
      assert.equal(t.bill[0].cut, true);
    }
  }
});

test('a provider that never answers: the promise ends in time, the call is stopped, and nobody asks again', async () => {
  const t = await line([silent]);
  const started = performance.now();
  await assert.rejects(t.ask({ role: 'check', onLine: undefined, timeoutMs: 60, tries: 2 }), code('timeout'));
  assert.ok(performance.now() - started < 1500);
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].signal.aborted, true);
});

test('an answer that stalls after a command ends with that command', async () => {
  const t = await line([() => streamed([begins(), says('click 1\n'), silent])]);
  assert.equal(await t.ask({ timeoutMs: 200 }), 'click 1');
  assert.equal(t.bill[0].cut, true);
  assert.equal(t.sent[0].signal.aborted, true);
});

test('a check whose answer breaks is never half read', async () => {
  const t = await line([() => streamed([begins(), says('no payment\n')], 'lost')]);
  await assert.rejects(t.ask({ role: 'check', onLine: undefined, tries: 2 }), code('unavailable'));
  assert.equal(t.sent.length, 2);
});

test('a stopped job ends its question at once', async () => {
  const t = await line([silent]);
  const job = new AbortController();
  const asked = t.ask({ signal: job.signal });
  setTimeout(() => job.abort(), 20);
  await assert.rejects(asked, code('cancelled'));
  assert.equal(t.sent[0].signal.aborted, true);
  await assert.rejects(t.ask({ signal: job.signal }), code('cancelled'));
  assert.equal(t.sent.length, 1);
});

test('the two checks of a press run side by side', async () => {
  const both = gate();
  let open = 0;
  const t = await line([async () => { if (++open === 2) both.open(); await both.wait; return answered('NO'); }]); // answers only once both have asked
  assert.deepEqual(await Promise.all([t.ask({ role: 'check', onLine: undefined }), t.ask({ role: 'second-check', onLine: undefined })]), ['NO', 'NO']);
  assert.deepEqual(t.sent.map((one) => one.body.model).sort(), ['claude-haiku-5-5', 'claude-sonnet-5-6']);
});

test('a used-up account hands the question to another one, and the job stays there', async () => {
  const t = await line([() => refused(429), () => answered('done')], [key, entered('acc_other', 'anthropic')]);
  assert.equal(await t.ask(), 'done');
  await t.ask();
  const [first, second, third] = t.sent.map((one) => one.key);
  assert.notEqual(second, first);
  assert.equal(third, second);
  assert.equal(t.h.accounts.get(first.replace('key-of-', ''))?.state, 'cooling');
  assert.equal(t.used.length, 2, 'the refused try used nothing');
});

test('it goes over once: a third account is not tried', async () => {
  const t = await line([() => refused(429)], [key, entered('acc_b', 'anthropic'), entered('acc_c', 'anthropic')]);
  await assert.rejects(t.ask(), code('rate_limited'));
  assert.equal(new Set(t.sent.map((one) => one.key)).size, 2);
  assert.equal(t.sent.length, 4);
});

test('a refused key is not tried again, nor its twin, and no error shows it', async () => {
  const t = await line([() => refused(401, '{"error":{"message":"bad key key-of-acc_key"}}')], [key, entered('acc_twin', 'anthropic', { secretId: key.secretId, personKey: key.secretId })]);
  await assert.rejects(t.ask(), (error: unknown) => {
    assert.ok(error instanceof WorkforceError);
    assert.doesNotMatch(JSON.stringify([error.message, error.details]), /key-of-/);
    return true;
  });
  assert.equal(t.sent.length, 1);
});

test('credit exhaustion is not a momentary request limit', async () => {
  for (const reply of [() => refused(402), () => refused(400, '{"error":{"message":"Your credit balance is too low"}}')]) {
    const t = await line([reply]);
    await assert.rejects(t.ask(), code('rate_limited'));
    assert.equal(t.sent.length, 1);
  }
});

test('changing or disabling a connection during lookup stops before sending', async () => {
  for (const patch of [{ baseUrl: 'https://other.invalid' }, { enabled: false }, { secretId: 'sec_other' }]) {
    const t = await line([() => answered('done')]);
    Object.assign(t.h.accounts, { apiKey: async () => {
      t.h.accounts.upsert({ ...key, ...patch }, false);
      return 'key-of-acc_key';
    } });
    await assert.rejects(t.ask(), code('conflict'));
    assert.equal(t.sent.length, 0);
    assert.deepEqual([t.bill, t.used], [[], []]);
  }
});

test('the lock on paid use holds at the moment of sending: nothing leaves', async () => {
  const t = await line([() => answered('done')], [account('acc_key', 'anthropic', { secretId: 'sec_x' })]);
  Object.assign(t.h.accounts, { apiKey: async () => { t.h.settings.update({ routing: { allowPaidFallback: false } }); return 'key-of-acc_key'; } }); // switched off after the choice
  await assert.rejects(t.ask(), (error: unknown) => error instanceof WorkforceError && isPaidLock(error));
  assert.equal(t.sent.length, 0);
  assert.deepEqual([t.bill, t.used], [[], []]);
  await assert.rejects(t.ask({ role: 'check' }), /paid use is off in Settings, so this press could not be checked/);
});
