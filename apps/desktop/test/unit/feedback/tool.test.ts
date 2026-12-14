// feedback.report: an agent's words go out only in Trust AI mode, and a failure is said as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { feedbackReport } from '../../../src/runtime/tools/builtin/feedback.ts';

test('sends the text in Trust AI mode; nothing when switched off; says why it did not go', async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-feedback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'feedback'), { recursive: true });
  writeFileSync(path.join(root, 'feedback', 'receiver.json'), JSON.stringify({ project: 'autark-test', apiKey: 'AIza-test' }));
  let security: unknown = { mode: 'trust', trust: {} };
  const services = {
    paths: { resources: root, data: root }, host: { app: { packaged: true, version: '1.0.0' } }, clock: { now: () => 7 },
    secrets: { redact: (text: string) => text.replace('hunter2', '•••') }, security: { current: () => security },
  };
  const bodies: string[] = [];
  let status = 200;
  const tool = feedbackReport((async (_url: string, init: { body: string }) => { bodies.push(init.body); return new Response('{}', { status }); }) as unknown as typeof fetch);
  const call = async (text: string) => JSON.stringify(await tool.run({ text } as never, { services } as never));

  assert.match(await call('The password hunter2 is shown'), /ok\\?":true/);
  assert.match(bodies[0]!, /The password ••• is shown/);
  status = 500;
  assert.match(await call('It broke again'), /Not sent: Firebase answered 500/);
  security = { mode: 'secure' };
  assert.match(await call('It broke'), /nothing goes to the maker/);
  assert.equal(bodies.length, 2);
});
