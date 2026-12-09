// The agent and Settings use the same public catalog. Reading it does not need any connector service.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_CATALOG, searchCatalog } from '../../../src/shared/model/apps-catalog.ts';
import { appsTools } from '../../../src/runtime/tools/builtin/apps.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

test('apps.catalog returns the Settings catalog and its same filtered rows', async () => {
  const tool = appsTools.find((tool) => tool.name === 'apps.catalog')!;
  const ctx = {} as ToolContext; // no connector state, credentials or network access
  assert.deepEqual((await tool.run({}, ctx)).structured, APP_CATALOG);
  assert.deepEqual((await tool.run({ query: 'miro boards' }, ctx)).structured, searchCatalog('miro boards'));
  assert.deepEqual((await tool.run({ query: 'nothing by this name' }, ctx)).structured, []);
});
