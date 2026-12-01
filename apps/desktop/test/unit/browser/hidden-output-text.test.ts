import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HiddenFields } from '../../../src/shared/secrets/hidden-fields.ts';
import { PageLog, consoleLines, networkLines } from '../../../src/runtime/browser/devtools.ts';
import type { PageLike } from '../../../src/runtime/browser/page.ts';

test('own console and network mask captured values before cutting an entry, URL, header or body', async () => {
  const hidden = new HiddenFields();
  const values = ['fictional-test-pass +', '731'];
  const emit = new Map<string, (payload: unknown) => void>();
  const log = new PageLog();
  log.attach({ on: (event: string, handler: (payload: unknown) => void) => emit.set(event, handler) } as unknown as PageLike);
  const event = (name: string, data: unknown) => emit.get(name)!(data);
  event('console', { type: () => 'log', text: () => 'x'.repeat(495) + values[0] + ', code=731' });
  event('console', { type: () => 'log', text: () => 'code=731' });
  const url = 'https://shop.example/' + 'x'.repeat(275) + '/' + encodeURIComponent(values[0]);
  const request = { url: () => url, method: () => 'POST' };
  event('request', request);
  event('response', {
    request: () => request, status: () => 200,
    headers: () => ({ 'content-type': 'text/plain', 'etag': 'x'.repeat(195) + values[0] }),
    text: async () => 'x'.repeat(7995) + values[0],
  });
  // An input notification can arrive after a DevTools log event; it still applies to the whole record.
  hidden.learn(values);
  const console = consoleLines(log.console, {}, hidden.redact);
  assert.match(console[0]!, /x\[hidd$/);
  assert.equal(console[1], '[log] code=[hidden field value]');
  assert.match(networkLines(log.network, {}, hidden.redact)[0]!, /\/\[hi\s+\(other,/);
  assert.deepEqual(networkLines(log.network, { urlPattern: 'fictional' }, hidden.redact), []);
  const details = await log.details('r1', hidden.redact);
  assert.equal(details?.headers.etag, 'x'.repeat(195) + '[hidd');
  assert.equal(details?.body, 'x'.repeat(7995) + '[hidd');
  assert.equal(details?.bodyCut, true);
});

test('hidden-value redaction is neutral for short values and fails closed at the memory cap', () => {
  const hidden = new HiddenFields();
  hidden.learn(['731', 'invented pass?!']);
  assert.equal(hidden.redact('731 / invented+pass%3F%21'), '[hidden field value] / [hidden field value]');
  hidden.learn(['x'.repeat(2001)]);
  assert.equal(hidden.redact('other text'), '[hidden field value]');
});
