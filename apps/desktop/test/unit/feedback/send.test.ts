// sendFeedback: plain fields, one new document per report; anything but "stored" throws the real reason. Both pages that
// send must be allowed to reach Firebase (0.3.20–0.3.57: the window's CSP blocked it and nothing ever arrived).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_CSP as WINDOW_CSP } from '../../../src/main/protocols/rules.ts';
import { APP_CSP as PHONE_CSP } from '../../../src/runtime/http/static.ts';
import { IMAGE_MAX, sendFeedback, TEXT_MAX } from '../../../src/shared/feedback.ts';

const TO = { project: 'autark-feedback-7', apiKey: 'AIza-test' };

function recorder(status = 200, body: unknown = {}) {
  const calls: Array<{ url: string; fields: Record<string, Record<string, string>> }> = [];
  const run = async (url: string, init: { body: string }) => {
    calls.push({ url, fields: JSON.parse(init.body).fields });
    return { ok: status < 300, status, json: async () => body };
  };
  return { calls, run };
}

test('a report is one new document of plain fields', async () => {
  const { calls, run } = recorder();
  await sendFeedback(TO, { id: 'r-1', at: 1_700_000_000_000, text: '  It broke  ', image: 'data:image/png;base64,AAAA', appVersion: '1.0.0', device: 'Windows app' }, run);
  const url = new URL(calls[0]!.url);
  assert.equal(url.pathname, '/v1/projects/autark-feedback-7/databases/(default)/documents/feedback');
  assert.equal(url.searchParams.get('documentId'), 'r-1');
  assert.deepEqual(calls[0]!.fields, {
    text: { stringValue: 'It broke' }, at: { integerValue: '1700000000000' }, image: { stringValue: 'data:image/png;base64,AAAA' },
    appVersion: { stringValue: '1.0.0' }, device: { stringValue: 'Windows app' },
  });
});

test('too long is cut, too large a screenshot stays behind, secrets are blacked out', async () => {
  const { calls, run } = recorder();
  await sendFeedback(TO, { id: 'r-2', at: 1, text: 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 ' + 'x'.repeat(TEXT_MAX), image: 'x'.repeat(IMAGE_MAX + 1) }, run);
  assert.ok(calls[0]!.fields.text!.stringValue!.length <= TEXT_MAX);
  assert.ok(!calls[0]!.fields.text!.stringValue!.includes('sk-proj-ABCDEFGHIJ'));
  assert.equal(calls[0]!.fields.image, undefined);
});

test('a refusal throws what Firebase said; a report that is already there counts as sent', async () => {
  const no = recorder(403, { error: { message: 'Missing or insufficient permissions.' } });
  await assert.rejects(sendFeedback(TO, { id: 'r-3', at: 1, text: 'hi' }, no.run), /Firebase answered 403: Missing or insufficient permissions\./);
  await sendFeedback(TO, { id: 'r-3', at: 1, text: 'hi' }, recorder(409).run);
});

/** Whether `csp` lets a page fetch `url` (connect-src, else default-src; 'self' never covers another host). */
function connectAllows(csp: string, url: string): boolean {
  const directives = new Map(csp.split(';').map((part) => part.trim().split(/\s+/)).filter((p) => p[0]).map(([name, ...sources]) => [name!, sources]));
  return (directives.get('connect-src') ?? directives.get('default-src') ?? []).includes(new URL(url).origin);
}

test('the desktop window and the phone page may both reach Firebase', async () => {
  const { calls, run } = recorder();
  await sendFeedback(TO, { id: 'r-4', at: 1, text: 'hi' }, run);
  for (const csp of [WINDOW_CSP, PHONE_CSP]) assert.ok(connectAllows(csp, calls[0]!.url), csp);
  assert.equal(connectAllows("default-src 'self'; connect-src 'self'", calls[0]!.url), false);
});
