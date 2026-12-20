import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register, speechTag } from '../../../src/runtime/rpc/handlers/system.ts';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

// CEO 20.12.2026: no language setting – the Bubble hears in this PC's display language (AUTARK_SYSTEM_LANGUAGE).
const table = new HandlerTable();
register(table);
const entry = table.get('todos.speechLanguage')!;
const device: ClientScope = { kind: 'device', deviceId: 'dev_test', secure: true };
const project = async (display: string) => {
  const before = process.env.AUTARK_SYSTEM_LANGUAGE;
  process.env.AUTARK_SYSTEM_LANGUAGE = display;
  try {
    return await entry.handler(undefined, {
      scope: device,
      services: { settings: { get: () => ({ profile: { name: 'Example' }, unrelated: 'not for the Bubble' }) } } as unknown as RuntimeServices,
      extras: {} as HandlerContext['extras'],
      topics: new Set(),
      signal: new AbortController().signal,
    });
  } finally {
    if (before === undefined) delete process.env.AUTARK_SYSTEM_LANGUAGE; else process.env.AUTARK_SYSTEM_LANGUAGE = before;
  }
};

test('the To-do Bubble gets only the base tag of this PC\'s display language', async () => {
  assert.deepEqual(await project('de_AT'), { language: 'de-AT' });
  assert.deepEqual(await project('en'), { language: 'en' });
  assert.deepEqual(await project('en-US-x-example'), { language: 'en-US' });
});
test('a missing or invalid locale requests the phone default', () => {
  for (const bad of ['und', 'de--AT', 'de/AT', ' ', 'en-' + 'q'.repeat(70), undefined, {}]) {
    assert.equal(speechTag(bad), null, String(bad));
  }
});
test('the narrow endpoint keeps the To-do capability and is closed to other callers', () => {
  assert.equal(scopeDenial(entry.rule, device), undefined);
  assert.equal(scopeDenial(entry.rule, { kind: 'owner', person: true }), undefined);
  assert.equal(scopeDenial(entry.rule, { kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', role: 'ceo' }), 'scope');
});
