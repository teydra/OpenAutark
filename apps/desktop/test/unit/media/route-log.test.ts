// The runtime log names the route of every picture (media/generate-route.ts generateRouted): "image via codex", and
// "… failed" with the code of the miss. Never a prompt or a text.
// Owns: these assertions only. Never: a real Codex, a real model or the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateRouted, routesFor, type RouteServices } from '../../../src/runtime/media/generate-route.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { png } from './fixtures.ts';
import { account, fakeCodex, model, services } from './generate-fixture.ts';

const PLAN = account('acc_plan', 'cli', '', 'codex', { plan: 'plus' });
const LUNA = { ...model('codex:gpt-6-luna', 'image', 'acc_plan', 'codex', 'codex'), functions: [] };
const pngB64 = Buffer.from(png(32, 32)).toString('base64');
const made: EngineTurnResult = { text: 'Here is your image.', stop: 'done', files: [{ name: 'generated-image-1.png', mime: 'image/png', dataBase64: `data:image/png;base64,${pngB64}` }], session: { ref: 'thr_1', generation: 1 } };

function imageServices(answer: Parameters<typeof fakeCodex>[0], logs: Array<{ message: string; data?: Record<string, unknown> }>): RouteServices {
  const codex = fakeCodex(answer);
  return {
    ...services([PLAN], {}, 'gpt-image-1', [LUNA]), engines: codex.engines, paths: { temp: '.' },
    log: { info: (message: string, data?: Record<string, unknown>) => { logs.push({ message, data }); }, warn: () => {}, debug: () => {}, error: () => {} },
  } as unknown as RouteServices;
}

test('a picture says in the log which login made it – and which one failed, with its code only', async () => {
  const ok: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const s = imageServices(async () => made, ok);
  await generateRouted(s, routesFor(s, 'image'), { prompt: 'a red paper boat, secret-word' });
  assert.deepEqual(ok.map((line) => line.message), ['image via codex']);

  const bad: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const failing = imageServices(async () => ({ text: 'Sorry, private detail.', stop: 'error' }) as EngineTurnResult, bad);
  await assert.rejects(generateRouted(failing, routesFor(failing, 'image'), { prompt: 'a red paper boat, secret-word' }));
  assert.equal(bad.length, 1);
  assert.match(bad[0].message, /^image via codex failed \(\w+\)$/);
  assert.equal(typeof bad[0].data?.code, 'string');
  assert.ok(!JSON.stringify(bad).includes('secret-word') && !JSON.stringify(bad).includes('private detail'), 'no prompt, no provider text');
});
