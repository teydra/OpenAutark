// Trust AI mode accepts joins too (CEO 21.12.2026, 2.1.82 – "generell soll die KI mit Trust AI-Modus doch jede solche Sache
// tun können"; devices/requests-tool.ts, connect-tool.ts): devices.requests lists the devices asking to join – here or on
// another device (`via`) – with whom they join as and their end, never their code; devices.decide accepts with the code the
// joining device shows (the third wrong one declines; a missing or malformed code is no try), as the window's Accept does
// (`as`, the ticked "Replace", an account phone or PC for this company only), says it is an agent's (`byAgent`) so a holder in
// Secure mode refuses it – also from a linked PC –, and refuses a code that differs, Secure mode (in my own words) and
// anyone but this company's own agent. devices.connect from this company's own agent in Trust AI mode asks as the window
// does – the profile name, no stop at 'confirm' –; anyone else's still waits for the person's yes.
// Owns: these assertions only. Never: a real pairing exchange or a real company folder outside a temp dir.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deviceTools } from '../../../src/runtime/devices/tools.ts';
import type { DeviceLink } from '../../../src/runtime/devices/connect-tool.ts';
import { codeNeededText, decideText } from '../../../src/runtime/devices/requests-tool.ts';
import { secureHolderText } from '../../../src/runtime/remote/request-limits.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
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
/** Request ids as the holder makes them (rr_ and 16 hex digits); one per row, since the wrong-code count is per id. */
const rid = (n: number): string => `rr_${n.toString(16).padStart(16, '0')}`;
const ID = { note: rid(0xa1), phone: rid(0xa2), again: rid(0xa3), held: rid(0xa4), flap: rid(0xa5), ended: rid(0xa6), mine: rid(0xa7), gone: rid(0xa8), slips: rid(0xa9), old: rid(0xaa) };

/** The CEO's notebook, asking with the Company ID as the CEO (who is in the company already). */
const NOTEBOOK: RemoteIncoming = {
  id: ID.note, kind: 'company', deviceKind: 'pc', deviceId: 'dev_note', name: 'Notebook', fingerprint: 'f'.repeat(64), code: '4821',
  expiresAt: ENDS, proposedName: 'Stanislaus', user: { n: 1, name: 'Stanislaus' }, as: '1:Stanislaus',
};
/** Lena's phone asking with her My ID; the request waits on the Tower (a row held elsewhere carries no `replaces`, remote/shown.ts). */
const PHONE: RemoteIncoming = {
  id: ID.phone, kind: 'personal', deviceKind: 'phone', deviceId: 'dev_pix', name: 'Pixel', fingerprint: 'e'.repeat(64), code: '0937',
  expiresAt: ENDS, user: { n: 2, name: 'Lena' }, as: '2:', via: { deviceId: 'dev_tower', name: 'Tower' },
};
/** The same phone pairing again on this PC: Accept ends its older row, as the window's ticked box. */
const AGAIN: RemoteIncoming = { ...PHONE, id: ID.again, via: undefined, replaces: [{ id: 'dev_pix_old', name: 'Pixel' }] };
const WAITING: RemoteOutgoing = { id: 'ro_1', typed: '482913071', kind: 'company', company: 'Dojo', myName: 'Mia', deviceId: 'dev_tower', name: 'Tower', fingerprint: 'f'.repeat(64), code: '4821', status: 'waiting', expiresAt: ENDS };

/** PR 911's join codes play no part here (devices.invite has its own test). */
const NO_INVITES = {
  invite: async () => { throw new Error('no join codes here'); },
  invites: () => [],
  revokeInvite: () => 0,
} satisfies Pick<DeviceLink['remote'], 'invite' | 'invites' | 'revokeInvite'>;

function rig(opts: { mode?: 'trust' | 'secure'; rows?: RemoteIncoming[]; app?: unknown; answer?: RemoteOutgoing; remote?: Omit<DeviceLink['remote'], 'invite' | 'invites' | 'revokeInvite'> } = {}) {
  const decided: Array<[string, boolean, Record<string, unknown>]> = [];
  const asked: Array<Record<string, unknown>> = [];
  const link: DeviceLink = opts.remote ? { remote: ('invite' in opts.remote ? opts.remote : { ...NO_INVITES, ...opts.remote }) as DeviceLink['remote'], meeting: { state: () => ({ status: 'connected', peersOnline: 0, relayed: [] }) } } : {
    remote: {
      ids: () => ({ companyId: '482913071' }),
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
    { id: ID.note, device: 'Notebook', deviceKind: 'pc', joinsAs: "Stanislaus's device – Stanislaus is in this company already, so it opens what Stanislaus can", endsAt: '2026-12-21T16:30:00.000Z' },
    { id: ID.phone, device: 'Pixel', deviceKind: 'phone', joinsAs: "Lena's device", endsAt: '2026-12-21T16:30:00.000Z', waitsOn: 'Tower' },
    { id: ID.again, device: 'Pixel', deviceKind: 'phone', joinsAs: "Lena's device", endsAt: '2026-12-21T16:30:00.000Z', replacesOlder: 1 },
  ], 'the code comes from the joining side: one copied from this list would prove nothing');
  assert.equal(out.note, 'devices.decide accepts one with the 4-digit code its device shows – the person reads it there, or the agent that ran devices.connect on that device has it – or declines it.');
  const secure = (await rig({ mode: 'secure' }).run('devices.requests', {})).structured as { note: string };
  assert.equal(secure.note, 'In Secure mode Mia accepts in Settings › Devices; I tell them which device asks.');
  const none = (await rig({ rows: [] }).run('devices.requests', {})).structured as { waiting: unknown[]; note: string };
  assert.deepEqual([none.waiting, none.note], [[], 'No device asks to join right now.']);
});

test('a Trust agent accepts with the code the joining device shows: the window\'s Accept, `as` and all, said to be an agent\'s', async () => {
  const { decided, run } = rig();
  const out = await run('devices.decide', { id: ID.note, accept: true, code: '48 21' });
  assert.equal(out.isError, undefined, textOf(out));
  assert.deepEqual(decided, [[ID.note, true, { as: '1:Stanislaus', byAgent: true }]], 'the row\'s own `as`: a name changed meanwhile is refused by the service');
  const result = out.structured as Record<string, string>;
  assert.equal(result.accepted, 'Notebook');
  assert.match(result.joinsAs, /^Stanislaus's device/);
  assert.equal(result.next, 'I hand Notebook the company\'s key when it asks next; devices.list shows it once it has joined.');
});

test('a request held on another device is decided there; a phone pairing again ends its older rows as the ticked box does', async () => {
  const held = rig();
  const there = await held.run('devices.decide', { id: ID.phone, accept: true, code: '0937' });
  assert.deepEqual(held.decided, [[ID.phone, true, { as: '2:', byAgent: true }]]);
  assert.equal((there.structured as Record<string, string>).next, 'Tower holds the request and hands Pixel the company\'s key when it asks next; devices.list shows it once it has joined.');
  const ticked = rig({ rows: [AGAIN] });
  const out = await ticked.run('devices.decide', { id: ID.again, accept: true, code: '0937' });
  assert.deepEqual(ticked.decided, [[ID.again, true, { as: '2:', replace: true, byAgent: true }]]);
  assert.equal((out.structured as Record<string, unknown>).replacedOlder, 1);
  const kept = rig({ rows: [AGAIN] });
  await kept.run('devices.decide', { id: ID.again, accept: true, code: '0937', replace: false });
  assert.deepEqual(kept.decided, [[ID.again, true, { as: '2:', byAgent: true }]], 'replace: false keeps them');
});

test('a missing or malformed code is a plain failure and no try; a 4-digit code that differs counts, the third declines; Decline needs no code (review 3)', async () => {
  const { decided, run } = rig();
  for (const code of [undefined, '', '482', '48210', 'abcd']) {
    const out = await run('devices.decide', { id: ID.note, accept: true, ...(code === undefined ? {} : { code }) });
    assert.equal(out.isError, true, String(code));
    assert.equal(textOf(out), codeNeededText('Notebook'), String(code));
  }
  assert.match(codeNeededText('Notebook'), /^Accept needs the 4-digit code Notebook shows, as code .* this counts as no wrong try\.$/);
  for (const [code, left] of [['1234', '2 more tries'], ['9999', '1 more try']] as const) {
    const out = await run('devices.decide', { id: ID.note, accept: true, code });
    assert.equal(out.isError, true);
    assert.ok(textOf(out).startsWith(`That is not the code Notebook asked with, so I accepted nothing (${left}).`), textOf(out));
    assert.equal(textOf(await run('devices.decide', { id: ID.note, accept: true })), codeNeededText('Notebook'), 'a slip after a wrong code counts nothing either');
  }
  assert.deepEqual(decided, []);
  const third = await run('devices.decide', { id: ID.note, accept: true, code: '1111' });
  assert.equal(third.isError, true);
  assert.match(textOf(third), /^That was the third code that is not the one Notebook asked with, so I declined its request\./);
  assert.deepEqual(decided, [[ID.note, false, {}]], 'a guess of the 4 digits ends at the third try');
  const gone = await run('devices.decide', { id: ID.gone, accept: true, code: '4821' });
  assert.match(textOf(gone), new RegExp(`No device asks to join with the id ${ID.gone} any more`));
  const declined = await run('devices.decide', { id: ID.phone, accept: false });
  assert.equal(declined.isError, undefined);
  assert.deepEqual(decided, [[ID.note, false, {}], [ID.phone, false, {}]], 'a decline says nothing of an agent: a holder of any age takes it');
  const again = rig({ rows: [AGAIN] });
  await again.run('devices.decide', { id: ID.again, accept: true, code: '1111' });
  await again.run('devices.decide', { id: ID.again, accept: true, code: '0937' });
  assert.deepEqual(again.decided, [[ID.again, true, { as: '2:', replace: true, byAgent: true }]], 'the right code after a wrong one accepts');
  const slips = rig({ rows: [{ ...NOTEBOOK, id: ID.slips }] });
  for (let i = 0; i < 4; i++) await slips.run('devices.decide', { id: ID.slips, accept: true, code: i % 2 ? '12' : undefined });
  const ok = await slips.run('devices.decide', { id: ID.slips, accept: true, code: '4821' });
  assert.equal(ok.isError, undefined, textOf(ok));
  assert.deepEqual(slips.decided, [[ID.slips, true, { as: '1:Stanislaus', byAgent: true }]], 'four slips burnt no try: the right code still accepts');
});

test('a third wrong code whose decline fails keeps the count: no code accepts the row until the decline went through (review 2)', async () => {
  const held: RemoteIncoming = { ...NOTEBOOK, id: ID.held };
  const decided: Array<[string, boolean]> = [];
  let offline = true; // the holder of the request cannot be reached, so a decline throws; an accept would go through
  const { run } = rig({ remote: {
    ids: () => ({ companyId: '482913071' }),
    connect: async () => WAITING,
    state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [held] }) as RemoteState,
    decide: async (id, accept) => { if (!accept && offline) throw new Error('Tower is offline.'); decided.push([id, accept]); },
  } });
  for (const code of ['1111', '2222']) assert.equal((await run('devices.decide', { id: ID.held, accept: true, code })).isError, true);
  await assert.rejects(run('devices.decide', { id: ID.held, accept: true, code: '3333' }), /Tower is offline/);
  await assert.rejects(run('devices.decide', { id: ID.held, accept: true, code: '4821' }), /Tower is offline/, 'the right code after three wrong ones declines again');
  await assert.rejects(run('devices.decide', { id: ID.held, accept: true }), /Tower is offline/, 'after three no slip gives a way round the decline');
  assert.deepEqual(decided, [], 'nothing accepted while the decline fails');
  offline = false;
  const out = await run('devices.decide', { id: ID.held, accept: true, code: '4821' });
  assert.match(textOf(out), /^Three codes that were not the one Notebook asked with came before, so I declined its request\./);
  assert.deepEqual(decided, [[ID.held, false]]);
});

test('a count stays while its row is only gone for a moment and is forgotten once the row is gone and has ended (review 2)', async () => {
  const rows: RemoteIncoming[] = [{ ...NOTEBOOK, id: ID.flap, expiresAt: Date.now() + 60_000 }, { ...NOTEBOOK, id: ID.ended }];
  const { decided, run } = rig({ rows });
  for (const id of [ID.flap, ID.ended]) for (const code of ['1111', '2222']) await run('devices.decide', { id, accept: true, code });
  const [flap, ended] = rows.splice(0); // the holder's link dropped: both rows are gone for now, and the second one's end has passed
  await run('devices.requests', {});
  rows.push(flap!, ended!);
  const third = await run('devices.decide', { id: ID.flap, accept: true, code: '3333' });
  assert.match(textOf(third), /^That was the third code/, 'a reconnect gives no fresh tries');
  const fresh = await run('devices.decide', { id: ID.ended, accept: true, code: '3333' });
  assert.ok(textOf(fresh).startsWith('That is not the code Notebook asked with, so I accepted nothing (2 more tries).'), textOf(fresh));
  assert.deepEqual(decided, [[ID.flap, false, {}]]);
});

test('over the real requests of two devices: the code the joining device shows accepts it, as the window\'s Accept does', async () => {
  const world = new World({ realNumbers: true });
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812', { trustAi: () => true });
  await settle();
  const delta = await world.add('Delta', 'http://10.0.0.4:47812', { setUp: false });
  const asking = await world.ask(delta, alpha.company.ids().myId!);
  assert.match(asking.code ?? '', /^\d{4}$/, 'the joining device shows its code');
  const { run } = rig({ remote: alpha.remote });
  const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
  assert.equal(listed.waiting.length, 1);
  assert.equal('code' in listed.waiting[0]!, false);
  const id = String(listed.waiting[0]!.id);
  assert.match(id, /^rr_[0-9a-f]{16}$/, 'the id shape the tests use');
  const wrong = await run('devices.decide', { id, accept: true, code: asking.code === '0000' ? '0001' : '0000' });
  assert.equal(wrong.isError, true);
  assert.equal(alpha.remote.state().incoming.length, 1, 'a wrong code leaves the request waiting');
  const ok = await run('devices.decide', { id, accept: true, code: asking.code });
  assert.equal(ok.isError, undefined, textOf(ok));
  await settle(20);
  assert.equal(delta.remote.state().outgoing?.status, 'accepted', 'Delta joined');
});

test('Secure mode on the PC that holds the request: an agent of a linked PC in Trust AI mode accepts nothing there; once it is in Trust AI mode, it does (review 3)', async () => {
  const world = new World({ realNumbers: true });
  let alphaTrusts = false; // Alpha holds the request and is in Secure mode
  const alpha = await world.add('Alpha', 'http://10.0.0.1:47812', { trustAi: () => alphaTrusts });
  await settle();
  const beta = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(beta, alpha.company.ids().myId!);
  alpha.remote.decide(alpha.remote.state().incoming[0]!.id, true); // the person's Accept on Alpha: Beta is a PC of the company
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

test('a holder from before review 3 does not know an agent\'s Accept: refused with what holds, nothing accepted', async () => {
  const old: RemoteIncoming = { ...PHONE, id: ID.old };
  const decided: Array<[string, boolean]> = [];
  const { run } = rig({ remote: {
    ids: () => ({ companyId: '482913071' }),
    connect: async () => WAITING,
    state: () => ({ self: { deviceId: 'dev_desk', name: 'Desk', fingerprint: 'a', findable: true }, incoming: [old] }) as RemoteState,
    decide: async (id, accept, naming) => {
      // the Tower's readDecide of before: onlyKeys without byAgent
      if (naming?.byAgent) throw new WorkforceError('bad_request', 'Invalid parameter "params.byAgent": expected one of id, accept, replace, as, name, user, personId, newPerson');
      decided.push([id, accept]);
    },
  } });
  const out = await run('devices.decide', { id: ID.old, accept: true, code: '0937' });
  assert.equal(out.isError, true);
  assert.equal(textOf(out), 'Tower holds this request and runs an older Autark that takes no agent\'s accept. The person accepts it in Settings › Devices; once Tower is updated and in Trust AI mode, I can.');
  assert.deepEqual(decided, []);
  assert.equal((await run('devices.decide', { id: ID.old, accept: false })).isError, undefined, 'a decline still goes through there');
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
  assert.match(decideText('Mia'), /This PC is in Secure mode, so accepting or declining it is Mia's own step here: they compare the code and accept in Settings › Devices\./);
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
    const mine: RemoteIncoming = { ...PHONE, id: ID.mine, user: { n: 1, name: 'Mia' }, as: '1:', account: true, via: undefined, replaces: undefined };
    const { decided, run } = rig({ rows: [mine], app });
    const out = await run('devices.decide', { id: ID.mine, accept: true, code: '0937' });
    assert.deepEqual(decided, [[ID.mine, true, { as: '1:', alone: true, byAgent: true }]]);
    assert.match((out.structured as Record<string, string>).only, /^this company: Settings › Devices would also have offered Link profile/);
    const listed = (await run('devices.requests', {})).structured as { waiting: Array<Record<string, unknown>> };
    assert.equal(listed.waiting[0]!.account, true);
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
