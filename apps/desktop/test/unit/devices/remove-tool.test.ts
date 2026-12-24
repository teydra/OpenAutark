// An agent takes a device out of the company (devices/remove-tool.ts, remove.ts; Stanislaus 23.12.2026: "every user can it. Also
// the AI can do this"): devices.remove by the device's number, whoever it belongs to, a CEO's too; the PC inside a phone's app
// goes with it; a browser or PC without a key loses its access here. Refused: the PC it runs on, a number nobody has or that is
// out already, a device of another company, and anyone but this company's own agent.
// Owns: these assertions. Never: who may remove (company/authority.test.ts) or a real removal (company/removal.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import type { RemovalWays } from '../../../src/runtime/devices/remove.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';

const stubs = { computer: { activity: {} } as unknown as ComputerService, browser: {} as BrowserService, phone: {} as AdbPhone };
const MIRA = { id: 'ag_mira', name: 'Mira' } as Agent;
const device = (id: string, extra: Partial<Device>): Device => ({
  id, name: id, kind: 'pc', role: 'home', fingerprint: id.padEnd(64, '0'), addresses: [], caps: {}, status: 'online', self: false, ...extra,
});
const stan = { user: 1, userName: 'Stan' };
const anna = { user: 2, userName: 'Anna' };
const COMPANY = [
  device('desk', { n: 1, ...anna, self: true }),
  device('tower', { n: 2, ...stan }),
  device('pixel', { n: 3, ...stan, kind: 'phone' }),
  device('linux', { n: 4, ...stan, caps: { onPhone: 'pixel' } }),
  device('claims', { n: 5, ...anna, caps: { onPhone: 'pixel' } }), // another person's PC that says it is inside that phone
  device('old', { n: 6, ...stan, status: 'revoked' }),
  device('tab', { n: 7, ...stan, kind: 'browser' }),
  device('bare', { n: 8, ...stan }),
  device('elsewhere', { name: 'Elsewhere' }), // a PC of another company, linked here: no number
];
const WITHOUT_KEY = ['tab', 'bare'];

function rig() {
  const went: string[] = [];
  const removal: RemovalWays = {
    list: () => COMPANY,
    keyOf: (id) => (WITHOUT_KEY.includes(id) ? undefined : `key of ${id}`),
    everywhere: (key) => { went.push(key); },
    phone: async (id) => { went.push(`token of ${id}`); },
    pc: (id) => { went.push(`link of ${id}`); },
  };
  const tool = deviceTools({ ...stubs, removal }).find((one) => one.name === 'devices.remove')!;
  const services = { org: { get: (id: string) => (id === MIRA.id ? MIRA : undefined) } } as unknown as RuntimeServices;
  const base = { mode: 'general', signal: new AbortController().signal, status: () => undefined };
  const own = { ...base, ...localAgentTurn(services, MIRA, 'run_1'), services } as ToolContext;
  const callers = {
    unverified: { ...base, agent: MIRA, runId: 'run_1', services } as ToolContext,
    linkedPc: { ...own, fromPc: 'Notebook' } as ToolContext,
    otherRun: { ...own, runId: 'run_2' } as ToolContext,
  };
  return { tool, went, callers, run: (n: number, ctx: ToolContext = own) => tool.run({ n }, ctx) as Promise<ToolOutput> };
}
const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const removedOf = (output: ToolOutput) => (output.structured as { removed: string[] }).removed;

test('an agent removes a device by its number, whoever it belongs to: here a CEO\'s PC from a member\'s', async () => {
  const { run, went, tool } = rig();
  const out = await run(2);
  assert.equal(out.isError, undefined, textOf(out));
  assert.deepEqual(removedOf(out), ["tower (2, Stan's)"]);
  assert.deepEqual(went, ['key of tower'], 'everywhere, by its key');
  assert.deepEqual([tool.localAgentOnly, tool.remote], [true, undefined]);
  assert.equal(deviceTools(stubs).some((one) => one.name === 'devices.remove'), false, 'only where the removing is wired');
});

test('with a phone goes the PC inside its app, first, and only one of the phone\'s own person', async () => {
  const { run, went } = rig();
  assert.deepEqual(removedOf(await run(3)), ["linux (4, Stan's)", "pixel (3, Stan's)"]);
  assert.deepEqual(went, ['key of linux', 'key of pixel']);
});

test('a browser and a PC without a key lose their access here', async () => {
  const { run, went } = rig();
  await run(7);
  await run(8);
  assert.deepEqual(went, ['token of tab', 'link of bare']);
});

test('refused: the PC it runs on, a number nobody has, one that is out already; a PC of another company has none', async () => {
  const { run, went } = rig();
  assert.match(textOf(await run(1)), /^desk is the PC I run on, .* Settings › Devices\.$/);
  for (const n of [6, 9]) {
    const out = await run(n);
    assert.equal(out.isError, true);
    assert.match(textOf(out), new RegExp(`^No device of this company has the number ${n} now\\.`));
  }
  assert.equal((await run(undefined as never)).isError, true, 'and nothing without a number either');
  assert.deepEqual(went, []);
});

test('only this company\'s own agent: not an unverified one, a linked PC\'s, or one of another turn', async () => {
  const { run, went, callers } = rig();
  for (const [who, ctx] of Object.entries(callers)) assert.equal(textOf(await run(2, ctx)), 'devices.remove requires a verified agent of this company.', who);
  assert.deepEqual(went, []);
});

test('what the person reads when they are asked first names the device, its number and whose it is', () => {
  const { tool } = rig();
  const says = (n: number) => tool.describe!({ n }, {} as never);
  assert.deepEqual([says(2).summary, says(9).summary], ["Remove tower (2, Stan's) from the company", 'Remove device 9 from the company']);
  assert.equal(says(2).reversible, false);
});
