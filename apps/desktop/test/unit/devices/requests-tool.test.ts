// Trust AI mode accepts joins too (CEO 21.12.2026, 2.1.82 – "generell soll die KI mit Trust AI-Modus doch jede solche Sache
// tun können"; devices/requests-tool.ts, connect-tool.ts): devices.requests lists the devices asking to join – here or on
// another device (`via`) – with whom they join as and their end, never their code; devices.decide accepts with the code the
// joining device shows, handed as it is to the device that holds the request, which compares it and counts wrong ones (a missing code is no try), as the window's Accept does
// (`as`, the ticked "Replace", an account phone or PC for this company only), says it is an agent's (`byAgent`) so a holder in
// Secure mode refuses it – also from a linked PC –, and refuses a code that differs, Secure mode (in my own words) and
// anyone but this company's own agent. devices.connect from this company's own agent in Trust AI mode asks as the window
// does – the profile name, no stop at 'confirm' –; anyone else's still waits for the person's yes.
// Owns: these assertions only. Never: a real pairing exchange or a real company folder outside a temp dir.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import type { DeviceLink } from '../../../src/runtime/devices/connect-tool.ts';
import { codeNeededText, decideText } from '../../../src/runtime/devices/requests-tool.ts';
import { secureHolderText } from '../../../src/runtime/remote/request-limits.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { olderHolderText, type RemoteIncoming, type RemoteOutgoing, type RemoteState } from '../../../src/shared/model/remote.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { World, acceptOn, settle } from '../company/rig.ts';

const stubs = { computer: { activity: {} } as unknown as ComputerService, browser: {} as BrowserService, phone: {} as AdbPhone };
const MIRA = { id: 'ag_mira', name: 'Mira' } as Agent;
const ENDS = Date.UTC(2026, 11, 21, 16, 30);
/** Request ids as the holder makes them (rr_ and 16 hex digits). */
const rid = (n: number): string => `rr_${n.toString(16).padStart(16, '0')}`;
const ID = { note: rid(0xa1), phone: rid(0xa2), again: rid(0xa3), mine: rid(0xa7), gone: rid(0xa8), old: rid(0xaa) };

/** The CEO's notebook, asking with the Company ID as the CEO (who is in the company already). */
const NOTEBOOK: RemoteIncoming = {
  id: ID.note, kind: 'company', deviceKind: 'pc', deviceId: 'dev_note', name: 'Notebook', fingerprint: 'f'.repeat(64), types: true,
  expiresAt: ENDS, proposedName: 'Stanislaus', user: { n: 1, name: 'Stanislaus' }, as: '1:Stanislaus',
};
/** Lena's phone asking with her My ID; the request waits on the Tower (a row held elsewhere carries no `replaces`, remote/shown.ts). */
const PHONE: RemoteIncoming = {
  id: ID.phone, kind: 'personal', deviceKind: 'phone', deviceId: 'dev_pix', name: 'Pixel', fingerprint: 'e'.repeat(64), types: true, digits: 8,
  expiresAt: ENDS, user: { n: 2, name: 'Lena' }, as: '2:', via: { deviceId: 'dev_tower', name: 'Tower' },
};
/** The same phone pairing again on this PC: Accept ends its older row, as the window's ticked box. */
const AGAIN: RemoteIncoming = { ...PHONE, id: ID.again, via: undefined, replaces: [{ id: 'dev_pix_old', name: 'Pixel' }] };
const WAITING: RemoteOutgoing = { id: 'ro_1', typed: '482913076', kind: 'company', company: 'Dojo', myName: 'Mia', deviceId: 'dev_tower', name: 'Tower', fingerprint: 'f'.repeat(64), code: '4821', types: true, status: 'waiting', expiresAt: ENDS };

/** PR 911's join codes play no part here (devices.invite has its own test). */
const NO_INVITES = {
  invite: async () => { throw new Error('no join codes here'); },
  invites: () => [],
  revokeInvite: () => 0,
} satisfies Pick<DeviceLink['remote'], 'invite' | 'invites' | 'revokeInvite'>;

function rig(opts: { mode?: 'trust' | 'secure'; rows?: RemoteIncoming[]; answer?: RemoteOutgoing; remote?: Omit<DeviceLink['remote'], 'invite' | 'invites' | 'revokeInvite'> } = {}) {
  const decided: Array<[string, boolean, Record<string, unknown>]> = [];
  const asked: Array<Record<string, unknown>> = [];
  const link: DeviceLink = opts.remote ? { remote: ('invite' in opts.remote ? opts.remote : { ...NO_INVITES, ...opts.remote }) as DeviceLink['remote'], meeting: { state: () => ({ status: 'connected', peersOnline: 0, relayed: [] }) } } : {
    remote: {
      ids: () => ({ companyId: '482913076' }),
      connect: async (input) => { asked.push({ ...input }); return opts.answer ?? WAITING; },
      state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: opts.rows ?? [NOTEBOOK, PHONE] }) as RemoteState,
      decide: (id, accept, naming) => { decided.push([id, accept, { ...naming }]); },
      ...NO_INVITES,
    },
    meeting: { state: () => ({ status: 'connected', peersOnline: 0, relayed: [] }) },
  };
  const tools = new Map(deviceTools({ ...stubs, link }).map((tool) => [tool.name, tool]));
  const services = {
    org: { get: (id: string) => (id === MIRA.id ? MIRA : undefined) },
    security: { current: () => ({ mode: opts.mode ?? 'trust' }) },
    settings: { get: () => ({ profile: { name: 'Mia' } }) },
    host: { app: { dataDir: path.join(os.tmpdir(), 'wf-no-such-company'), companies: { first: path.join(os.tmpdir(), 'wf-no-such-company'), dir: path.join(os.tmpdir(), 'wf-no-such-companies') } } },
  } as unknown as RuntimeServices;
  const base = { mode: 'general', signal: new AbortController().signal, status: () => undefined };
  const own = { ...base, ...localAgentTurn(services, MIRA, 'run_1'), services } as ToolContext;
  const callers = {
    own,
    unverified: { ...base, agent: MIRA, runId: 'run_1', services } as ToolContext,
    linkedPc: { ...own, fromPc: 'Notebook' } as ToolContext,
    otherRun: { ...own, runId: 'run_2' } as ToolContext,
  };
  const run = (name: string, args: Record<string, unknown>, ctx: ToolContext = own) => tools.get(name)!.run(args, ctx) as Promise<ToolOutput>;
  return { tools, decided, asked, callers, run };
}

const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

test('devices.requests: who asks, as whom and its end – here and on another device – never its code, and per mode what happens next', async () => {
  const { tools, run } = rig({ rows: [NOTEBOOK, PHONE, AGAIN] });
  const list = tools.get('devices.requests')!;
  assert.equal(list.localAgentOnly, true);
  assert.equal(list.remote, undefined, 'it runs on this device');
  const out = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>>; note: string };
  assert.deepEqual(out.waiting, [
    { id: ID.note, device: 'Notebook', deviceKind: 'pc', joinsAs: "Stanislaus's device – Stanislaus is in this company already, so it opens what Stanislaus can", endsAt: '2026-12-21T16:30:00.000Z' },
    { id: ID.phone, device: 'Pixel', deviceKind: 'phone', joinsAs: "Lena's device", endsAt: '2026-12-21T16:30:00.000Z', waitsOn: 'Tower' },
    { id: ID.again, device: 'Pixel', deviceKind: 'phone', joinsAs: "Lena's device", endsAt: '2026-12-21T16:30:00.000Z', replacesOlder: 1 },
  ], 'the code comes from the joining side');
  assert.equal(out.note, 'devices.decide accepts one with the code its device shows – the person reads it there, or the agent that ran devices.connect on that device has it – or declines it.');
  const secure = (await rig({ mode: 'secure' }).run('devices.requests', {})).structured as { note: string };
  assert.equal(secure.note, 'In Secure mode Mia accepts in Settings › Devices; I tell them which device asks.');
  const none = (await rig({ rows: [] }).run('devices.requests', {})).structured as { waiting: unknown[]; note: string };
  assert.deepEqual([none.waiting, none.note], [[], 'No device asks to join right now.']);
});

test('both tools say that digits in a name are never the code', () => {
  const { tools } = rig();
  for (const name of ['devices.requests', 'devices.decide']) {
    assert.match(tools.get(name)!.description, /digits in a device's or person's name are never the code/, name);
  }
});

test('devices.requests: this device\'s own request after typed digits waits for its person\'s code, and says how many tries are left', async () => {
  const { kind: _kind, company: _company, code: _code, ...asked } = WAITING;
  const { run } = rig({ remote: {
    ids: () => ({}), connect: async () => WAITING, decide: () => undefined,
    state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: false }, incoming: [], outgoing: { ...asked, name: '', check: { left: 1 } } }) as unknown as RemoteState,
  } });
  const { mine } = (await run('devices.requests', {})).structured as { mine: Record<string, unknown> };
  assert.equal(mine.waitsForCode, 'the person types the code the other device shows, in this device\'s own window (1 try left)');
  assert.equal('code' in mine, false);
  assert.equal('company' in mine, false);
});

test('a Trust agent accepts with the code the joining device shows: the window\'s Accept, `as` and all, said to be an agent\'s', async () => {
  const { decided, run } = rig();
  const out = await run('devices.decide', { id: ID.note, accept: true, code: '48 21' });
  assert.equal(out.isError, undefined, textOf(out));
  assert.deepEqual(decided, [[ID.note, true, { as: '1:Stanislaus', code: '48 21', byAgent: true }]], 'the row\'s own `as`: a name changed meanwhile is refused by the service');
  const result = out.structured as Record<string, string>;
  assert.equal(result.accepted, 'Notebook');
  assert.match(result.joinsAs, /^Stanislaus's device/);
  assert.equal(result.next, 'I hand Notebook the company\'s key when it asks next; devices.list shows it once it has joined.');
});

test('a request held on another device is decided there; a phone pairing again ends its older rows as the ticked box does', async () => {
  const held = rig();
  const there = await held.run('devices.decide', { id: ID.phone, accept: true, code: '0937 1652' });
  assert.deepEqual(held.decided, [[ID.phone, true, { as: '2:', code: '0937 1652', byAgent: true }]]);
  assert.equal((there.structured as Record<string, string>).next, 'Tower holds the request and hands Pixel the company\'s key when it asks next; devices.list shows it once it has joined. If the last 4 digits were wrong, retry the whole code only if devices.requests shows the request again with wrongCodeTriesLeft.');
  const ticked = rig({ rows: [AGAIN] });
  const out = await ticked.run('devices.decide', { id: ID.again, accept: true, code: '0937' });
  assert.deepEqual(ticked.decided, [[ID.again, true, { as: '2:', replace: true, code: '0937', byAgent: true }]]);
  assert.equal((out.structured as Record<string, unknown>).replacedOlder, 1);
  const kept = rig({ rows: [AGAIN] });
  await kept.run('devices.decide', { id: ID.again, accept: true, code: '0937', replace: false });
  assert.deepEqual(kept.decided, [[ID.again, true, { as: '2:', code: '0937', byAgent: true }]], 'replace: false keeps them');
});

test('a retry keeps older phones unless asked to remove them; a final try promises no retry', async () => {
  for (const left of [2, 1]) {
    const retry = rig({ rows: [{ ...AGAIN, left }] });
    const answer = await retry.run('devices.decide', { id: ID.again, accept: true, code: '0937 1652' });
    assert.deepEqual(retry.decided, [[ID.again, true, { as: '2:', code: '0937 1652', byAgent: true }]]);
    assert.equal((answer.structured as Record<string, string>).next.includes('wrongCodeTriesLeft'), left > 1);
    const remove = rig({ rows: [{ ...AGAIN, left }] });
    await remove.run('devices.decide', { id: ID.again, accept: true, code: '0937 1652', replace: true });
    assert.deepEqual(remove.decided, [[ID.again, true, { as: '2:', replace: true, code: '0937 1652', byAgent: true }]]);
  }
});

test('an Accept without a code asks nobody and is no try; what the holder refuses comes back in its own words; Decline needs no code', async () => {
  const { decided, run } = rig();
  for (const code of [undefined, '', ' - ', 'abcd']) {
    const out = await run('devices.decide', { id: ID.note, accept: true, ...(code === undefined ? {} : { code }) });
    assert.equal(out.isError, true, String(code));
    assert.equal(textOf(out), codeNeededText('Notebook'), String(code));
  }
  assert.match(codeNeededText('Notebook'), /^Accept needs the code Notebook shows \(4 or 8 digits\), as code .* this counts as no wrong try\.$/);
  const gone = await run('devices.decide', { id: ID.gone, accept: true, code: '4821' });
  assert.match(textOf(gone), new RegExp(`No device asks to join with the id ${ID.gone} any more`));
  assert.deepEqual(decided, []);
  const declined = await run('devices.decide', { id: ID.phone, accept: false });
  assert.equal(declined.isError, undefined);
  assert.deepEqual(decided, [[ID.phone, false, {}]], 'a decline says nothing of an agent: a holder of any age takes it');
  const refusing = (error: Error) => rig({ remote: {
    ids: () => ({ companyId: '482913076' }), connect: async () => WAITING,
    state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [NOTEBOOK] }) as RemoteState,
    decide: async () => { throw error; },
  } });
  for (const code of ['forbidden', 'bad_request', 'conflict'] as const) {
    const out = await refusing(new WorkforceError(code, 'That is not the code Notebook shows. 2 tries left.')).run('devices.decide', { id: ID.note, accept: true, code: '1111' });
    assert.deepEqual([out.isError, textOf(out)], [true, 'That is not the code Notebook shows. 2 tries left.'], code);
  }
  await assert.rejects(refusing(new Error('Tower is offline.')).run('devices.decide', { id: ID.note, accept: true, code: '1111' }), /Tower is offline/, 'nothing is known of the request then');
});
test('over the real requests of two devices: the code the joining device shows accepts it, as the window\'s Accept does', async () => {
  const world = new World({ realNumbers: true });
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812', { trustAi: () => true });
  await settle();
  const delta = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  const asking = await world.ask(delta, alpha.company.ids().myId!);
  assert.match(asking.code ?? '', /^\d{8}$/, 'the joining device shows its code');
  const { run } = rig({ remote: alpha.remote });
  const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
  assert.equal(listed.waiting.length, 1);
  assert.equal('code' in listed.waiting[0]!, false);
  const id = String(listed.waiting[0]!.id);
  assert.match(id, /^rr_[0-9a-f]{16}$/, 'the id shape the tests use');
  const other = `${(Number(asking.code![0]) + 1) % 10}${asking.code!.slice(1)}`;
  const wrong = await run('devices.decide', { id, accept: true, code: other });
  assert.equal(textOf(wrong), 'That is not the code Delta shows. 2 tries left.');
  const short = await run('devices.decide', { id, accept: true, code: asking.code!.slice(0, 5) });
  assert.equal(textOf(short), 'Delta shows 8 digits. Type all of them.', 'no try');
  assert.equal(alpha.remote.state().incoming.length, 1, 'a wrong code leaves the request waiting');
  const left = async () => ((await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> }).waiting.map((row) => [row.id, row.wrongCodeTriesLeft]);
  assert.deepEqual(await left(), [[id, 2]]);
  await run('devices.decide', { id, accept: true, code: `${asking.code!.slice(0, 4)}${(Number(asking.code![4]) + 1) % 10}${asking.code!.slice(5)}` });
  await settle(20);
  assert.deepEqual(await left(), [[id, 1]], 'the last four were wrong: it is listed again');
  const ok = await run('devices.decide', { id, accept: true, code: asking.code });
  assert.equal(ok.isError, undefined, textOf(ok));
  await settle(20);
  assert.equal(delta.remote.state().outgoing?.status, 'accepted', 'Delta joined');
  const echo = await world.add('Echo', 'http://10.0.0.5:47812', { setUp: false });
  const again = await world.ask(echo, alpha.company.ids().myId!);
  const next = alpha.remote.state().incoming[0]!.id;
  const wrongs = [1, 2, 3].map((n) => `${(Number(again.code![0]) + n) % 10}${again.code!.slice(1)}`);
  const said: string[] = [];
  for (const code of wrongs) said.push(textOf(await run('devices.decide', { id: next, accept: true, code })));
  assert.deepEqual(said, ['That is not the code Echo shows. 2 tries left.', 'That is not the code Echo shows. 1 try left.', 'That was the third wrong code, so Echo was declined. Ask again there.']);
  assert.match(textOf(await run('devices.decide', { id: next, accept: true, code: again.code })), /^No device asks to join with the id/, 'the right one comes too late');
});

test('Secure mode on the PC that holds the request: an agent of a linked PC in Trust AI mode accepts nothing there; once it is in Trust AI mode, it does (review 3)', async () => {
  const world = new World({ realNumbers: true });
  let alphaTrusts = false; // Alpha holds the request and is in Secure mode
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812', { trustAi: () => alphaTrusts });
  await settle();
  const beta = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(beta, alpha.company.ids().myId!);
  await acceptOn(alpha, alpha.remote.state().incoming[0]!.id); // the person's Accept on Alpha: Beta is a PC of the company
  await settle(20);
  assert.ok(alpha.mesh.online(beta.identity.deviceId), 'Beta is linked');
  beta.findable = false; // only Alpha holds requests; Beta sees them through the link
  beta.remote.refresh();
  const delta = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  const asking = await world.ask(delta, alpha.company.ids().myId!);
  await settle();
  const onAlpha = alpha.remote.state().incoming[0]!;
  const { run } = rig({ remote: beta.remote }); // Beta's own agent, Beta in Trust AI mode
  const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
  assert.deepEqual(listed.waiting.map((row) => [row.id, row.waitsOn]), [[onAlpha.id, 'Alpha']]);
  const refused = await run('devices.decide', { id: onAlpha.id, accept: true, code: asking.code });
  assert.equal(refused.isError, true);
  assert.equal(textOf(refused), secureHolderText('Alpha'));
  await settle(20);
  assert.deepEqual(alpha.remote.state().incoming.map((row) => row.id), [onAlpha.id], 'the request still waits on Alpha');
  assert.equal(delta.remote.state().outgoing?.status, 'waiting', 'Delta has not joined');
  alphaTrusts = true; // Alpha switched to Trust AI mode
  const ok = await run('devices.decide', { id: onAlpha.id, accept: true, code: asking.code });
  assert.equal(ok.isError, undefined, textOf(ok));
  assert.match((ok.structured as Record<string, string>).next, /^Alpha holds the request and hands Delta/);
  await settle(20);
  assert.equal(delta.remote.state().outgoing?.status, 'accepted', 'Delta joined');
});

test('a holder with an older Autark takes no typed code: refused with where to accept, and a decline still goes through', async () => {
  const old: RemoteIncoming = { ...PHONE, id: ID.old };
  const decided: Array<[string, boolean]> = [];
  const { run } = rig({ remote: {
    ids: () => ({ companyId: '482913076' }),
    connect: async () => WAITING,
    state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [old] }) as RemoteState,
    decide: async (id, accept) => { // as remote/shown.ts answers for such a row
      if (accept) throw new WorkforceError('conflict', olderHolderText('Tower'));
      decided.push([id, accept]);
    },
  } });
  const out = await run('devices.decide', { id: ID.old, accept: true, code: '0937' });
  assert.equal(out.isError, true);
  assert.equal(textOf(out), 'Accept it on Tower, or update Tower.');
  assert.deepEqual(decided, []);
  assert.equal((await run('devices.decide', { id: ID.old, accept: false })).isError, undefined);
  assert.deepEqual(decided, [[ID.old, false]]);
});
test('Secure mode: devices.decide is the person\'s own step, said in my own words; nothing is decided', async () => {
  const { decided, run } = rig({ mode: 'secure' });
  for (const accept of [true, false]) {
    const out = await run('devices.decide', { id: ID.note, accept, code: '4821' });
    assert.equal(out.isError, true);
    assert.equal(textOf(out), decideText('Mia'));
  }
  assert.deepEqual(decided, []);
  assert.match(decideText('Mia'), /This PC is in Secure mode, so accepting or declining it is Mia's own step here: they type the code it shows in Settings › Devices\./);
});

test('only this company\'s own agent lists or decides: an unverified caller, a linked PC\'s agent or another run is refused', async () => {
  const { tools, decided, callers, run } = rig();
  for (const name of ['devices.requests', 'devices.decide']) assert.equal(tools.get(name)!.localAgentOnly, true, `${name}: the registry refuses a guest before it runs`);
  for (const caller of [callers.unverified, callers.linkedPc, callers.otherRun]) {
    for (const name of ['devices.requests', 'devices.decide']) {
      const out = await run(name, { id: ID.note, accept: true, code: '4821' }, caller);
      assert.equal(out.isError, true, name);
      assert.match(textOf(out), /requires a verified agent of this company/);
    }
  }
  assert.deepEqual(decided, []);
});

test('a device of the person is accepted for this company only: they add their other companies on the device itself', async () => {
  const mine: RemoteIncoming = { ...PHONE, id: ID.mine, user: { n: 1, name: 'Mia' }, as: '1:', account: true, via: undefined, replaces: undefined };
  const { decided, run } = rig({ rows: [mine] });
  const out = await run('devices.decide', { id: ID.mine, accept: true, code: '0937' });
  assert.deepEqual(decided, [[ID.mine, true, { as: '1:', code: '0937', byAgent: true }]]);
  assert.match((out.structured as Record<string, string>).only, /^this company: the person adds their other companies on the device itself/);
  const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
  assert.equal(listed.waiting[0]!.account, true);
});

test('devices.connect from this company\'s own agent in Trust AI mode asks as the window does: the profile name, no stop at confirm', async () => {
  const trusted = rig();
  const out = await trusted.run('devices.connect', { code: '482 913 076' });
  assert.deepEqual(trusted.asked, [{ code: '482 913 076', name: 'Mia' }], 'no agent flag: this device shows its code at once');
  const result = out.structured as Record<string, string>;
  assert.deepEqual([result.status, result.code, result.joinsAs], ['waiting', '4821', 'Mia']);
  assert.equal(result.next, 'This device asks to join Dojo as a device of Mia. Whoever accepts there types the code 4821: a person of Dojo in Settings › Devices, or their agent in Trust AI mode with devices.decide. devices.requests shows how it stands.');
  const named = rig();
  await named.run('devices.connect', { code: '482913076', name: ' Stanislaus ' });
  assert.deepEqual(named.asked, [{ code: '482913076', name: 'Stanislaus' }]);
});

test('devices.connect from anyone else, or in Secure mode at run level (through the registry the Secure gate refuses first, with connectText), still waits for the person\'s yes', async () => {
  const confirm: RemoteOutgoing = { ...WAITING, code: '', status: 'confirm' };
  const secure = rig({ mode: 'secure', answer: confirm });
  const out = await secure.run('devices.connect', { code: '482913076' });
  assert.deepEqual(secure.asked, [{ code: '482913076', name: 'Mia', agent: true }]);
  assert.match((out.structured as Record<string, string>).next, /^This device would join Dojo as a device of Mia\. The person here says yes under “Connect to an existing company” on this device's start screen \(or cancels\)/);
  assert.equal('code' in (out.structured as object), false);
  for (const caller of ['unverified', 'linkedPc', 'otherRun'] as const) {
    const other = rig({ answer: confirm });
    await other.run('devices.connect', { code: '482913076' }, other.callers[caller]);
    assert.deepEqual(other.asked, [{ code: '482913076', name: 'Mia', agent: true }], caller);
  }
});
