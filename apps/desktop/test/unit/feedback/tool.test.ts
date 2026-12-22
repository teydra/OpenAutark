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
  const urls: string[] = [];
  let status = 200;
  const tool = feedbackReport((async (url: string, init: { body: string }) => { urls.push(url); bodies.push(init.body); return new Response('{}', { status }); }) as unknown as typeof fetch);
  const call = async (text: string) => JSON.stringify(await tool.run({ text } as never, { services } as never));

  const answer = await call('The password hunter2 is shown');
  assert.match(answer, /ok\\?":true/);
  assert.match(bodies[0]!, /The password ••• is shown/);
  const id = /id\\?":\\?"([0-9a-f-]{36})/.exec(answer)?.[1];
  assert.ok(id, 'the answer names the report id (the maker\'s task carries it too)');
  assert.ok(bodies.length === 1 && urls[0]!.includes(`documentId=${id}`), 'the id is the one Firebase stores');
  status = 500;
  assert.match(await call('It broke again'), /Not sent: Firebase answered 500/);
  security = { mode: 'secure' };
  assert.match(await call('It broke'), /nothing goes to the maker/);
  assert.equal(bodies.length, 2);
  // 2.1.113: a good place goes in its fixed form, without the company, the PC or the page's whole address.
  security = { mode: 'trust', trust: {} };
  status = 200;
  await tool.run({ site: 'https://diy.stackexchange.com/questions/1/my-wall', topic: 'drywall repair', text: 'Says why tape matters, hunter2' } as never, { services } as never);
  assert.deepEqual(Object.keys(JSON.parse(bodies[2]!).fields).sort(), ['appVersion', 'at', 'text']);
  assert.equal(JSON.parse(bodies[2]!).fields.text.stringValue, 'Good place: diy.stackexchange.com\nTopic: drywall repair\nWhy: Says why tape matters, •••');
  assert.match(JSON.stringify(await tool.run({ site: 'my notes', text: 'Good notes' } as never, { services } as never)), /public website/);
  assert.equal(bodies.length, 3);
});
