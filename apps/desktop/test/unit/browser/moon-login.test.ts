// An agent's Moonwalk job that meets a sign-in page, with an invented saved login. No real account, browser or network.
// Owns: that the tab gets the values, and nobody else: no model, report, step, event or log.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { MoonThing, MoonView } from '../../../src/shared/model/moon-call.ts';
import { moonTool } from '../../../src/runtime/browser/moon-tool.ts';
import { Places } from '../../../src/runtime/browser/place.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider } from '../moonwalk/ask-company.ts';
import { cleanupB055, scriptBrowser, textOf, toolCtx } from './b055-fakes.ts';

after(cleanupB055);

const USER = 'mara.lind';
const PASSWORD = 'geheim!7k';
const url = 'https://shop.test/login';
const thing = (n: number, i: number, kind: string, name: string, state = ''): MoonThing => ({ n, i, kind, state, name, what: name, to: '' });
const base = { focus: null, ask: false, dialog: null, pending: false };
const signIn: MoonView = {
  ...base, id: 1, head: 'PAGE "Sign in" shop.test/login', raw: url, url,
  lines: ['# Sign in', '[100 field User name ""]', '[101 field Password empty, secret]', '[102 Sign in]'],
  things: [thing(100, 0, 'field', 'User name', '""'), thing(101, 1, 'field', 'Password', 'empty, secret'), thing(102, 2, '', 'Sign in')],
};
const orders: MoonView = { ...base, id: 2, head: 'PAGE "Orders" shop.test/orders', raw: 'https://shop.test/orders', url: 'https://shop.test/orders', lines: ['3 orders are open'], things: [] };

async function signInJob(source: string) {
  const steps: { do: string; n?: number; text?: string; host?: string }[] = [];
  let inside = false;
  const t = toolCtx({ side: async ({ moon }) => {
    const { call } = moon!;
    if (call.op === 'do') {
      steps.push(call.step);
      if (call.step.do === 'press' && call.step.n === 102) inside = true;
    }
    const view = inside ? orders : signIn;
    return { ok: true, tab: 'web-1', moon: ['look', 'go', 'settle'].includes(call.op) ? { view, changed: true } : {} };
  } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const group = { id: 'g1', label: 'Shop', kind: 'login' };
  const used: string[] = [];
  Object.assign(h.services, {
    host: t.services.host,
    secrets: {
      redact: (s: string) => s, // the vault's own masking is left out: the job itself has to keep the values back
      groups: () => [{ ...group, source, createdAt: 1 }],
      list: () => [
        { id: 'u1', label: 'Shop', kind: 'text', field: 'username', group, createdAt: 1 },
        { id: 'p1', label: 'Shop', kind: 'password', field: 'password', group, createdAt: 1 },
      ],
      use: async (id: string, _agent: string, host?: string) => { used.push(`${id} ${host}`); return id === 'u1' ? USER : PASSWORD; },
    },
  });
  const told: string[] = [];
  const ctx = { ...t.ctx, services: h.services, status: (note: string) => { told.push(note); }, doing: (line: string | undefined) => { told.push(line ?? ''); } };
  const mock = provider(() => answered(inside ? '= "Three orders." "3 orders are open"' : 'x "needs a login"'));
  const out = await moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause })
    .run({ job: 'How many orders are open?', url, where: 'chat', tab: 'web-1' }, ctx);
  const seen = JSON.stringify([mock.sent.map((s) => s.body), out, told, h.events]);
  return { steps, used, seen, report: textOf(out) };
}

test('it signs in with the login saved for the site, and only the tab gets the values', async () => {
  const { steps, used, seen, report } = await signInJob('https://shop.test');
  assert.deepEqual(steps.map((s) => [s.do, s.n]), [['type', 100], ['secret', 101], ['press', 102]]);
  assert.equal(steps[0]!.text, USER);
  assert.equal(steps[1]!.text, PASSWORD);
  assert.equal(steps[1]!.host, 'shop.test', 'the tab checks the site again as it writes');
  assert.deepEqual(used.sort(), ['p1 shop.test', 'u1 shop.test']);
  assert.match(report, /Three orders/);
  assert.ok(!seen.includes(PASSWORD), 'the password went somewhere else');
  assert.ok(!seen.includes(USER), 'the user name went somewhere else');
});

test('a login saved for another site is neither read nor written', async () => {
  const { steps, used, seen } = await signInJob('https://bank.test');
  assert.deepEqual(steps, []);
  assert.deepEqual(used, []);
  assert.ok(!seen.includes(PASSWORD) && !seen.includes('@shop'));
});
