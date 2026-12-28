// Orders for a plugin on other PCs, as plain rules: what a row says and what is none, which PC passes it to which, and what
// the PC it is for does with it. Two CEOs (Ada, Ben) with two PCs each, two members (Cleo with two PCs, Dan with one).
// Owns: these assertions only. Never: a sync, a store or a folder.

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  barIn, barOf, orderKey, orderState, readOrder, readOrderKey, readReport, readReportKey, reportKey, type Address, type Order, type Scope,
} from '../../../src/runtime/plugins/orders/order.ts';
import {
  cameNow, concerns, decide, orderPasses, ranked, reaches, reportPasses, type CameBy,
} from '../../../src/runtime/plugins/orders/rules.ts';
import { ACCESS, COMPANY, company, device, of, on, order, person, PIN } from './order-helpers.ts';

test('an order reads back as it was written, and its key says where, what and who', () => {
  for (const scope of [COMPANY, on('ab_C-9'), of('per_cleo'), of('1.2.3')]) {
    const one = order(scope, 'human');
    assert.deepEqual(readOrder(orderKey(one), JSON.parse(JSON.stringify(orderState(one)))), one);
    assert.deepEqual(readOrderKey(orderKey(one)), { scope, plugin: 'ada.clock', orderer: 'human' });
  }
  const pause: Order = { scope: COMPANY, plugin: 'ada.clock', orderer: 'human', id: 'f'.repeat(16), want: 'pause', device: 'ada-1' };
  assert.deepEqual(readOrder(orderKey(pause), orderState(pause)), pause);
});

test('an order waits for its PC and runs after Keep', () => {
  const { known, side } = company();
  const here = { self: side('ada-2'), secure: false };
  const one = order(on('ada-2'), 'human');
  const waiting = new Set(['ada-1']);
  known.held = (pc) => waiting.has(pc.key);
  assert.deepEqual(decide(one, 'human', here, known), { do: 'wait' });
  waiting.clear();
  assert.deepEqual(decide(one, 'human', here, known), { do: 'run', tell: false });
});

test('what is no order is none', () => {
  for (const key of ['', 'company', 'company/ada.clock', 'company/ada.clock/', 'company/../human', 'company/Ada.clock/human', 'company/clock/human',
    'device:/ada.clock/human', 'device:a/b/ada.clock/human', 'user:a b/ada.clock/human', 'all/ada.clock/human', 'company/ada.clock/human/x',
    'company/ada.clock/human\n', 'company:x/ada.clock/human', 'company/ada.con/human']) assert.equal(readOrderKey(key), undefined, JSON.stringify(key));
  const good = orderState(order(COMPANY, 'human'));
  const key = 'company/ada.clock/human';
  assert.ok(readOrder(key, good));
  for (const [why, state] of [
    ['nothing', null], ['a list', []], ['no id', { ...good, id: undefined }], ['a long id', { ...good, id: '0'.repeat(17) }],
    ['an unknown want', { ...good, want: 'run' }], ['an inherited want', { ...good, want: 'toString' }], ['no PC', { ...good, device: '' }],
    ['no version', { ...good, pin: undefined }], ['a branch for a commit', { ...good, pin: { ...PIN, commit: 'main' } }],
    ['a short hash', { ...good, pin: { ...PIN, hash: 'ab' } }], ['no access', { ...good, access: undefined }],
    ['half an access', { ...good, access: { dashboard: true, program: false } }], ['words for access', { ...good, access: { ...ACCESS, program: 'no' } }],
  ] as const) assert.equal(readOrder(key, state), undefined, why);
  const one = orderState(order(on('ada-2'), 'human'));
  assert.ok(readOrder('device:ada-2/ada.clock/human', one));
  for (const whose of [undefined, '', 'a b', 7]) assert.equal(readOrder('device:ada-2/ada.clock/human', { ...one, whose }), undefined, 'for one PC, but not whose');
  const more = readOrder(key, { ...good, whose: 'human', files: ['x.js'], pin: { ...PIN, repo: 'evil/x' }, access: { ...ACCESS, all: true } });
  assert.deepEqual(more, order(COMPANY, 'human'), 'what is not known here is left out');
});

test('a pause and a resume say which install they stand on; one that is no install makes no order, and a removal carries none', () => {
  const first = { id: 'a'.repeat(16), pin: PIN, access: ACCESS };
  const bare: Order = { scope: COMPANY, plugin: 'ada.clock', orderer: 'human', id: 'f'.repeat(16), want: 'pause', device: 'ada-1' };
  for (const want of ['pause', 'resume'] as const) {
    for (const one of [{ ...bare, want, first }, { ...bare, want, first: { ...first, show: ['ada-1'] } }]) {
      assert.deepEqual(readOrder(orderKey(one), JSON.parse(JSON.stringify(orderState(one)))), one);
    }
  }
  const state = { ...orderState(bare), first };
  assert.ok(readOrder(orderKey(bare), state));
  for (const [why, bad] of [
    ['a list', [first]], ['a word', 'a'.repeat(16)], ['no id', { ...first, id: undefined }], ['a long id', { ...first, id: '0'.repeat(17) }],
    ['itself', { ...first, id: bare.id }], ['no version', { ...first, pin: undefined }], ['a short hash', { ...first, pin: { ...PIN, hash: 'ab' } }], ['no access', { ...first, access: undefined }],
  ] as const) assert.equal(readOrder(orderKey(bare), { ...state, first: bad }), undefined, why);
  assert.deepEqual(readOrder(orderKey(bare), { ...state, want: 'remove' }), { ...bare, want: 'remove' });
});

test('what a person ordered for their own PCs came by nobody; an order for the company or of a CEO is written down', () => {
  const { side } = company();
  const ada = side('ada-2'), cleo = side('cleo-1');
  for (const scope of [on('ada-2'), of('human')]) assert.equal(cameNow(order(scope, 'human'), undefined, ada), undefined, scope.on);
  assert.deepEqual(cameNow(order(COMPANY, 'human'), undefined, ada), { orderer: 'human', on: 'company' });
  for (const scope of [on('cleo-1'), of('per_cleo'), COMPANY]) assert.deepEqual(cameNow(order(scope, 'human'), undefined, cleo), { orderer: 'human', on: scope.on });
  assert.equal(cameNow(order(COMPANY, 'human'), {}, cleo), undefined, 'what was hers stays hers');
  const close: CameBy = { orderer: 'human', on: 'device' }, wide: CameBy = { orderer: 'human', on: 'company' };
  assert.deepEqual(cameNow(order(COMPANY, 'human'), { came: close }, cleo), wide);
  assert.deepEqual(cameNow(order(on('cleo-1'), 'human'), { came: wide }, cleo), wide, 'for more PCs, never for fewer');
  assert.deepEqual(cameNow(order(on('cleo-1'), 'per_cleo'), { came: wide }, cleo), wide, 'her own order does not make it hers');
});

const BAR = { off: ['clock'], order: ['weather', 'Mein Plugin', 'clock'] };
const barOrder = (scope: Scope, orderer: string, of = 'ada-phone'): Order => {
  const { pin: _pin, access: _access, ...rest } = order(scope, orderer, { plugin: barOf(of), want: 'bar', bar: BAR });
  return rest;
};

test('an order can set the icon bar of one device, and names that device in its key', () => {
  for (const scope of [of('human'), on('ada-2')]) {
    const one = barOrder(scope, 'human');
    assert.deepEqual(readOrder(orderKey(one), JSON.parse(JSON.stringify(orderState(one)))), one);
    assert.equal(barIn(readOrderKey(orderKey(one))!.plugin), 'ada-phone');
  }
  assert.equal(barIn('ada.clock'), undefined);
  assert.equal(readOrderKey('company/bar:ada-phone/human'), undefined, 'nobody sets the bars of a whole company');
  for (const plugin of ['bar:', 'bar:a b', 'bar:a.b', 'bars:x']) assert.equal(readOrderKey(`user:human/${plugin}/human`), undefined, plugin);
  const key = 'user:human/bar:ada-phone/human';
  const good = orderState(barOrder(of('human'), 'human'));
  assert.ok(readOrder(key, good));
  assert.equal(readOrder('user:human/ada.clock/human', good), undefined, 'a plugin is no bar');
  assert.equal(readOrder(key, { ...good, want: 'pause' }), undefined, 'and a bar no plugin');
  for (const bar of [undefined, null, [], { off: [] }, { off: 'x', order: [] }, { off: ['../x'], order: [] }, { off: [], order: ['.hidden'] },
    { off: [], order: ['a/b'] }, { off: [], order: ['a\nb'] }, { off: [7], order: [] }, { off: [], order: Array(201).fill('x') }]) {
    assert.equal(readOrder(key, { ...good, bar }), undefined, JSON.stringify(bar)?.slice(0, 60));
  }
  assert.deepEqual(readOrder(key, { ...good, bar: { off: ['a', 'a'], order: ['b', 'a', 'b'], more: 1 } })?.bar, { off: ['a'], order: ['b', 'a'] });
});

test('a bar is set only by its own person, and needs no yes', () => {
  const { known, side } = company();
  const passes = (scope: Scope, orderer: string, from: string, to: string) => orderPasses(barOrder(scope, orderer), side(from), side(to), known);
  const at = (key: string, scope: Scope, orderer: string, passer: string | undefined, secure: boolean) =>
    decide(barOrder(scope, orderer), passer, { self: side(key), secure }, known);
  assert.equal(passes(of('human'), 'human', 'ada-1', 'ada-2'), 'yes');
  assert.equal(passes(of('per_cleo'), 'per_cleo', 'cleo-1', 'cleo-2'), 'yes');
  for (const [scope, from, to] of [[of('per_cleo'), 'ada-1', 'cleo-1'], [on('cleo-1'), 'ada-1', 'cleo-1'], [of('per_ben'), 'ada-1', 'ben-1'],
    [of('per_cleo'), 'ada-1', 'ada-2']] as const) assert.equal(passes(scope, 'human', from, to), 'no', `${from} to ${to}`);
  for (const secure of [false, true]) {
    assert.deepEqual(at('ada-2', of('human'), 'human', 'human', secure), { do: 'run', tell: false });
    assert.deepEqual(at('cleo-1', on('cleo-1'), 'human', 'human', secure), { do: 'end' });
    assert.deepEqual(at('ben-1', of('per_ben'), 'human', 'human', secure), { do: 'end' });
  }
});

test('a report reads back, and a line that is none falls out alone', () => {
  const lines = [
    { folder: 'clock', store: 'ada.clock', is: 'on', hash: PIN.hash, order: { id: '0'.repeat(16), stage: 'done' } },
    { folder: 'mine', is: 'paused' }, { folder: 'gone', is: 'absent', order: { id: '1'.repeat(16), stage: 'failed', why: 'space' } },
  ];
  const read = (plugins: unknown) => readReport('own', { plugins })?.plugins;
  assert.deepEqual(read(lines), lines);
  assert.deepEqual(read([...lines, null, { folder: '../x', is: 'on' }, { folder: 'x', is: 'burning' }]), lines);
  assert.deepEqual(read([{ folder: 'x', is: 'on', store: 'no', hash: 'no', words: 'Click here', order: { id: 'no', stage: 'done' } }]), [{ folder: 'x', is: 'on' }]);
  assert.deepEqual(read([{ folder: 'x', is: 'on', order: { id: '0'.repeat(16), stage: 'failed', why: 'Click here' } }]),
    [{ folder: 'x', is: 'on', order: { id: '0'.repeat(16), stage: 'failed' } }], 'words of its own never get through');
  for (const state of [null, {}, { plugins: 'x' }, { plugins: Array(501).fill({ folder: 'x', is: 'on' }) }]) assert.equal(readReport('own', state), undefined);
  assert.deepEqual(readReportKey(reportKey('ada-1', 'company')), { device: 'ada-1', side: 'company' });
  for (const key of ['ada-1', 'ada-1/', 'ada-1/all', 'a/b/own', '/own']) assert.equal(readReportKey(key), undefined, key);
});

test('my other PCs hear titles, dashboards and bars; the company only what came from the store', () => {
  const state = {
    plugins: [
      { folder: 'clock', store: 'ada.clock', is: 'on', title: 'Clock', dashboard: true, devices: 'phone' },
      { folder: 'mine', is: 'on', title: 'My own', dashboard: true, devices: 'car' },
      { folder: 'odd', is: 'on', title: 'two\nlines', dashboard: 'yes' },
    ],
    bars: { 'ada-1': BAR, 'ada-phone': { off: [], order: [] }, 'a b': BAR, broken: { off: 1, order: [] } },
  };
  assert.deepEqual(readReport('own', state), {
    plugins: [state.plugins[0], { folder: 'mine', is: 'on', title: 'My own', dashboard: true }, { folder: 'odd', is: 'on' }],
    bars: { 'ada-1': BAR, 'ada-phone': { off: [], order: [] } },
  });
  assert.deepEqual(readReport('company', state), { plugins: [{ folder: 'clock', store: 'ada.clock', is: 'on' }] });
  assert.deepEqual(readReport('own', { plugins: [], bars: { 'a b': BAR } }), { plugins: [] });
  const [done, more] = ['0123456789abcdef', Array(500).fill('00000000000000aa')];
  assert.deepEqual(readReport('own', { plugins: [], did: [done, 'no id', 7] }), { plugins: [], did: [done] }, 'which bars it is through with');
  assert.equal(readReport('own', { plugins: [], did: more })?.did?.length, 100);
  for (const did of [done, [], ['x'], { 0: done }]) assert.deepEqual(readReport('own', { plugins: [], did }), { plugins: [] });
  assert.deepEqual(readReport('company', { plugins: [], did: [done] }), { plugins: [] });
});

test('which PC passes an order to which', () => {
  const { known, side } = company();
  const passes = (scope: Scope, orderer: string, from: string, to: string) => orderPasses({ scope, plugin: 'ada.clock', orderer }, side(from), side(to), known);
  for (const [scope, orderer, from, to, want, why] of [
    [of('human'), 'human', 'ada-1', 'ada-2', 'yes', 'my own PCs'],
    [on('ada-2'), 'human', 'ada-1', 'ada-2', 'yes', 'one PC of mine'],
    [of('human'), 'human', 'ada-1', 'ben-1', 'no', 'what I order for myself stays with me'],
    [of('human'), 'human', 'ben-1', 'ada-1', 'no', 'nobody else brings me an order of my own'],
    [on('ada-2'), 'human', 'ada-1', 'cleo-1', 'no', 'a member never hears of it'],
    [of('per_cleo'), 'per_cleo', 'cleo-1', 'cleo-2', 'yes', "a member's own PCs"],
    [on('cleo-2'), 'per_cleo', 'cleo-1', 'ada-1', 'no', 'and no further'],
    [COMPANY, 'human', 'ada-1', 'ada-2', 'yes', 'the company, my other PC'],
    [COMPANY, 'human', 'ada-1', 'ben-1', 'yes', 'the company, another CEO'],
    [COMPANY, 'human', 'ada-1', 'cleo-1', 'yes', 'the company, a member'],
    [COMPANY, 'human', 'ben-1', 'dan-1', 'yes', 'another CEO passes it on to a member'],
    [COMPANY, 'human', 'ben-1', 'ben-2', 'yes', 'and to their own other PC, named as mine'],
    [COMPANY, 'per_ben', 'ada-1', 'ben-1', 'no', "a CEO's PC speaks for that CEO alone to another CEO"],
    [COMPANY, 'human', 'cleo-1', 'cleo-2', 'later', "a member's PC passes no CEO's order on"],
    [COMPANY, 'human', 'cleo-1', 'ada-2', 'later', 'to nobody'],
    [COMPANY, 'per_cleo', 'cleo-1', 'dan-1', 'later', 'and orders nothing for others'],
    [COMPANY, 'per_cleo', 'ada-1', 'dan-1', 'later', 'also when a CEO says a member ordered it'],
    [on('dan-1'), 'per_cleo', 'cleo-1', 'dan-1', 'later', "a member never reaches another member's PC"],
    [on('ada-1'), 'per_cleo', 'cleo-1', 'ada-1', 'later', "or a CEO's"],
    [on('dan-1'), 'human', 'ada-1', 'dan-1', 'yes', "a CEO's order for one PC of a member"],
    [on('dan-1'), 'human', 'ada-1', 'cleo-1', 'no', 'no other member hears of it'],
    [of('per_cleo'), 'human', 'ada-1', 'cleo-2', 'yes', "a CEO's order for all PCs of a member"],
    [of('per_cleo'), 'human', 'ada-1', 'ben-1', 'yes', 'another CEO hears of it and can pass it on'],
    [of('per_ben'), 'human', 'ada-1', 'ben-1', 'yes', 'a CEO suggests something to another'],
    [COMPANY, 'human', 'ada-1', 'ada-phone', 'no', 'a phone has no orders'],
    [COMPANY, 'human', 'ada-web', 'cleo-1', 'no', 'a browser sends none'],
    [COMPANY, '1.1.2', 'ada-1', 'cleo-1', 'no', 'an agent orders nothing'],
    [on('ada-phone'), 'human', 'ada-1', 'ada-2', 'no', 'no order for a phone'],
    [COMPANY, 'per_new', 'ada-1', 'cleo-1', 'later', 'somebody not known here yet'],
    [on('new-pc'), 'human', 'ada-1', 'ada-2', 'later', 'a PC not known here yet'],
  ] as const) assert.equal(passes(scope, orderer, from, to), want, why);
});

test('who left, or whose PC was taken out, passes and gets nothing', () => {
  const { users, devices, known, side } = company();
  const passes = (address: Address, from: string, to: string) => orderPasses(address, side(from), side(to), known);
  const mine: Address = { scope: COMPANY, plugin: 'ada.clock', orderer: 'human' };
  devices[4]!.removedAt = 1;
  assert.equal(passes(mine, 'ada-1', 'cleo-1'), 'no');
  assert.equal(passes({ ...mine, scope: on('cleo-1') }, 'ada-1', 'cleo-2'), 'no');
  users[1]!.status = 'removed';
  assert.equal(passes({ ...mine, orderer: 'per_ben' }, 'ada-1', 'ada-2'), 'no');
});

test('which PC passes a report to which', () => {
  const { known, side, devices } = company();
  const passes = (key: string, part: 'own' | 'company', from: string, to: string) => reportPasses({ device: key, side: part }, side(from), side(to), known);
  for (const [key, part, from, to, want, why] of [
    ['ada-1', 'own', 'ada-1', 'ada-2', 'yes', 'my own PCs see everything of mine'],
    ['ada-1', 'own', 'ada-1', 'ben-1', 'no', 'another CEO does not'],
    ['cleo-1', 'own', 'cleo-1', 'ada-1', 'no', "nor does a CEO see a member's own plugins"],
    ['cleo-1', 'company', 'cleo-1', 'ada-1', 'yes', 'only what the company ordered'],
    ['cleo-1', 'company', 'ada-1', 'ben-1', 'yes', 'which one CEO passes to the other'],
    ['dan-1', 'company', 'cleo-1', 'ada-1', 'no', "a member's PC speaks for no other PC"],
    ['ada-1', 'company', 'ada-1', 'cleo-1', 'no', 'and hears of none'],
    ['ada-1', 'own', 'ben-1', 'ada-2', 'no', "nobody else says how my PC is"],
    ['new-pc', 'company', 'ada-1', 'ben-1', 'later', 'a PC not known here yet'],
  ] as const) assert.equal(passes(key, part, from, to), want, why);
  devices[4]!.removedAt = 1;
  assert.equal(passes('cleo-1', 'company', 'ada-1', 'ben-1'), 'no');
});

test('what the PC an order is for does with it', () => {
  const { known, side } = company();
  const at = (key: string, one: Order, passer?: string, secure = false) => {
    const verdict = decide(one, passer, { self: side(key), secure }, known);
    return verdict.do === 'run' && verdict.tell ? 'run and tell' : verdict.do;
  };
  for (const [key, scope, orderer, passer, trust, secure, why] of [
    ['ada-2', of('human'), 'human', 'human', 'run', 'ask', 'my own PC'],
    ['ada-1', COMPANY, 'human', undefined, 'run', 'ask', 'the PC I ordered it on'],
    ['ada-2', COMPANY, 'human', 'human', 'run', 'ask', 'the company, my other PC'],
    ['cleo-1', COMPANY, 'human', 'human', 'run and tell', 'ask', "a member's PC"],
    ['cleo-1', COMPANY, 'human', 'per_ben', 'run and tell', 'ask', 'brought by the other CEO'],
    ['ben-1', COMPANY, 'human', 'human', 'ask', 'ask', "another CEO's PC"],
    ['ben-2', COMPANY, 'human', 'per_ben', 'ask', 'ask', "passed on by that CEO's own PC it stays the other's"],
    ['ben-1', on('ben-1'), 'human', 'human', 'ask', 'ask', 'named alone'],
    ['cleo-2', of('per_cleo'), 'per_cleo', 'per_cleo', 'run', 'ask', "a member's own order"],
    ['cleo-2', of('per_cleo'), 'per_cleo', 'human', 'end', 'end', 'which nobody else can bring'],
    ['cleo-1', COMPANY, 'per_cleo', undefined, 'end', 'end', 'a member orders nothing for the company, not even at home'],
    ['cleo-1', COMPANY, 'human', 'per_dan', 'end', 'end', 'a member brings nothing'],
    ['dan-1', on('dan-1'), 'per_cleo', 'per_cleo', 'end', 'end', 'a member orders nothing for others'],
    ['dan-1', on('cleo-1'), 'human', 'human', 'end', 'end', 'not for this PC'],
    ['dan-1', COMPANY, 'per_new', 'human', 'wait', 'wait', 'somebody not known here yet'],
  ] as const) {
    assert.equal(at(key, order(scope, orderer), passer), trust, why);
    assert.equal(at(key, order(scope, orderer), passer, true), secure, `${why}, Secure mode`);
  }
  for (const want of ['pause', 'resume', 'remove'] as const) {
    const gentle = (scope: Scope) => order(scope, 'human', { want, pin: undefined, access: undefined });
    assert.equal(at('ben-1', gentle(COMPANY), 'human'), 'ask', `${want}: another CEO decides alone about their PC`);
    assert.equal(at('cleo-1', gentle(COMPANY), 'human'), 'run and tell', want);
  }
});

test('what changed between the order and the moment it is carried out counts', () => {
  const at = (change: (w: ReturnType<typeof company>) => void, key = 'cleo-1', one = order(COMPANY, 'human'), passer = 'human') => {
    const w = company();
    change(w);
    return decide(one, passer, { self: w.side(key), secure: false }, w.known).do;
  };
  assert.equal(at(() => {}), 'run');
  assert.equal(at((w) => { w.devices[0]!.removedAt = 1; }), 'end', 'the PC it was ordered on was taken out');
  assert.equal(at((w) => { w.devices[0]!.user = 4; }), 'end', 'it was given away');
  assert.equal(at((w) => { w.devices.shift(); }), 'wait', 'it is not known here yet');
  assert.equal(at((w) => { w.users[0]!.role = 'member'; }), 'end', 'the orderer is no CEO any more');
  assert.equal(at((w) => { w.users[0]!.status = 'removed'; }), 'end', 'the orderer left');
  assert.equal(at((w) => { w.users[1]!.role = 'member'; }, 'cleo-1', order(COMPANY, 'human'), 'per_ben'), 'end', 'who brought it is no CEO any more');
  assert.equal(at((w) => { w.devices[4]!.commOnly = true; }), 'ask', 'no agent may work on this PC: a plugin comes only with a click here');
  assert.equal(at((w) => { w.users[2]!.role = 'ceo'; }), 'ask', 'the person here became a CEO');
  assert.equal(at((w) => { w.devices[1]!.user = 3; }, 'ada-2', order(of('human'), 'human')), 'end', 'this PC was given to somebody else');
  assert.equal(at(() => {}, 'cleo-1', order(on('cleo-1'), 'human')), 'run', 'for this PC alone');
  assert.equal(at((w) => { w.devices[4]!.user = 4; }, 'cleo-1', order(on('cleo-1'), 'human')), 'end', 'it was meant for the person who had this PC before');
  assert.equal(at((w) => { w.devices[4]!.user = 4; }), 'run', 'the whole company includes whoever has it now');
});

test('of several orders about one plugin my own counts first, then the one that means this PC most closely', () => {
  const { side } = company();
  const names = (key: string, ...orders: Order[]) => ranked(orders, side(key)).map(orderKey);
  assert.deepEqual(names('ada-2', order(COMPANY, 'human'), order(of('human'), 'human'), order(on('ada-2'), 'human')),
    ['device:ada-2/ada.clock/human', 'user:human/ada.clock/human', 'company/ada.clock/human']);
  assert.deepEqual(names('cleo-1', order(on('cleo-1'), 'human'), order(COMPANY, 'per_ben'), order(COMPANY, 'human'), order(of('per_cleo'), 'per_cleo')),
    ['user:per_cleo/ada.clock/per_cleo', 'device:cleo-1/ada.clock/human', 'company/ada.clock/human', 'company/ada.clock/per_ben']);
  assert.ok(concerns(COMPANY, side('dan-1')) && !concerns(COMPANY, side('ada-phone')) && !concerns(of('human'), side('ben-1')));
});

test('an order to remove reaches only what it may', () => {
  const { side } = company();
  const at = (key: string, scope: Scope, orderer: string, came?: CameBy) => reaches({ scope, plugin: 'ada.clock', orderer }, came, side(key));
  assert.equal(at('ada-2', of('human'), 'human'), true, 'I remove from my PCs what I like');
  assert.equal(at('ada-2', on('ada-2'), 'human', { on: 'company', orderer: 'per_ben' }), true);
  assert.equal(at('ada-2', COMPANY, 'human'), false, '"in the whole company" leaves what I installed here myself');
  assert.equal(at('cleo-1', COMPANY, 'human'), false, 'and what a member installed');
  assert.equal(at('cleo-1', on('cleo-1'), 'human', { on: 'user', orderer: 'per_cleo' }), false, 'or ordered for their own PCs');
  assert.equal(at('cleo-1', COMPANY, 'human', { on: 'company', orderer: 'per_ben' }), true, 'one CEO takes back what another ordered');
  assert.equal(at('cleo-1', on('cleo-1'), 'human', { on: 'company', orderer: 'human' }), true, 'on one PC less');
  assert.equal(at('cleo-1', COMPANY, 'human', { on: 'device', orderer: 'human' }), false, 'what was ordered for this PC alone stays');
});
