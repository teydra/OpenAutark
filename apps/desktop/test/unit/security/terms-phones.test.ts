// The terms from a phone (runtime/people/terms.ts, rpc/handlers/terms.ts): what the PC says about the person whose phone
// calls – accepted at the PC counts for its person's phones, accepted on a phone for that person alone –, and that it says
// nothing where another PC of theirs may know better.
// Owns: these assertions only. Never: when a phone asks (test/unit/ui/phone-terms.test.ts) or the way between PCs
// (test/unit/devices/sync-terms.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/terms.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { PersonTerms } from '../../../src/runtime/people/terms.ts';
import { TERMS_FILE, termsState } from '../../../src/runtime/root/terms.ts';
import { TERMS_VERSION, type TermsState } from '../../../src/shared/model/terms.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { link, makePc, Net, record, type Pc } from '../devices/sync-net.ts';
import { tempDir } from '../store/helpers.ts';

const LENA = 'per_lena000001';
const NICO = 'per_nico000001';
const own = (deviceId: string): ClientScope => ({ kind: 'device', deviceId, secure: true });
const theirs = (deviceId: string, personId: string): ClientScope => ({ kind: 'person', deviceId, personId, secure: true }) as ClientScope;
const lenas = theirs('lena-phone', LENA);
const nicos = theirs('nico-phone', NICO);

/** `scope` calls at `pc`; the method's rule decides first, as for a real call. */
async function call(pc: Pc, scope: ClientScope, method: 'terms.state' | 'terms.accept', version = TERMS_VERSION): Promise<TermsState> {
  const table = new HandlerTable();
  register(table);
  const entry = table.get(method)!;
  const denied = scopeDenial(entry.rule, scope);
  if (denied) throw new Error(`scope: ${denied}`);
  const params = method === 'terms.accept' ? { version } : undefined;
  return await entry.handler(params as never, { services: pc.h.services, scope, topics: new Set() } as unknown as HandlerContext) as TermsState;
}

/** The CEO's PC of a company with Lena and Nico, and the phones linked to it. */
function company(dir: string): { net: Net; desk: Pc } {
  const net = new Net();
  const desk = makePc(net, 'desk', { dataDir: dir });
  const lena = net.member(LENA).n;
  const phones: Array<[string, number]> = [['phone', 1], ['phone2', 1], ['lena-phone', lena], ['lena-phone2', lena], ['nico-phone', net.member(NICO).n]];
  phones.forEach(([id, user], at) => {
    desk.repo.upsert(record(id, { kind: 'phone' }));
    desk.numbers.know({ list: 'devices', entry: { n: 10 + at, user, kind: 'phone', name: id, key: `key_${id}`, commOnly: false, addedAt: 1 } });
  });
  return { net, desk };
}

test('accepted at the PC, also before phones asked: its person\'s phones are not asked, another person\'s phone is', async () => {
  const temp = tempDir('wf-terms-');
  try {
    writeFileSync(path.join(temp.dir, TERMS_FILE), `{"version":${TERMS_VERSION},"at":5}\n`); // as 0.3.70 to 0.3.76 wrote it
    const { desk } = company(temp.dir);
    for (const id of ['phone', 'phone2']) assert.deepEqual(await call(desk, own(id), 'terms.state'), { accepted: true, at: 5, version: TERMS_VERSION, person: 'human' });
    assert.deepEqual(await call(desk, lenas, 'terms.state'), { accepted: false, person: LENA });
  } finally { temp.cleanup(); }
});

test('accepted on a phone: kept for that person alone, on all their phones, and at the PC when it is theirs', async () => {
  const temp = tempDir('wf-terms-');
  try {
    const { desk } = company(temp.dir);
    assert.equal((await call(desk, lenas, 'terms.accept')).accepted, true);
    assert.equal((await call(desk, theirs('lena-phone2', LENA), 'terms.state')).accepted, true);
    for (const scope of [nicos, own('phone')]) assert.equal((await call(desk, scope, 'terms.state')).accepted, false);
    assert.equal(termsState({ dataDir: temp.dir }, {}).accepted, false, 'the PC still asks its own person');
    await assert.rejects(call(desk, { kind: 'device', deviceId: 'phone', secure: false }, 'terms.accept'), /insecure/);
    await call(desk, own('phone'), 'terms.accept');
    assert.equal(termsState({ dataDir: temp.dir }, {}).accepted, true, 'the CEO accepted on their phone');
  } finally { temp.cleanup(); }
});

test('a phone whose page brings newer terms than this PC: they count, and an older acceptance never replaces them', async () => {
  const temp = tempDir('wf-terms-');
  try {
    const { desk } = company(temp.dir);
    const state = await call(desk, lenas, 'terms.accept', TERMS_VERSION + 1);
    assert.deepEqual([state.accepted, state.version, state.person], [true, TERMS_VERSION + 1, LENA]);
    await call(desk, theirs('lena-phone2', LENA), 'terms.accept');
    assert.equal(new PersonTerms(desk.h.services).of(LENA)?.version, TERMS_VERSION + 1);
  } finally { temp.cleanup(); }
});

test('another PC of theirs may hold an answer this one has not heard: it names no person, so the phone does not ask', async () => {
  const temp = tempDir('wf-terms-');
  const other = tempDir('wf-terms-');
  try {
    const { net, desk } = company(temp.dir);
    const lena = makePc(net, 'lena', { dataDir: other.dir });
    net.up = false;
    link(desk, lena, LENA);
    assert.deepEqual(await call(desk, lenas, 'terms.state'), { accepted: false });
    assert.equal((await call(desk, nicos, 'terms.state')).person, NICO, 'he has no PC');
    setHolds(desk.numbers, new Map([[lena.device.key, {}]]));
    assert.ok(!desk.numbers.devices().some((device) => device.key === lena.device.key));
    assert.deepEqual(await call(desk, lenas, 'terms.state'), { accepted: false }, 'also while that PC is held here');
  } finally { temp.cleanup(); other.cleanup(); }
});
