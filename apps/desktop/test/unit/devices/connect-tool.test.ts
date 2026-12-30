// Linking devices from an agent (devices/connect-tool.ts, list-tool.ts; identity-sync P5): devices.connect exists where
// pairing is wired and asks through the same remote.connect as the window's "Connect to an existing company" – a 9-digit Company ID or
// My ID; a caller that is not this company's own agent in Trust AI mode (here: no verified turn) flags it as an agent's
// request, so it stops at 'confirm' until the person says yes (requests-tool.test.ts has the trusted side); its description
// says what happens in my own words, its refusal reaches the agent as is; devices.list adds the company's ID and
// the meeting server in one word ('error' still retries, so it is 'connecting' with the reason) – and names both, and
// devices.connect, in its description only there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import type { DeviceLink } from '../../../src/runtime/devices/connect-tool.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { RelayState } from '../../../src/shared/model/relay.ts';
import type { RemoteOutgoing } from '../../../src/shared/model/remote.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const stubs = { computer: { activity: {} } as unknown as ComputerService, browser: {} as BrowserService, phone: {} as AdbPhone };

const LINK = `https://openautark.com/pair/#${'A'.repeat(43)}#482913076`;

function rig(relay: RelayState = { status: 'connected', peersOnline: 0, relayed: [] }) {
  const asked: Array<Record<string, unknown>> = [];
  let refuse: Error | undefined;
  let answer: RemoteOutgoing = { id: 'ro_1', typed: '482913076', kind: 'company', company: 'Dojo', deviceId: 'dev_tower0000001', name: 'Tower', fingerprint: 'f'.repeat(64), code: '4821', types: true, status: 'waiting', expiresAt: 1 };
  const link: DeviceLink = {
    remote: {
      ids: () => ({ companyId: '482913076', myId: '123456782' }),
      connect: async (input) => {
        asked.push({ ...input });
        if (refuse) throw refuse;
        return answer;
      },
      invite: async () => { throw new Error('not here'); },
      invites: () => [],
      revokeInvite: () => 0,
      state: () => { throw new Error('not read here'); },
      decide: () => { throw new Error('not decided here'); },
    },
    meeting: { state: () => relay },
  };
  const tools = new Map(deviceTools({ ...stubs, link }).map((tool) => [tool.name, tool]));
  const self = { id: 'dev_self', name: 'Laptop', kind: 'pc', role: 'home', fingerprint: 'a', addresses: [], caps: {}, status: 'online', self: true };
  const ctx = {
    agent: { id: 'ag_1', name: 'Mira' }, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status: () => undefined,
    services: { devices: { self: () => self, list: () => [self], online: () => true, call: async () => undefined } },
  } as unknown as ToolContext;
  return { tools, asked, ctx, refuse: (error: Error) => { refuse = error; }, answer: (next: RemoteOutgoing) => { answer = next; } };
}

test('devices.connect only where pairing is wired; one code; it says what happens next', async () => {
  assert.equal(deviceTools(stubs).some((tool) => tool.name === 'devices.connect'), false, 'not without the pairing flow');
  const { tools, asked, ctx } = rig();
  const tool = tools.get('devices.connect')!;
  assert.ok(tool, 'listed with the device tools');
  assert.equal(tool.remote, undefined, 'it runs on this device');
  const schema = tool.inputSchema as { required: string[]; properties: Record<string, unknown> };
  assert.deepEqual(schema.required, ['code']);
  assert.deepEqual(Object.keys(schema.properties), ['code', 'name']);
  assert.ok(tool.description.length < 650);
  assert.match(tool.description, /^Asks to add this device to a company, by its 9-digit Company ID or a person's My ID\./);
  assert.match(tool.description, /This device then shows four digits; a person there, or their agent in Trust AI mode with devices\.decide, types them and accepts\. With the text of the QR code there are no digits, only the Accept; a join code needs neither\./);
  assert.match(tool.description, /Nobody is needed here, unless the other device runs an older Autark and shows a code of its own: the person here types that one\.$/);
  assert.doesNotMatch(tool.description, /\byou may\b|\ballowed\b|\bonly if\b|\bask before\b/i);
  const out = await tool.run({ code: '482 913 076' }, ctx);
  assert.deepEqual(asked, [{ code: '482 913 076', agent: true }], 'the same remote.connect as the page, flagged as an agent\'s: no verified turn here');
  const result = out.structured as Record<string, string>;
  assert.deepEqual([result.status, result.kind, result.company, result.device, result.code], ['waiting', 'company', 'Dojo', 'Tower', '4821']);
  assert.match(result.next, /^This device asks to join Dojo as a device of a person of that company\. Whoever accepts there types the code 4821: a person of Dojo in Settings › Devices, or their agent in Trust AI mode with devices\.decide\./);
  const held = rig();
  held.answer({ id: 'ro_1', typed: '482913076', kind: 'company', company: 'Dojo', deviceId: 'dev_tower0000001', name: 'Tower', fingerprint: 'f'.repeat(64), code: '', status: 'confirm', expiresAt: 1 });
  const confirm = (await held.tools.get('devices.connect')!.run({ code: '482913076' }, held.ctx)).structured as Record<string, string>;
  assert.match(confirm.next, /^This device would join Dojo as a device of a person of that company\. The person here says yes under “Connect to an existing company” on this device's start screen \(or cancels\); then this device shows a code, and a person there – or their agent in Trust AI mode, with devices\.decide – accepts by typing it\. On a device that is set up already the person enters the code themselves: “\+” in the profile menu, “Connect to an existing company”\.$/);
  const where = (tool.inputSchema as { properties: { code: { description: string } } }).properties.code.description;
  assert.match(where, /My ID in the profile menu, the Company ID in Settings › Team › Add a person; before 0\.3\.77 both in Settings › Devices\.$/, 'and where a person finds each code, now and before');
  assert.equal('code' in confirm, false, 'no code before the yes');
  const link = (await held.tools.get('devices.connect')!.run({ code: LINK }, held.ctx)).structured as Record<string, string>;
  assert.match(link.next, /\(or cancels\); then this device shows a code, and a person there/, 'nothing to type here');
  assert.deepEqual(tool.describe?.({ code: '482 913 076' }, ctx), { summary: 'Ask to join the company of code 482 913 076', resource: '482 913 076', reversible: true, external: true });
});

test('an older device there shows its own code after the plain digits, and the person types it here: the answer says so and names neither a code nor who answered', async () => {
  const { tools, ctx, answer } = rig();
  answer({ id: 'ro_1', typed: '482913076', kind: 'company', deviceId: 'dev_tower0000001', name: '', fingerprint: 'f'.repeat(64), code: '', status: 'waiting', check: { left: 3 }, expiresAt: 1 });
  const result = (await tools.get('devices.connect')!.run({ code: '482913076' }, ctx)).structured as Record<string, string>;
  assert.equal(result.status, 'waiting');
  assert.equal('code' in result, false);
  assert.equal('company' in result, false);
  assert.match(result.next, /^The other device runs an older Autark and shows a 4-digit code\. The person here reads it there and types it in this device's own window/);
  assert.match(result.next, /the link of the QR code or a join code/, 'the way on without a person here');
});

test('without the server: the four digits with what an older device asks for; the QR code, right digits and a join code leave nothing to type', async () => {
  const { tools, ctx, answer } = rig();
  const base: RemoteOutgoing = { id: 'ro_3', typed: '482913076', kind: 'company', deviceId: '', name: '', fingerprint: '', code: '4821', types: true, status: 'waiting', expiresAt: 1 };
  const next = async (more: Partial<RemoteOutgoing>) => {
    answer({ ...base, ...more });
    return ((await tools.get('devices.connect')!.run({ code: '482913076' }, ctx)).structured as Record<string, string>).next!;
  };
  const both = await next({ older: '81274821', check: { left: 3 } });
  assert.match(both, /^This device asks to join that company as a device of a person of that company\. Whoever accepts there types the code 4821: /);
  assert.match(both, /An older Autark there asks for eight digits: 81274821\. If the other device shows a 4-digit code instead \(an older Autark\), the person here types it in this device's own window\./);
  assert.match(await next({ right: true }), /^The digits were typed there and are right\. Now only the Accept is missing: a person of that company in Settings › Devices, or their agent/);
  const qr = await next({ qr: true, code: '', types: undefined });
  assert.match(qr, /with its QR code\. Now only the Accept is missing/);
  assert.doesNotMatch(qr, /types the code/);
  assert.match(await next({ invite: true, code: '', types: undefined }), /^This device joins with the join code: nobody types or accepts anything\./);
});

test('review H1: a My ID request says whose device this becomes, and the tool never says yes', async () => {
  const { tools, ctx, answer } = rig();
  answer({ id: 'ro_2', typed: '123456782', kind: 'personal', person: 'Momo', deviceId: 'dev_tower0000001', name: 'Tower', fingerprint: 'f'.repeat(64), code: '', status: 'confirm', expiresAt: 1 });
  const result = (await tools.get('devices.connect')!.run({ code: '123456782' }, ctx)).structured as Record<string, string>;
  assert.deepEqual([result.status, result.kind, result.person], ['confirm', 'personal', 'Momo']);
  assert.match(result.next, /^This device would join that company as one of Momo's devices\. The person here says yes under “Connect to an existing company”/);
  // DeviceLink.remote is Pick<RemoteService, 'ids' | 'connect' | 'state' | 'decide' | 'invite' | 'invites' | 'revokeInvite'> – no confirm: the tool has no way to say yes for this side.
});

test('2.1.87: a join code given to devices.connect shows in no summary', () => {
  const { tools, ctx } = rig();
  const code = 'AJ1-482913076-' + 'A'.repeat(43);
  const said = tools.get('devices.connect')!.describe?.({ code }, ctx);
  assert.equal(said?.summary, 'Ask to join the company of code AJ1-482913076-…');
  assert.doesNotMatch(JSON.stringify(said), /A{20}/);
});

test('devices.connect passes the refusal through: the agent reads why', async () => {
  const { tools, ctx, refuse } = rig();
  refuse(new WorkforceError('not_found', 'No device of that company is online. Open Autark on one of its devices.'));
  await assert.rejects(tools.get('devices.connect')!.run({ code: '482913076' }, ctx), (error: unknown) => error instanceof WorkforceError && /Open Autark on one of its devices/.test(error.message));
});

test('devices.list: the company ID and the meeting server in one word, no code of this one company as My ID, and its description says so', async () => {
  const read = async (relay: RelayState) => {
    const { tools, ctx } = rig(relay);
    return (await tools.get('devices.list')!.run({}, ctx)).structured as Record<string, unknown>;
  };
  const connected = await read({ status: 'connected', peersOnline: 1, relayed: [] });
  assert.equal(connected.companyId, '482913076');
  assert.doesNotMatch(JSON.stringify(connected), /myId|123456782/, 'a code of this one company is not the person\'s My ID');
  assert.equal(connected.meetingServer, 'connected');
  assert.equal('meetingServerError' in connected, false);
  assert.equal((await read({ status: 'off', peersOnline: 0, relayed: [] })).meetingServer, 'off');
  const failing = await read({ status: 'error', error: 'The meeting server is not reachable (ECONNREFUSED)', peersOnline: 0, relayed: [] });
  assert.deepEqual([failing.meetingServer, failing.meetingServerError], ['connecting', 'The meeting server is not reachable (ECONNREFUSED)']);
  assert.equal((await read({ status: 'connecting', peersOnline: 0, relayed: [] })).meetingServer, 'connecting');
  const { tools } = rig();
  assert.match(tools.get('devices.list')!.description, /The Company ID and the meeting server stand there too\. A person reads their My ID in the profile menu; no tool says it\.$/);
  assert.ok(tools.get('devices.list')!.description.length < 600); // with agentsOff (5addbbbdd) and the link hint
  const plain = new Map(deviceTools(stubs).map((tool) => [tool.name, tool]));
  const { ctx } = rig();
  assert.equal('companyId' in ((await plain.get('devices.list')!.run({}, ctx)).structured as object), false, 'without the pairing flow: nothing claimed');
  assert.doesNotMatch(plain.get('devices.list')!.description, /devices\.connect|Company ID|meeting server/, 'and its description points at nothing missing');
});
