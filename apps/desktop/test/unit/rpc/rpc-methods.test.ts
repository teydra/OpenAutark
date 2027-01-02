// rpc.methods (Einfach-Runde 2, point 21): every method of the finished table with its statement and its params as the JSON
// Schema the table checks every call with – described once at the registration, no build step reads the contract as text.
// The table refuses what the schema does not take before the guard or the handler runs.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { methodList } from '../../../src/runtime/rpc/handlers/rpc-methods.ts';
import { HandlerTable, checkParams } from '../../../src/runtime/rpc/table.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

test('every method of the table has its params as a schema; the list is the whole table', () => {
  const table = createHandlerTable();
  const { methods } = methodList(table);
  assert.equal(methods.length, table.methods().length);
  for (const method of methods) assert.equal(method.params.type, 'object', method.name);
  const missing = table.methods().filter((name) => table.needOf(name) !== undefined && !table.get(name)?.params);
  assert.deepEqual(missing, [], 'every owner method states its params');
});

test('the table checks params before the handler: an unknown key, a wrong type, a missing required key', async () => {
  const table = new HandlerTable();
  let ran = 0;
  table.add('chats.get', { agent: 'open', params: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } }, () => { ran++; return {} as never; });
  const call = (params: unknown) => Promise.resolve().then(() => table.get('chats.get')!.handler(params as never, { scope: { kind: 'owner', person: true } } as never));
  const refused = async (params: unknown, param: string) => assert.rejects(call(params), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request' && error.details?.param === param);
  await refused({ id: 'ch_1', extra: 1 }, 'params.extra');
  await refused({ id: 5 }, 'id');
  await refused({}, 'id');
  await refused([1], 'params');
  assert.equal(ran, 0, 'nothing refused reached the handler');
  await call({ id: 'ch_1' });
  assert.equal(ran, 1);
  assert.doesNotThrow(() => checkParams({ type: 'object', properties: {} }, { anything: true }), 'a schema without additionalProperties: false stays loose');
});
