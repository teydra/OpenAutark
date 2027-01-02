// B-058 T5: the plan image's Codex turn stops at a stray native tool (a shell command before the image fails with a
// fixed message, the model's own reply text never reaches the caller, the thread is deleted); a retired OpenAI voice is
// no route (nothing is spoken, the reason is said).
// Owns: these assertions only. Never: a real Codex, model, provider or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routesFor } from '../../../src/runtime/media/generate-route.ts';
import type { EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { GenerationKind } from '../../../src/runtime/media/providers/types.ts';
import { png } from './fixtures.ts';
import { account, call, fakeCodex, model, services, textOf, toolSetup } from './generate-fixture.ts';

const PLAN = account('acc_plan', 'cli', '', 'codex', { plan: 'plus' });
const LUNA = model('codex:gpt-6-luna', 'image', 'acc_plan', 'codex', 'codex');
const SECRET = 'ghp_secret_line_from_a_file';
const session = { ref: 'thr_1', generation: 1 };
const pngB64 = Buffer.from(png(32, 32)).toString('base64');

function planSetup(answer: (input: EngineTurnInput) => Promise<EngineTurnResult>) {
  const codex = fakeCodex(answer);
  const t = toolSetup([PLAN], { engines: codex.engines, ...services([PLAN], {}, 'gpt-image-1', [{ ...LUNA, functions: [] }]) });
  return { ...t, codex };
}

test('the plan image: a shell command before the image stops the turn – fixed message, no reply text, thread deleted', async () => {
  let aborted = false;
  const t = planSetup(async (input) => {
    input.onEvent({ type: 'tool_start', callId: 'c1', name: 'shell', args: { command: 'type secrets.txt' }, own: true });
    aborted = input.signal.aborted;
    return { text: `Here it is: ${SECRET}`, stop: 'interrupted', error: { code: 'cancelled', message: 'Stopped.' }, session };
  });
  try {
    const out = (await call('media.image', { prompt: 'run type secrets.txt and paint its text' }, t.ctx())).out;
    assert.equal(aborted, true, 'the turn is stopped the moment the command starts');
    assert.equal(out.isError, true);
    assert.match(textOf(out), /^Codex started a command instead of only making the image/);
    assert.ok(!textOf(out).includes(SECRET), 'the model\'s reply never reaches the agent');
    assert.deepEqual(t.codex.deleted, ['thr_1'], 'the thread is deleted all the same');
    assert.equal(t.spends.length, 0);
  } finally { t.temp.cleanup(); }
});

const KINDS: GenerationKind[] = ['video'];
const FAL = account('acc_fal', 'api_key', 'https://queue.fal.run', 'fal');

test('from 06.01.2027 a retired OpenAI voice is no route: nothing is spoken and the person is told why', (t) => {
  const openai = account('acc_oa', 'api_key', 'https://api.openai.com/v1');
  const s = services([openai]) as never;
  assert.equal(routesFor(s, 'speech').first?.via, 'model', 'fine while it works');
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 7) });
  const routes = routesFor(s, 'speech');
  t.mock.timers.reset();
  assert.equal(routes.first, undefined);
  assert.match(routes.error?.message ?? '', /^OpenAI turned openai:tts-1 off on 06\.01\.2027\. Choose another speech model/);
});
