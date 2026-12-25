// A4 §6 (4a.1). Invented identities and opaque labels only. No wire format or live dependencies.
// A3 Allows, authenticated observations, proof and recipient binding are synthetic inputs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

// Stable names are IDs in this fixture. Local row numbers are deliberately disposable.
const devices = new Map([
  ['A phone', 'Ada', 'endpoint-A'], ['A tablet', 'Ada', 'endpoint-T'],
  ['A laptop', 'Ada', 'endpoint-L'], ['B phone', 'Bo', 'endpoint-P'],
  ['B PC', 'Bo', 'endpoint-B'], ['B tablet', 'Bo', 'endpoint-U'],
  ['C desk', 'Cy', 'endpoint-C'], ['C phone', 'Cy', 'endpoint-D'],
  ['assistant', 'agent', 'endpoint-X'], ['pending', 'unresolved', 'endpoint-Y'],
].map(([device, human, ref], row) => [device, { human, ref, proof: `proof-${device}`, row }]));
const protectedAllows = new Map([
  ['join-7', { human: 'Ada', target: 'A tablet' }],
  ['join-9', { human: 'Bo', target: 'B tablet' }],
  ['join-10', { human: 'Ada', target: 'B tablet' }],
]);

const scopes = [
  { name: 'company', kind: 'company', generation: 6, key: 'oak', holders: ['A phone', 'B PC', 'B phone', 'C desk'] },
  { name: 'Ada', kind: 'personal', generation: 3, key: 'ash', holders: ['A phone', 'B PC'] }, // delegated copy
  { name: 'Bo', kind: 'personal', generation: 2, key: 'elm', holders: ['B PC', 'B phone'] },
  { name: 'Cy', kind: 'personal', generation: 1, key: 'fir', holders: ['C desk'] },
  { name: 'chat', kind: 'conversation', generation: 4, key: 'pine', holders: ['A phone', 'B phone'],
    participants: ['Ada', 'Bo'] },
];
const authority = {
  company: 'Orchard', epoch: 12, members: new Set(['Ada', 'Bo', 'Cy']), devices, scopes,
  humans: new Set(['Ada', 'Bo', 'Cy']), // resolved identities independent of the membership rows
  admissionKeys: new Set(['C desk', 'C phone']),
  sharing: new Set<string>(), // coarse A2 eligibility only. No account, lease or publication.
  revoked: new Set<string>(),
  powers: new Map([
    ['C desk', ['admit', 'grant:company', 'wrap:company']],
    ['C phone', ['admit', 'grant:company']],
    ['A phone', ['own', 'wrap:Ada', 'wrap:chat']],
    ['B phone', ['own']],
  ]),
};
type Authority = typeof authority;

function active(state: Authority, device: string) {
  const human = state.devices.get(device)?.human;
  return human !== undefined && state.humans.has(human) && state.members.has(human) &&
    !state.revoked.has(device) ? human : undefined;
}

function designated(state: Authority, device: string) {
  return !!active(state, device) && state.admissionKeys.has(device) &&
    state.powers.get(device)?.includes('admit') === true;
}

function permits(state: Authority, device: string, power: string) {
  if (!active(state, device) || !state.powers.get(device)?.includes(power)) return false;
  if (power === 'admit' || power.startsWith('grant:')) return designated(state, device);
  if (power === 'own') return [...state.admissionKeys].some(issuer => designated(state, issuer));
  if (power === 'refresh' || power === 'publish') return state.sharing.has(device);
  return true;
}

function approve(approver: string, target: string, join: string, state = authority, checks = verified(state)) {
  const human = active(state, approver);
  const allow = protectedAllows.get(join);
  return current(state, checks) && !!human && permits(state, approver, 'own') &&
    active(state, target) === human && allow?.human === human && allow.target === target;
}

type Removal = { member: string } | { device: string } | { delegation: string; holder: string };

function remove(before: Authority, event: Removal) {
  const next = structuredClone(before);
  next.epoch++;
  if ('member' in event) {
    next.members.delete(event.member);
    for (const [device, owner] of next.devices) {
      if (owner.human === event.member) next.revoked.add(device);
    }
    // Close the departed member's personal scope and 1:1 conversations. Neither continues in use.
    next.scopes = next.scopes.filter(scope =>
      !(scope.kind === 'personal' && scope.name === event.member) && !scope.participants?.includes(event.member));
  } else if ('device' in event) {
    next.revoked.add(event.device);
  }
  for (const device of next.revoked) next.sharing.delete(device);
  for (const scope of next.scopes) {
    const withdrawn = 'delegation' in event && scope.name === event.delegation;
    const remaining = scope.holders.filter(holder => !next.revoked.has(holder) &&
      !(withdrawn && holder === event.holder));
    const mandatory = (scope.kind === 'company' && !('delegation' in event)) ||
      ('device' in event && scope.kind === 'personal' && scope.name === before.devices.get(event.device)?.human);
    if (!mandatory && !withdrawn && remaining.length === scope.holders.length) continue;
    scope.holders = remaining;
    scope.generation++;
    scope.key = `fresh-${scope.key}`; // distinct inert label
  }
  return next;
}

type Availability = 'uninitialized' | 'locked' | 'available' | 'missing' | 'corrupt' | 'revoked' | 'lost';

function keyDecision(status: Availability, identity: string | undefined, explicit: boolean, authorized: boolean) {
  if (!authorized) return 'refuse';
  if (status === 'uninitialized' && identity === undefined && explicit) return 'create';
  if (status === 'available' && identity) return 'use';
  return status === 'locked' ? 'retry' : 'refuse';
}

const phone = { operation: 'wrap', scope: 'company', sender: 'C desk', receiver: 'A phone' };
const pc = { ...phone, receiver: 'B PC' };
const phoneWrap = {
  id: 'w1', version: 1, operation: 'wrap', purpose: 'data', company: 'Orchard', epoch: 12,
  kind: 'company', scope: 'company', participants: [] as string[], generation: 6, key: 'oak',
  issuer: 'Cy', sender: 'C desk', proof: 'proof-C desk', human: 'Ada', device: 'A phone', ref: 'endpoint-A',
};
const pcWrap = { ...phoneWrap, id: 'w2', human: 'Bo', device: 'B PC', ref: 'endpoint-B' };
type Wrap = typeof phoneWrap;

// Each return models one in-memory commit. Keep the applied generations and installed
// effects separate from the authority snapshot and receipts so torn copies are observable.
function generations(state: Authority) {
  return state.scopes.map(({ name, generation, key }) => ({ name, generation, key }));
}

function effect({ id, operation, device, scope, generation, key }: Wrap) {
  return { id, operation, device, scope, generation, key };
}

type Saved = {
  boundary: Authority;
  applied: ReturnType<typeof generations>;
  retired: Set<string>;
  accepted: Wrap[];
  installed: ReturnType<typeof effect>[];
};
function empty(state: Authority): Saved {
  return { boundary: structuredClone(state), applied: generations(state),
    retired: new Set(), accepted: [], installed: [] };
}
const initial = empty(authority);

function rotate(saved: Saved, event: Removal): Saved {
  const boundary = remove(saved.boundary, event);
  const applied = generations(boundary);
  const retired = new Set(saved.retired);
  for (const old of saved.applied) {
    if (!applied.some(item => item.name === old.name && item.generation === old.generation)) retired.add(old.key);
  }
  return { boundary, applied, retired, accepted: saved.accepted,
    installed: saved.installed.filter(item => !retired.has(item.key)) };
}

function consistent(saved: Saved) {
  if (!isDeepStrictEqual(saved.applied, generations(saved.boundary)) ||
      saved.applied.some(item => saved.retired.has(item.key))) return false;
  const live = saved.accepted.filter(item => !saved.retired.has(item.key));
  return live.every(item => saved.applied.some(scope => scope.name === item.scope &&
    scope.generation === item.generation && scope.key === item.key)) &&
    isDeepStrictEqual(saved.installed, live.map(effect));
}

// Peer agreement cannot establish currency. The separate source can return zero,
// one or competing heads at each read. Its authenticity is assumed for positive cases.
type Observation = { authenticated: boolean; heads: Authority[] };
type Checks = {
  peer: Authority; start: Observation; atCommit: Observation;
  proofVerified: boolean; recipientBound: boolean; status: Availability;
};
function observed(...heads: Authority[]): Observation {
  return { authenticated: true, heads: structuredClone(heads) };
}
function verified(state: Authority): Checks {
  return { peer: structuredClone(state), start: observed(state), atCommit: observed(state),
    proofVerified: true, recipientBound: true, status: 'available' };
}
function stable(state: Authority) {
  const devices = new Map([...state.devices].map(([id, { row, ...identity }]) => [id, identity]));
  return { ...state, devices };
}
function current(state: Authority, checks: Checks) {
  const expected = stable(state);
  return isDeepStrictEqual(expected, stable(checks.peer)) && [checks.start, checks.atCommit].every(read =>
    read.authenticated && read.heads.length === 1 && isDeepStrictEqual(expected, stable(read.heads[0])));
}

function exchange(direction: 'issue' | 'accept', saved: Saved, intent: typeof phone, wrap: Wrap, checks: Checks) {
  const refuse = { result: 'refuse', saved };
  const state = saved.boundary;
  if (!current(state, checks) || !consistent(saved) || !checks.proofVerified || !checks.recipientBound) return refuse;

  const { operation, sender, receiver } = intent;
  const scope = state.scopes.find(item => item.name === intent.scope);
  const human = active(state, receiver);
  if (!scope?.holders.includes(receiver) || !human || saved.retired.has(wrap.ref) ||
      (scope.participants && !scope.participants.includes(human)) ||
      !permits(state, sender, `${operation}:${scope.name}`) ||
      keyDecision(checks.status, scope.key, false, true) !== 'use') return refuse;

  const { id, ...context } = wrap;
  if (!id || !isDeepStrictEqual(context, {
    version: 1, operation, purpose: scope.kind === 'conversation' ? 'content' : 'data',
    company: state.company, epoch: state.epoch, kind: scope.kind, scope: scope.name,
    participants: scope.participants ?? [], generation: scope.generation, key: scope.key,
    issuer: active(state, sender), sender, proof: state.devices.get(sender)?.proof,
    human, device: receiver, ref: state.devices.get(receiver)?.ref,
  })) return refuse;

  const prior = saved.accepted.find(item => item.id === id ||
    (item.operation === operation && item.device === receiver && item.scope === scope.name &&
      item.generation === scope.generation));
  if (prior) return isDeepStrictEqual(prior, wrap) ? { result: 'duplicate', saved } : refuse;
  if (direction === 'issue') return { result: 'issue', saved };
  return { result: 'accept', saved: { ...saved, accepted: [...saved.accepted, structuredClone(wrap)],
    installed: [...saved.installed, effect(wrap)] } };
}

function refuseBoth(saved: Saved, intent: typeof phone, wrap: Wrap, checks: Checks, label: string) {
  const before = structuredClone(saved);
  for (const direction of ['issue', 'accept'] as const) {
    const decision = exchange(direction, saved, intent, wrap, checks);
    assert.equal(decision.result, 'refuse', `${direction}: ${label}`);
    assert.equal(decision.saved, saved);
    assert.deepEqual(saved, before);
  }
}

function deliver(saved: Saved, intent: typeof phone, wrap: Wrap, current: Authority) {
  const checks = verified(current);
  const before = structuredClone(saved);
  assert.equal(exchange('issue', saved, intent, wrap, checks).result, 'issue');
  const decision = exchange('accept', saved, intent, wrap, checks);
  assert.equal(decision.result, 'accept');
  assert.deepEqual(decision.saved.accepted, [...saved.accepted, wrap]);
  assert.deepEqual(decision.saved.installed, [...saved.installed, effect(wrap)]);
  assert.deepEqual(saved, before);
  return decision.saved;
}

test('own-device approval binds the authorized human to the exact protected join', () => {
  assert.ok(approve('A phone', 'A tablet', 'join-7'));
  assert.ok(approve('B phone', 'B tablet', 'join-9'));
  assert.ok(!approve('A phone', 'B tablet', 'join-9'));
  assert.ok(!approve('A phone', 'B tablet', 'join-10'));
  assert.ok(!approve('B phone', 'B tablet', 'join-10'));
  assert.ok(!approve('A phone', 'A laptop', 'join-7'));
  assert.ok(!approve('B phone', 'B tablet', 'join-7'));
  assert.ok(!approve('B PC', 'B tablet', 'join-9'));
  assert.ok(!approve('A phone', 'A tablet', 'scan'));
  assert.ok(!approve('B phone', 'B tablet', 'join-9', remove(authority, { member: 'Bo' })));
});

test('grants and wraps require a single current authority through commit in both directions', () => {
  const checks = verified(authority);
  const larger = { ...authority, epoch: 99 };
  const fork = { ...authority, revoked: new Set(['A laptop']) };
  for (const operation of ['grant', 'wrap']) {
    const intent = { ...phone, operation };
    const wrap = { ...phoneWrap, operation };
    const saved = deliver(initial, intent, wrap, authority);
    const repeat = exchange('accept', saved, intent, wrap, checks);
    assert.equal(repeat.result, 'duplicate');
    assert.equal(repeat.saved, saved);
    for (const read of ['start', 'atCommit'] as const) {
      for (const observation of [observed(), { ...observed(authority), authenticated: false },
        observed(authority, fork), observed(fork), observed(remove(authority, { device: 'A phone' }))]) {
        refuseBoth(initial, intent, wrap, { ...checks, [read]: observation }, read);
      }
    }
    refuseBoth(initial, intent, wrap, { ...checks, peer: fork }, 'different peer snapshot');
    // Both caches, the delivery and the first (higher) head agree even on a divided view.
    const divided = observed(larger, authority);
    refuseBoth(empty(larger), intent, { ...wrap, epoch: 99 },
      { ...verified(larger), start: divided, atCommit: divided }, 'higher fork');
    const demoted = structuredClone(authority);
    demoted.powers.set('C desk', ['admit', operation === 'grant' ? 'wrap:company' : 'grant:company']);
    refuseBoth({ ...initial, boundary: demoted }, intent, wrap, verified(demoted), 'wrong operation power');
    refuseBoth(saved, intent, wrap, { ...checks, atCommit: observed(demoted) }, 'issuer power withdrawn');
    for (const change of [{ proofVerified: false }, { recipientBound: false }]) {
      refuseBoth(initial, intent, wrap, { ...checks, ...change }, Object.keys(change)[0]);
    }
  }
});

test('matching caches, epoch and delivery can all be stale against one independent decision', () => {
  const newer = { ...authority, epoch: 13 };
  const stale = { ...verified(authority), start: observed(newer), atCommit: observed(newer) };
  assert.ok(!approve('A phone', 'A tablet', 'join-7', authority, stale));
  for (const operation of ['grant', 'wrap']) {
    const intent = { ...phone, operation };
    const wrap = { ...phoneWrap, operation };
    const saved = deliver(initial, intent, wrap, authority);
    refuseBoth(initial, intent, wrap, stale, 'stale first delivery');
    refuseBoth(saved, intent, wrap, stale, 'stale exact repeat');
    deliver(empty(newer), intent, { ...wrap, epoch: 13 }, newer);
  }
});

test('current powers are specific to issuer device, operation and scope', () => {
  const sender = 'C phone';
  const fromPhone = { ...phoneWrap, sender, proof: 'proof-C phone' };
  deliver(initial, { ...phone, sender, operation: 'grant' }, { ...fromPhone, operation: 'grant' }, authority);
  refuseBoth(initial, { ...phone, sender }, fromPhone, verified(authority), 'grant only');
  for (const issuer of ['A phone', 'B PC']) {
    refuseBoth(initial, { ...phone, sender: issuer }, { ...phoneWrap, sender: issuer,
      issuer: devices.get(issuer)!.human, proof: devices.get(issuer)!.proof }, verified(authority), issuer);
  }
  for (const power of ['sign', 'admit', 'own', 'delegate', 'act:Ada', 'grant:company',
    'wrap:company', 'wrap:Ada', 'refresh', 'publish', 'privileged-write']) {
    assert.equal(permits(authority, 'B PC', power), false, power);
  }
  for (const device of ['C desk', 'A phone']) {
    const revoked = { ...authority, revoked: new Set([device]) };
    refuseBoth({ ...initial, boundary: revoked }, phone, phoneWrap, verified(revoked), device);
    const departed = structuredClone(authority);
    departed.members.delete(devices.get(device)!.human);
    refuseBoth({ ...initial, boundary: departed }, phone, phoneWrap, verified(departed), 'membership ended');
  }
});

test('stable ownership survives renumbering, while agent and unresolved rows confer no entitlement', () => {
  const renumbered = structuredClone(authority);
  renumbered.devices.get('A phone')!.row = 91;
  deliver(empty(renumbered), phone, phoneWrap, authority);
  const reassigned = structuredClone(authority);
  reassigned.devices.get('A phone')!.human = 'Bo';
  refuseBoth(empty(reassigned), phone, phoneWrap, verified(reassigned), 'same row, different human');
  for (const receiver of ['assistant', 'pending']) {
    const state = structuredClone(authority);
    state.scopes[0].holders.push(receiver);
    const { human, ref } = state.devices.get(receiver)!;
    state.members.add(human);
    state.powers.set(receiver, ['admit', 'grant:company', 'wrap:company']);
    state.admissionKeys.add(receiver);
    for (const operation of ['wrap', 'grant']) {
      refuseBoth(empty(state), { ...phone, receiver, operation },
        { ...phoneWrap, human, device: receiver, ref, operation }, verified(state), receiver);
      refuseBoth(empty(state), { ...phone, sender: receiver, operation },
        { ...phoneWrap, issuer: human, sender: receiver, proof: `proof-${receiver}`, operation },
        verified(state), 'unresolved or agent issuer');
    }
  }
});

test('every context field is checked independently before first delivery', () => {
  const changes = [
    { id: '' }, { version: 0 }, { version: 2 }, { operation: 'grant' }, { purpose: 'content' }, { company: 'Grove' },
    { kind: 'personal' }, { scope: 'Bo' }, { participants: ['Bo'] }, { epoch: 11 }, { epoch: 13 },
    { issuer: 'Ada' }, { sender: 'C phone' }, { proof: 'proof-C phone' },
    { human: 'Ada' }, { device: 'B phone' }, { ref: 'endpoint-P' },
    { generation: 5 }, { generation: 7 }, { key: 'other' },
  ];
  for (const change of changes) {
    refuseBoth(initial, pc, { ...pcWrap, ...change }, verified(authority), JSON.stringify(change));
  }
  refuseBoth(initial, { ...pc, receiver: 'B phone' }, pcWrap, verified(authority), 'wrong receiver');
});

test('one conversation key has separate participant deliveries and no personal-key entitlement', () => {
  const chat = { ...phone, scope: 'chat', sender: 'A phone' };
  const first = { ...phoneWrap, scope: 'chat', kind: 'conversation', purpose: 'content',
    participants: ['Ada', 'Bo'], key: 'pine', generation: 4, sender: 'A phone', issuer: 'Ada', proof: 'proof-A phone' };
  const second = { ...first, id: 'chat-2', human: 'Bo', device: 'B phone', ref: 'endpoint-P' };
  const toBo = { ...chat, receiver: 'B phone' };
  const saved = deliver(initial, chat, first, authority);
  deliver(saved, toBo, second, authority);
  refuseBoth(saved, toBo, { ...second, participants: ['Ada', 'Cy'] }, verified(authority), 'changed audience');
  const extra = structuredClone(authority);
  extra.scopes[4].holders.push('C desk');
  refuseBoth(empty(extra), { ...toBo, receiver: 'C desk' },
    { ...second, human: 'Cy', device: 'C desk', ref: 'endpoint-C' }, verified(extra), 'nonparticipant holder');
  refuseBoth(saved, { ...toBo, scope: 'Ada' }, { ...second, scope: 'Ada', kind: 'personal', purpose: 'data',
    participants: [], key: 'ash', generation: 3 }, verified(authority), 'no personal grant');
});

test('only an exact current repeat is idempotent, including on restart', () => {
  const first = deliver(initial, phone, phoneWrap, authority);
  for (const saved of [first, structuredClone(first)]) {
    const before = structuredClone(saved);
    const replay = exchange('accept', saved, phone, { ...phoneWrap }, verified(authority));
    assert.equal(replay.result, 'duplicate');
    assert.equal(replay.saved, saved);
    assert.deepEqual(saved.accepted, [phoneWrap]);
    assert.deepEqual(saved, before);
    for (const change of [{ id: 'again' }, { key: 'other' }, { id: 'again', key: 'other' }]) {
      refuseBoth(saved, phone, { ...phoneWrap, ...change }, verified(authority), JSON.stringify(change));
    }
    refuseBoth(saved, pc, { ...pcWrap, id: phoneWrap.id }, verified(authority), 'ID collision');
    refuseBoth(saved, phone, phoneWrap, { ...verified(authority), proofVerified: false }, 'expired proof');
    deliver(saved, pc, pcWrap, authority);
  }
});

test('agreed new material conflicts with an installation at the same generation', () => {
  const saved = structuredClone(deliver(initial, phone, phoneWrap, authority));
  saved.boundary.scopes[0].key = 'other';
  saved.applied[0].key = 'other';
  // A new recipient and ID avoid any replay check for the first recipient.
  refuseBoth(saved, pc, { ...pcWrap, key: 'other' }, verified(saved.boundary), 'same generation conflict');
});

test('restart refuses missing receipts even with a current installed key, and the converse', () => {
  for (const operation of ['grant', 'wrap']) {
    const intent = { ...phone, operation };
    const wrap = { ...phoneWrap, operation };
    const saved = structuredClone(deliver(initial, intent, wrap, authority));
    const checks = verified(authority);
    assert.equal(exchange('accept', saved, intent, wrap, checks).result, 'duplicate');
    refuseBoth({ ...saved, accepted: [] }, intent, wrap, checks, 'receipt lost');
    refuseBoth({ ...saved, installed: [] }, intent, wrap, checks, 'installation lost');
    refuseBoth({ ...saved, installed: [{ ...saved.installed[0], id: 'other' }] },
      intent, wrap, checks, 'wrong installation identity');
    const two = deliver(saved, pc, pcWrap, authority);
    refuseBoth({ ...two, accepted: [pcWrap] }, intent, wrap, checks, 'only one receipt lost');
  }
});

test('removing a device rotates company and owner even when every holder list is unchanged', () => {
  const after = remove(authority, { device: 'B tablet' });
  assert.deepEqual(after.revoked, new Set(['B tablet']));
  assert.deepEqual(after.scopes, [
    { ...scopes[0], generation: 7, key: 'fresh-oak' }, scopes[1],
    { ...scopes[2], generation: 3, key: 'fresh-elm' }, scopes[3], scopes[4],
  ]);
  const before = structuredClone(authority);
  before.scopes[0].holders = ['A phone', 'C desk'];
  assert.deepEqual(remove(before, { member: 'Bo' }).scopes[0],
    { ...before.scopes[0], generation: 7, key: 'fresh-oak' });
});

test('loss of a participant device rotates the continuing two-human conversation', () => {
  const after = remove(authority, { device: 'B phone' });
  assert.deepEqual(after.scopes[4],
    { ...scopes[4], generation: 5, key: 'fresh-pine', holders: ['A phone'] });
});

test('sharing is required independently of refresh and publication powers and data possession', () => {
  const shared = structuredClone(authority);
  shared.sharing.add('B PC');
  const authorized = structuredClone(shared);
  authorized.powers.set('B PC', ['refresh', 'publish']);
  const unshared = structuredClone(authorized);
  unshared.sharing.clear();
  for (const power of ['refresh', 'publish']) {
    assert.ok(!permits(shared, 'B PC', power));
    assert.ok(permits(authorized, 'B PC', power));
    assert.ok(!permits(unshared, 'B PC', power));
  }
  deliver(empty(unshared), pc, pcWrap, unshared);
});

test('losing a PC also rotates delegated data and leaves unexposed scopes alone', () => {
  const before = structuredClone(authority);
  before.sharing.add('B PC');
  before.powers.set('B PC', ['refresh', 'publish']); // separately authorized for this case
  const after = remove(before, { device: 'B PC' });
  assert.ok(!after.sharing.has('B PC'));
  for (const power of ['refresh', 'publish']) {
    assert.ok(permits(before, 'B PC', power));
    assert.ok(!permits(after, 'B PC', power));
  }
  assert.equal(after.epoch, 13);
  assert.deepEqual(after.revoked, new Set(['B PC']));
  assert.deepEqual(after.scopes, [
    { ...scopes[0], generation: 7, key: 'fresh-oak', holders: ['A phone', 'B phone', 'C desk'] },
    { ...scopes[1], generation: 4, key: 'fresh-ash', holders: ['A phone'] },
    { ...scopes[2], generation: 3, key: 'fresh-elm', holders: ['B phone'] },
    scopes[3], scopes[4],
  ]);
});

test('member exclusion ends delegations in both directions and closes the departed human’s 1:1', () => {
  const before = structuredClone(authority);
  before.scopes[2].holders.push('A laptop'); // Bo also entrusted a copy to Ada's laptop.
  const after = remove(before, { member: 'Bo' });
  assert.equal(after.epoch, 13);
  assert.deepEqual(after.members, new Set(['Ada', 'Cy']));
  assert.deepEqual(after.revoked, new Set(['B phone', 'B PC', 'B tablet']));
  assert.deepEqual(after.scopes, [
    { ...scopes[0], generation: 7, key: 'fresh-oak', holders: ['A phone', 'C desk'] },
    { ...scopes[1], generation: 4, key: 'fresh-ash', holders: ['A phone'] },
    scopes[3],
  ]);
  refuseBoth(rotate(empty(before), { member: 'Bo' }), pc, { ...pcWrap, epoch: 13, generation: 7, key: 'fresh-oak' },
    verified(after), 'removed member');
});

test('withdrawing Ada’s delegated holding preserves the PC owner’s unrelated rights', () => {
  const delegated = { ...pc, scope: 'Ada', sender: 'A phone' };
  const copy = { ...pcWrap, id: 'copy', scope: 'Ada', kind: 'personal', generation: 3, key: 'ash',
    sender: 'A phone', issuer: 'Ada', proof: 'proof-A phone' };
  const first = deliver(initial, delegated, copy, authority);
  const after = remove(authority, { delegation: 'Ada', holder: 'B PC' });
  assert.equal(after.epoch, 13);
  assert.deepEqual(after.scopes, [
    scopes[0], { ...scopes[1], generation: 4, key: 'fresh-ash', holders: ['A phone'] },
    scopes[2], scopes[3], scopes[4],
  ]);
  const saved = structuredClone(rotate(first, { delegation: 'Ada', holder: 'B PC' }));
  assert.deepEqual(saved.installed, []);
  refuseBoth(saved, delegated, copy, verified(after), 'withdrawn grant');
  refuseBoth(saved, delegated, { ...copy, id: 'new', epoch: 13, generation: 4, key: 'fresh-ash' },
    verified(after), 'excluded from replacement');
  deliver(saved, pc, { ...pcWrap, epoch: 13 }, after);
});

const replacement = { ...phoneWrap, id: 'w3', epoch: 13, generation: 7, key: 'fresh-oak' };

test('generation advance must retire old material even if authority, installation plan and wrap agree', () => {
  const rotated = rotate(initial, { device: 'B PC' });
  assert.deepEqual(rotated.retired, new Set(['oak', 'ash', 'elm']));
  deliver(rotated, phone, replacement, rotated.boundary);
  const retained = structuredClone(rotated);
  retained.boundary.scopes[0].key = 'oak';
  retained.applied[0].key = 'oak';
  refuseBoth(retained, phone, { ...replacement, key: 'oak' }, verified(retained.boundary), 'retained key');
});

test('an otherwise matching recipient key cannot be the exposed personal key', () => {
  const rotated = rotate(initial, { device: 'B PC' });
  for (const ref of ['fresh-endpoint', 'ash']) {
    rotated.boundary.devices.get('A phone')!.ref = ref;
    const wrap = { ...replacement, ref };
    if (ref === 'ash') refuseBoth(rotated, phone, wrap, verified(rotated.boundary), 'exposed route');
    else deliver(rotated, phone, wrap, rotated.boundary);
  }
});

test('restart refuses stale deliveries, rolled-back state and incomplete rotation', () => {
  const before = deliver(deliver(initial, phone, phoneWrap, authority), pc, pcWrap, authority);
  const after = remove(authority, { device: 'B PC' });
  const checks = verified(after);
  const next = replacement;
  const rotated = rotate(before, { device: 'B PC' });
  assert.deepEqual(rotated.installed, []);
  refuseBoth(structuredClone(before), phone, phoneWrap, checks, 'rolled-back snapshot');
  refuseBoth(structuredClone(before), phone, next, checks, 'rotation pending');
  refuseBoth({ ...rotated, applied: before.applied }, phone, next, checks, 'generations not applied');
  refuseBoth({ ...rotated, installed: before.installed }, phone, next, checks, 'old installations survived');
  const partial = structuredClone(rotated);
  partial.applied[1].generation--;
  refuseBoth(partial, phone, next, checks, 'one rotation incomplete');
  refuseBoth(rotated, phone, { ...next, id: phoneWrap.id }, checks, 'old receipt reused after rotation');
  refuseBoth(rotated, phone, { ...next, key: 'oak' }, checks, 'old material with new generation');
  const restarted = structuredClone(deliver(rotated, phone, next, after));
  refuseBoth(restarted, phone, phoneWrap, checks, 'stale repeat');
  refuseBoth(restarted, pc, pcWrap, checks, 'revoked repeat');
  refuseBoth(restarted, pc, { ...pcWrap, id: 'w4', epoch: 13, generation: 7, key: 'fresh-oak' },
    checks, 'revoked recipient');
  for (const change of [{ epoch: 12 }, { generation: 6 }, { generation: 8 }, { key: 'oak' }]) {
    refuseBoth(restarted, phone, { ...next, ...change }, checks, JSON.stringify(change));
  }
  assert.equal(exchange('accept', restarted, phone, next, checks).result, 'duplicate');
});

test('creation requires explicit authorized first initialization without an established identity', () => {
  for (const [identity, explicit, authorized, result] of [
    [undefined, true, true, 'create'], [undefined, false, true, 'refuse'],
    [undefined, true, false, 'refuse'], ['oak', true, true, 'refuse'],
  ] as const) {
    assert.equal(keyDecision('uninitialized', identity, explicit, authorized), result);
  }
  assert.equal(keyDecision('available', 'oak', false, true), 'use');
  assert.equal(keyDecision('available', 'oak', false, false), 'refuse');
  for (const status of ['locked', 'missing', 'corrupt', 'revoked', 'lost'] as const) {
    assert.equal(keyDecision(status, undefined, true, true), status === 'locked' ? 'retry' : 'refuse');
    for (const explicit of [true, false]) {
      assert.equal(keyDecision(status, 'oak', explicit, true), status === 'locked' ? 'retry' : 'refuse');
    }
    refuseBoth(initial, phone, phoneWrap, { ...verified(authority), status }, status);
  }
});

// D3 eligibility only. Assume a complete inventory of Ada's copies and an independent
// reauthorization decision. No recovery mechanism, new key or restored ciphertext.
type LossDecision = { reauthorized?: boolean; rotationPending?: boolean; explicitRestart?: boolean };
function personalLoss(state: Authority, copies: string[], decision: LossDecision) {
  const personal = state.scopes.find(scope => scope.name === 'Ada')!;
  const history = copies.some(device => personal.holders.includes(device) && active(state, device));
  if (!history) {
    const restart = decision.explicitRestart && decision.reauthorized;
    return { history, generation: personal.generation + (restart ? 1 : 0),
      result: restart ? 'new identity' : 'unrecoverable' };
  }
  return { history, generation: personal.generation,
    result: decision.reauthorized && decision.rotationPending === false ? 'eligible for rewrap' : 'withhold' };
}

test('a surviving authorized copy, reauthorization and completed rotation are separate prerequisites', () => {
  const ready = { reauthorized: true, rotationPending: false };
  assert.deepEqual(personalLoss(authority, ['B PC'], ready),
    { history: true, generation: 3, result: 'eligible for rewrap' });
  assert.equal(personalLoss(authority, ['B PC'], { ...ready, reauthorized: false }).result, 'withhold');
  assert.equal(personalLoss(authority, ['B PC'], { ...ready, rotationPending: true }).result, 'withhold');
  assert.equal(personalLoss(authority, ['B PC'], { reauthorized: true }).result, 'withhold');
  const withdrawn = remove(authority, { delegation: 'Ada', holder: 'B PC' });
  assert.equal(personalLoss(withdrawn, ['B PC'], ready).history, false);
});

test('total personal loss survives explicit identity replacement and leaves admission independent', () => {
  const lost = { history: false, generation: 3, result: 'unrecoverable' };
  assert.deepEqual(personalLoss(authority, [], { reauthorized: true }), lost);
  assert.deepEqual(personalLoss(authority, [], { explicitRestart: true }), lost);
  assert.deepEqual(personalLoss(authority, ['C desk'], { reauthorized: true }), lost);
  assert.deepEqual(personalLoss(authority, [], { reauthorized: true, explicitRestart: true }),
    { history: false, generation: 4, result: 'new identity' });
  assert.ok(approve('B phone', 'B tablet', 'join-9'));
});

test('#267 stops CEO administration, grants in both directions and both humans’ own joins', () => {
  const one = structuredClone(authority);
  one.admissionKeys.delete('C desk');
  const lost = structuredClone(one);
  lost.admissionKeys.delete('C phone');
  for (const [approver, target, join] of [['A phone', 'A tablet', 'join-7'], ['B phone', 'B tablet', 'join-9']]) {
    assert.ok(approve(approver, target, join, one));
    assert.ok(!approve(approver, target, join, lost));
  }
  for (const sender of ['C desk', 'C phone']) {
    const intent = { ...phone, sender, operation: 'grant' };
    const grant = { ...phoneWrap, sender, operation: 'grant', proof: `proof-${sender}` };
    const saved = deliver(initial, intent, grant, authority);
    assert.ok(permits(authority, sender, 'admit'));
    assert.equal(permits(one, sender, 'admit'), sender === 'C phone');
    if (sender === 'C phone') deliver(empty(one), intent, grant, one);
    else refuseBoth(empty(one), intent, grant, verified(one), 'lost issuer only');
    assert.ok(!permits(lost, sender, 'admit'));
    refuseBoth(empty(lost), intent, grant, verified(lost), 'last key lost');
    refuseBoth({ ...saved, boundary: lost }, intent, grant, verified(lost), 'previous grant');
  }
  // All device proofs, role powers, data keys and existing holders remain intact.
  deliver(empty(lost), phone, phoneWrap, lost);
  lost.powers.set('B PC', ['legacy', 'admit', 'grant:company']);
  assert.ok(!permits(lost, 'B PC', 'admit'));
  assert.ok(!permits(lost, 'B PC', 'grant:company'));
  assert.ok(!approve('A phone', 'A tablet', 'join-7', lost));
});
