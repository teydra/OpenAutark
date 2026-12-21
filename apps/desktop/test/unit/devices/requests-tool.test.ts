// Trust AI mode accepts joins too (CEO 21.12.2026, 2.1.82 – "generell soll die KI mit Trust AI-Modus doch jede solche Sache
// tun können"; devices/requests-tool.ts, connect-tool.ts): devices.requests lists the devices asking to join – here or on
// another device (`via`) – with whom they join as and their end, never their code; devices.decide accepts with the code the
// joining device shows (the third wrong one declines), as the window's Accept does (`as`, the ticked "Replace", an account phone for this company only), and
// refuses a code that differs, Secure mode (in my own words) and anyone but this company's own agent. devices.connect from
// this company's own agent in Trust AI mode asks as the window does – the profile name, no stop at 'confirm' –; anyone
// else's still waits for the person's yes.
// Owns: these assertions only. Never: a real pairing exchange or a real company folder outside a temp dir.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import type { DeviceLink } from '../../../src/runtime/devices/connect-tool.ts';
import { decideText } from '../../../src/runtime/devices/requests-tool.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { AdbPhone } from '../../../src/runtime/phone/adb.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { RemoteIncoming, RemoteOutgoing, RemoteState } from '../../../src/shared/model/remote.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';
import { World, settle } from '../company/rig.ts';

const stubs = { computer: { activity: {} } as unknown as ComputerService, browser: {} as BrowserService, phone: {} as AdbPhone };
const MIRA = { id: 'ag_mira', name: 'Mira' } as Agent;
const ENDS = Date.UTC(2026, 11, 21, 16, 30);

/** The CEO's notebook, asking with the Company ID as the CEO (who is in the company already). */
const NOTEBOOK: RemoteIncoming = {
  id: 'rq_note', kind: 'company', deviceKind: 'pc', deviceId: 'dev_note', name: 'Notebook', fingerprint: 'f'.repeat(64), code: '4821',
  expiresAt: ENDS, proposedName: 'Stanislaus', user: { n: 1, name: 'Stanislaus' }, as: '1:Stanislaus',
};
/** Lena's phone asking with her My ID; the request waits on the Tower (a row held elsewhere carries no `replaces`, remote/shown.ts). */
const PHONE: RemoteIncoming = {
  id: 'rq_phone', kind: 'personal', deviceKind: 'phone', deviceId: 'dev_pix', name: 'Pixel', fingerprint: 'e'.repeat(64), code: '0937',
  expiresAt: ENDS, user: { n: 2, name: 'Lena' }, as: '2:', via: { deviceId: 'dev_tower', name: 'Tower' },
};
/** The same phone pairing again on this PC: Accept ends its older row, as the window's ticked box. */
const AGAIN: RemoteIncoming = { ...PHONE, id: 'rq_again', via: undefined, replaces: [{ id: 'dev_pix_old', name: 'Pixel' }] };
const WAITING: RemoteOutgoing = { id: 'ro_1', typed: '482913071', kind: 'company', company: 'Dojo', myName: 'Mia', deviceId: 'dev_tower', name: 'Tower', fingerprint: 'f'.repeat(64), code: '4821', status: 'waiting', expiresAt: ENDS };

function rig(opts: { mode?: 'trust' | 'secure'; rows?: RemoteIncoming[]; app?: unknown; answer?: RemoteOutgoing; remote?: DeviceLink['remote'] } = {}) {
  const decided: Array<[string, boolean, Record<string, unknown>]> = [];
  const asked: Array<Record<string, unknown>> = [];
  const link: DeviceLink = opts.remote ? { remote: opts.remote, meeting: { state: () => ({ status: 'connected', peersOnline: 0, relayed: [] }) } } : {
    remote: {
      ids: () => ({ companyId: '482913071' }),
      connect: async (input) => { asked.push({ ...input }); return opts.answer ?? WAITING; },
      state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: opts.rows ?? [NOTEBOOK, PHONE] }) as RemoteState,
      decide: (id, accept, naming) => { decided.push([id, accept, { ...naming }]); },
    },
    meeting: { state: () => ({ status: 'connected', peersOnline: 0, relayed: [] }) },
  };
  const tools = new Map(deviceTools({ ...stubs, link }).map((tool) => [tool.name, tool]));
  const services = {
    org: { get: (id: string) => (id === MIRA.id ? MIRA : undefined) },
    security: { current: () => ({ mode: opts.mode ?? 'trust' }) },
    settings: { get: () => ({ profile: { name: 'Mia' } }) },
    host: { app: opts.app ?? { dataDir: path.join(os.tmpdir(), 'wf-no-such-company'), companies: { first: path.join(os.tmpdir(), 'wf-no-such-company'), dir: path.join(os.tmpdir(), 'wf-no-such-companies') } } },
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
    { id: 'rq_note', device: 'Notebook', deviceKind: 'pc', joinsAs: "Stanislaus's device – Stanislaus is in this company already, so it opens what Stanislaus can", endsAt: '2026-12-21T16:30:00.000Z' },
    { id: 'rq_phone', device: 'Pixel', deviceKind: 'phone', joinsAs: "Lena's device", endsAt: '2026-12-21T16:30:00.000Z', waitsOn: 'Tower' },
    { id: 'rq_again', device: 'Pixel', deviceKind: 'phone', joinsAs: "Lena's device", endsAt: '2026-12-21T16:30:00.000Z', replacesOlder: 1 },
  ], 'the code comes from the joining side: one copied from this list would prove nothing');
  assert.equal(out.note, 'devices.decide accepts one with the 4-digit code its device shows – the person reads it there, or the agent that ran devices.connect on that device has it – or declines it.');
  const secure = (await rig({ mode: 'secure' }).run('devices.requests', {})).structured as { note: string };
  assert.equal(secure.note, 'In Secure mode Mia accepts in Settings › Devices; I tell them which device asks.');
  const none = (await rig({ rows: [] }).run('devices.requests', {})).structured as { waiting: unknown[]; note: string };
  assert.deepEqual([none.waiting, none.note], [[], 'No device asks to join right now.']);
});

test('a Trust agent accepts with the code the joining device shows: the window\'s Accept, `as` and all', async () => {
  const { decided, run } = rig();
  const out = await run('devices.decide', { id: 'rq_note', accept: true, code: '48 21' });
  assert.equal(out.isError, undefined, textOf(out));
  assert.deepEqual(decided, [['rq_note', true, { as: '1:Stanislaus' }]], 'the row\'s own `as`: a name changed meanwhile is refused by the service');
  const result = out.structured as Record<string, string>;
  assert.equal(result.accepted, 'Notebook');
  assert.match(result.joinsAs, /^Stanislaus's device/);
  assert.equal(result.next, 'I hand Notebook the company\'s key when it asks next; devices.list shows it once it has joined.');
});

test('a request held on another device is decided there; a phone pairing again ends its older rows as the ticked box does', async () => {
  const held = rig();
  const there = await held.run('devices.decide', { id: 'rq_phone', accept: true, code: '0937' });
  assert.deepEqual(held.decided, [['rq_phone', true, { as: '2:' }]]);
  assert.equal((there.structured as Record<string, string>).next, 'Tower holds the request and hands Pixel the company\'s key when it asks next; devices.list shows it once it has joined.');
  const ticked = rig({ rows: [AGAIN] });
  const out = await ticked.run('devices.decide', { id: 'rq_again', accept: true, code: '0937' });
  assert.deepEqual(ticked.decided, [['rq_again', true, { as: '2:', replace: true }]]);
  assert.equal((out.structured as Record<string, unknown>).replacedOlder, 1);
  const kept = rig({ rows: [AGAIN] });
  await kept.run('devices.decide', { id: 'rq_again', accept: true, code: '0937', replace: false });
  assert.deepEqual(kept.decided, [['rq_again', true, { as: '2:' }]], 'replace: false keeps them');
});

test('a code that differs, or none, accepts nothing; the third declines the request; Decline needs no code', async () => {
  const { decided, run } = rig();
  for (const [code, left] of [['1234', '2 more tries'], [undefined, '1 more try']] as const) {
    const out = await run('devices.decide', { id: 'rq_note', accept: true, ...(code === undefined ? {} : { code }) });
    assert.equal(out.isError, true);
    assert.ok(textOf(out).startsWith(`That is not the code Notebook asked with, so I accepted nothing (${left}).`), textOf(out));
  }
  assert.deepEqual(decided, []);
  const third = await run('devices.decide', { id: 'rq_note', accept: true, code: '48210' });
  assert.equal(third.isError, true);
  assert.match(textOf(third), /^That was the third code that is not the one Notebook asked with, so I declined its request\./);
  assert.deepEqual(decided, [['rq_note', false, {}]], 'a guess of the 4 digits ends at the third try');
  const gone = await run('devices.decide', { id: 'rq_gone', accept: true, code: '4821' });
  assert.match(textOf(gone), /No device asks to join with the id rq_gone any more/);
  const declined = await run('devices.decide', { id: 'rq_phone', accept: false });
  assert.equal(declined.isError, undefined);
  assert.deepEqual(decided, [['rq_note', false, {}], ['rq_phone', false, {}]]);
  const again = rig({ rows: [AGAIN] });
  await again.run('devices.decide', { id: 'rq_again', accept: true, code: '1111' });
  await again.run('devices.decide', { id: 'rq_again', accept: true, code: '0937' });
  assert.deepEqual(again.decided, [['rq_again', true, { as: '2:', replace: true }]], 'the right code after a wrong one accepts');
});

test('a third wrong code whose decline fails keeps the count: no code accepts the row until the decline went through (review 2)', async () => {
  const held: RemoteIncoming = { ...NOTEBOOK, id: 'rq_held' };
  const decided: Array<[string, boolean]> = [];
  let offline = true; // the holder of the request cannot be reached, so a decline throws; an accept would go through
  const { run } = rig({ remote: {
    ids: () => ({ companyId: '482913071' }),
    connect: async () => WAITING,
    state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [held] }) as RemoteState,
    decide: async (id, accept) => { if (!accept && offline) throw new Error('Tower is offline.'); decided.push([id, accept]); },
  } });
  for (const code of ['1111', '2222']) assert.equal((await run('devices.decide', { id: 'rq_held', accept: true, code })).isError, true);
  await assert.rejects(run('devices.decide', { id: 'rq_held', accept: true, code: '3333' }), /Tower is offline/);
  await assert.rejects(run('devices.decide', { id: 'rq_held', accept: true, code: '4821' }), /Tower is offline/, 'the right code after three wrong ones declines again');
  assert.deepEqual(decided, [], 'nothing accepted while the decline fails');
  offline = false;
  const out = await run('devices.decide', { id: 'rq_held', accept: true, code: '4821' });
  assert.match(textOf(out), /^Three codes that were not the one Notebook asked with came before, so I declined its request\./);
  assert.deepEqual(decided, [['rq_held', false]]);
});

test('a count stays while its row is only gone for a moment and is forgotten once the row is gone and has ended (review 2)', async () => {
  const rows: RemoteIncoming[] = [{ ...NOTEBOOK, id: 'rq_flap', expiresAt: Date.now() + 60_000 }, { ...NOTEBOOK, id: 'rq_ended' }];
  const { decided, run } = rig({ rows });
  for (const id of ['rq_flap', 'rq_ended']) for (const code of ['1111', '2222']) await run('devices.decide', { id, accept: true, code });
  const [flap, ended] = rows.splice(0); // the holder's link dropped: both rows are gone for now, and rq_ended's end has passed
  await run('devices.requests', {});
  rows.push(flap!, ended!);
  const third = await run('devices.decide', { id: 'rq_flap', accept: true, code: '3333' });
  assert.match(textOf(third), /^That was the third code/, 'a reconnect gives no fresh tries');
  const fresh = await run('devices.decide', { id: 'rq_ended', accept: true, code: '3333' });
  assert.ok(textOf(fresh).startsWith('That is not the code Notebook asked with, so I accepted nothing (2 more tries).'), textOf(fresh));
  assert.deepEqual(decided, [['rq_flap', false, {}]]);
});

test('over the real requests of two devices: the code the joining device shows accepts it, as the window\'s Accept does', async () => {
  const world = new World({ realNumbers: true });
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const delta = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  const asking = await world.ask(delta, alpha.company.ids().myId!);
  assert.match(asking.code ?? '', /^\d{4}$/, 'the joining device shows its code');
  const { run } = rig({ remote: alpha.remote });
  const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
  assert.equal(listed.waiting.length, 1);
  assert.equal('code' in listed.waiting[0]!, false);
  const id = String(listed.waiting[0]!.id);
  const wrong = await run('devices.decide', { id, accept: true, code: asking.code === '0000' ? '0001' : '0000' });
  assert.equal(wrong.isError, true);
  assert.equal(alpha.remote.state().incoming.length, 1, 'a wrong code leaves the request waiting');
  const ok = await run('devices.decide', { id, accept: true, code: asking.code });
  assert.equal(ok.isError, undefined, textOf(ok));
  await settle(20);
  assert.equal(delta.remote.state().outgoing?.status, 'accepted', 'Delta joined');
});

test('Secure mode: devices.decide is the person\'s own step, said in my own words; nothing is decided', async () => {
  const { decided, run } = rig({ mode: 'secure' });
  for (const accept of [true, false]) {
    const out = await run('devices.decide', { id: 'rq_note', accept, code: '4821' });
    assert.equal(out.isError, true);
    assert.equal(textOf(out), decideText('Mia'));
  }
  assert.deepEqual(decided, []);
  assert.match(decideText('Mia'), /in Secure mode accepting it is Mia's own step: they compare the code and accept in Settings › Devices/);
});

test('only this company\'s own agent lists or decides: an unverified caller, a linked PC\'s agent or another run is refused', async () => {
  const { tools, decided, callers, run } = rig();
  for (const name of ['devices.requests', 'devices.decide']) assert.equal(tools.get(name)!.localAgentOnly, true, `${name}: the registry refuses a guest before it runs`);
  for (const caller of [callers.unverified, callers.linkedPc, callers.otherRun]) {
    for (const name of ['devices.requests', 'devices.decide']) {
      const out = await run(name, { id: 'rq_note', accept: true, code: '4821' }, caller);
      assert.equal(out.isError, true, name);
      assert.match(textOf(out), /requires a verified agent of this company/);
    }
  }
  assert.deepEqual(decided, []);
});

test('a phone of this PC\'s own account is accepted for this company only, as the window\'s "This company only"', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-trust-join-'));
  try {
    const first = path.join(tmp, 'Autark');
    const companies = { first, dir: first + ' Companies' };
    for (const [i, company] of ['YMAD', 'Company 2'].entries()) {
      const data = i ? path.join(companies.dir, `company-${i + 1}`) : first;
      mkdirSync(data, { recursive: true });
      writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ profile: { name: 'Mia', company } }));
    }
    const app = { dataDir: first, companies };
    profileLogins(app); // both companies on one profile
    const mine: RemoteIncoming = { ...PHONE, id: 'rq_mine', user: { n: 1, name: 'Mia' }, as: '1:', accountPhone: true, via: undefined, replaces: undefined };
    const { decided, run } = rig({ rows: [mine], app });
    const out = await run('devices.decide', { id: 'rq_mine', accept: true, code: '0937' });
    assert.deepEqual(decided, [['rq_mine', true, { as: '1:', alone: true }]]);
    assert.match((out.structured as Record<string, string>).only, /^this company: Settings › Devices would also have offered Link profile/);
    const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
    assert.equal(listed.waiting[0]!.accountPhone, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('devices.connect from this company\'s own agent in Trust AI mode asks as the window does: the profile name, no stop at confirm', async () => {
  const trusted = rig();
  const out = await trusted.run('devices.connect', { code: '482 913 071' });
  assert.deepEqual(trusted.asked, [{ code: '482 913 071', name: 'Mia' }], 'no agent flag: both screens show the code at once');
  const result = out.structured as Record<string, string>;
  assert.deepEqual([result.status, result.code, result.joinsAs], ['waiting', '4821', 'Mia']);
  assert.equal(result.next, 'This device asks to join Dojo as a device of Mia. Whoever accepts there needs the code 4821: a person of Dojo in Settings › Devices, or their agent in Trust AI mode with devices.decide. devices.requests shows how it stands.');
  const named = rig();
  await named.run('devices.connect', { code: '482913071', name: ' Stanislaus ' });
  assert.deepEqual(named.asked, [{ code: '482913071', name: 'Stanislaus' }]);
});

test('devices.connect from anyone else, or in Secure mode at run level (through the registry the Secure gate refuses first, with connectText), still waits for the person\'s yes', async () => {
  const confirm: RemoteOutgoing = { ...WAITING, code: '', status: 'confirm' };
  const secure = rig({ mode: 'secure', answer: confirm });
  const out = await secure.run('devices.connect', { code: '482913071' });
  assert.deepEqual(secure.asked, [{ code: '482913071', name: 'Mia', agent: true }]);
  assert.match((out.structured as Record<string, string>).next, /^This device would join Dojo as a device of Mia\. The person here says yes in Settings › Devices \(or cancels\)/);
  assert.equal('code' in (out.structured as object), false);
  for (const caller of ['unverified', 'linkedPc', 'otherRun'] as const) {
    const other = rig({ answer: confirm });
    await other.run('devices.connect', { code: '482913071' }, other.callers[caller]);
    assert.deepEqual(other.asked, [{ code: '482913071', name: 'Mia', agent: true }], caller);
  }
});
