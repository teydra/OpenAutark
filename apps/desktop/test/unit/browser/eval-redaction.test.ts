import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HiddenFields } from '../../../src/shared/secrets/hidden-fields.ts';
import { evaluate as ownEval } from '../../../src/runtime/browser/inspect.ts';
import { evaluate as sideEval } from '../../../src/main/side-driver/read.ts';

const card = '4242424242424242'; // synthetic payment test number
const invalid = '4242424242424243';
const expected = `[hidden field value] ${invalid}`;

test('eval uses the extract hidden-field mask in both browser hosts, before clipping', async () => {
  const hidden = new HiddenFields();
  let refreshes = 0;
  const refresh = async () => { refreshes++; hidden.learn([card]); };
  const page = { url: () => 'https://example.test/', evaluate: async (expression: string) => { assert.equal(expression, 'unchanged'); return `${card} ${invalid}`; } };
  const browser = { tabOf: async () => ({ page, tab: 't1', session: { hidden } }), refreshHidden: refresh };
  const own = await ownEval(browser as never, 'agent', { expression: 'unchanged' });
  assert.equal(own.text, expected);
  assert.equal(refreshes, 2);
  const sideHidden = new HiddenFields();
  let sideRefreshes = 0;
  const side = { hidden: sideHidden, refreshHidden: async () => { sideRefreshes++; sideHidden.learn([card]); }, cdp: { send: async (method: string, args: { expression?: string }) => { if (method === 'Runtime.evaluate') { assert.equal(args.expression, 'unchanged'); return { result: { value: `${card} ${invalid}` } }; } return {}; } } };
  assert.equal(await sideEval(side as never, 'unchanged'), JSON.stringify(expected));
  assert.equal(sideRefreshes, 2);
});

test('eval errors mask learned values before error clipping', async () => {
  const card = '4242424242424242';
  const hidden = new HiddenFields(); hidden.learn([card]);
  const page = { url: () => 'https://example.test/', evaluate: async () => { throw new Error('x'.repeat(295) + card); } };
  const browser = { tabOf: async () => ({ page, tab: 't1', session: { hidden } }), refreshHidden: async () => {} };
  const own = await ownEval(browser as never, 'agent', { expression: 'throw' });
  assert.ok(!own.text.includes(card));
  assert.ok(!own.text.includes('4242')); 
  const side = { hidden, refreshHidden: async () => {}, cdp: { send: async (method: string) => method === 'Runtime.evaluate' ? { exceptionDetails: { text: card } } : {} } };
  await assert.rejects(sideEval(side as never, 'throw'), /\[hidden field value\]/);
});

