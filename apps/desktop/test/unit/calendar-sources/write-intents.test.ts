import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WriteIntentWorker, claimWrite, planConditionalPatch, recoverWrite, settleWrite } from './write-intents.ts';
import type {
  CreateConfirmationReader, CreateConfirmationRequest, CreateReadBack, WriteIntent, WriteIntentStore,
} from './write-intents.ts';

const queued: WriteIntent = { id: 'invented-event-create', creatorDeviceId: 'desk', generation: 0, state: { kind: 'queued' } };

test('only the creator can claim; compare-and-set admits one of two workers', () => {
  let persisted = queued;
  const cas = (previous: WriteIntent, next: WriteIntent) => {
    if (persisted.generation !== previous.generation) return false;
    persisted = next;
    return true;
  };
  assert.equal(claimWrite(queued, 'phone'), undefined);
  const a = claimWrite(queued, 'desk');
  const b = claimWrite(queued, 'desk');
  assert.ok(a && b);
  assert.equal(cas(queued, a), true);
  assert.equal(cas(queued, b), false);
  assert.equal(claimWrite(persisted, 'desk'), undefined);
  assert.equal(settleWrite(persisted, a.generation, { kind: 'applied' })?.state.kind, 'applied');
});

test('restart after a remote commit but before acknowledgement does not authorize a resend', () => {
  const claimed = claimWrite(queued, 'desk');
  assert.ok(claimed);
  // A fake provider has committed and sent the invitation; only the claim survives locally.
  const reloaded = structuredClone(claimed);
  assert.equal(recoverWrite(reloaded, 'phone'), undefined);
  const recovered = recoverWrite(reloaded, 'desk');
  assert.ok(recovered);
  assert.equal(recovered.id, queued.id);
  assert.equal(recovered.state.kind, 'uncertain');
  assert.equal(claimWrite(recovered, 'desk'), undefined);
  assert.equal(claimWrite(recovered, 'phone'), undefined);
  assert.equal(settleWrite(recovered, claimed.generation, { kind: 'applied' }), undefined);
});

test('disjoint edits survive and an already-applied field is not sent again', () => {
  const title = { key: 'title', base: 'Invented', proposed: 'New title', remote: 'Invented' };
  const time = { key: 'time', base: 1, proposed: 1, remote: 2 };
  const place = { key: 'place', base: null, proposed: 'Test room', remote: 'Test room' };
  assert.deepEqual(planConditionalPatch([title, time, place]), { kind: 'patch', fields: [title] });
  assert.deepEqual(planConditionalPatch([place]), { kind: 'converged' });
});

test('overlap blocks the entire patch, including disjoint fields', () => {
  const title = { key: 'title', base: 'Invented', proposed: 'Local edit', remote: 'Remote edit' };
  const place = { key: 'place', base: null, proposed: 'Test room', remote: null };
  assert.deepEqual(planConditionalPatch([title, place]), { kind: 'conflict', fields: [title] });
});

function fakeStore(initial: WriteIntent): WriteIntentStore<WriteIntent> {
  let persisted = structuredClone(initial);
  return {
    async read(id) { return persisted.id === id ? structuredClone(persisted) : undefined; },
    async swap(id, generation, next) {
      if (persisted.id !== id || persisted.generation !== generation) return false;
      persisted = structuredClone(next);
      return true;
    },
  };
}

const create = {
  accountId: 'account-a', calendarId: 'calendar-a', providerEventId: 'event-a', operationProof: 'create-a',
};

async function recoverRecordedCreate() {
  const store = fakeStore({ ...queued, create });
  const events: (typeof create & { intentId: string })[] = [];
  const reads: CreateConfirmationRequest[] = [];
  let invitations = 0;
  const assertSingleCreate = () => {
    assert.deepEqual(events, [{ intentId: queued.id, ...create }]);
    assert.equal(invitations, 1);
  };
  const send = async (claim: Readonly<WriteIntent>) => {
    assert.ok(claim.create);
    events.push({ intentId: claim.id, ...claim.create });
    invitations++;
    return { kind: 'applied' } as const;
  };
  const readCreate: CreateConfirmationReader = async request => {
    reads.push(request);
    const recorded = events.find(event => event.accountId === request.accountId &&
      event.calendarId === request.calendarId && event.providerEventId === request.providerEventId);
    if (!recorded) return { kind: 'not-found' };
    return { kind: 'verified-create', ...recorded, generation: request.generation };
  };
  // Only the first acknowledgement fails, as if the process died after sending.
  const interruptedStore = {
    ...store,
    async swap(id: string, generation: number, next: WriteIntent) {
      if (next.state.kind === 'applied') {
        assertSingleCreate();
        throw new Error('died before durable acknowledgement');
      }
      return store.swap(id, generation, next);
    },
  };
  const first = new WriteIntentWorker('desk', interruptedStore, send, readCreate);
  const replica = new WriteIntentWorker('phone', store, send, readCreate);
  assert.equal(await replica.dispatch(queued.id), false);
  await assert.rejects(first.dispatch(queued.id), /durable acknowledgement/);
  assert.equal((await store.read(queued.id))?.state.kind, 'sending');
  const creator = new WriteIntentWorker('desk', store, send, readCreate);
  assert.deepEqual(await Promise.all([creator.recover(queued.id), replica.recover(queued.id)]), [true, false]);
  assert.deepEqual(await Promise.all([creator.dispatch(queued.id), replica.dispatch(queued.id)]), [false, false]);
  const recovered = await store.read(queued.id);
  assert.ok(recovered && recovered.state.kind === 'uncertain');

  assert.equal(await replica.reconcileCreate(queued.id), false);
  assert.deepEqual(reads, []);
  return { store, send, readCreate, reads, creator, replica, recovered, assertSingleCreate };
}

test('after lost acknowledgement and restart the creator reads the one recorded create without another invitation', async () => {
  const { store, reads, creator, replica, recovered, assertSingleCreate } = await recoverRecordedCreate();
  assert.equal(await creator.reconcileCreate(queued.id), true);
  assert.equal(await creator.reconcileCreate(queued.id), false);
  assert.deepEqual(reads, [{ intentId: queued.id, ...create, generation: recovered.generation }]);
  assert.deepEqual(await store.read(queued.id), {
    ...recovered, generation: recovered.generation + 1, state: { kind: 'applied' },
  });
  assert.deepEqual(await Promise.all([creator.dispatch(queued.id), replica.dispatch(queued.id)]), [false, false]);
  assertSingleCreate();
});

const uncertain: WriteIntent = { ...queued, create, generation: 2, state: { kind: 'uncertain' } };
const match = { kind: 'verified-create', intentId: queued.id, generation: uncertain.generation, ...create } as const;
const unexpectedSend = async () => assert.fail('unexpected send');

test('after lost acknowledgement only one of two creator confirmations settles the recorded create across restarts', async () => {
  const { store, send, readCreate, reads, creator, replica, assertSingleCreate } = await recoverRecordedCreate();
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const staleSwaps: number[] = [];
  const delayed = new WriteIntentWorker('desk', {
    ...store,
    async swap(id, generation, next) {
      staleSwaps.push(generation);
      return store.swap(id, generation, next);
    },
  }, send, async request => {
    const evidence = await readCreate(request);
    held.resolve();
    await release.promise;
    return evidence;
  });

  const pending = delayed.reconcileCreate(queued.id);
  await held.promise;
  const request = { intentId: queued.id, ...create, generation: uncertain.generation };
  assert.equal(await replica.reconcileCreate(queued.id), false);
  assert.deepEqual(reads, [request]);
  assert.deepEqual(await store.read(queued.id), uncertain);
  assert.equal(await creator.reconcileCreate(queued.id), true);
  const applied = { ...uncertain, generation: uncertain.generation + 1, state: { kind: 'applied' } };
  assert.deepEqual(await store.read(queued.id), applied);
  release.resolve();
  assert.equal(await pending, false);
  assert.deepEqual(staleSwaps, [uncertain.generation]);
  assert.deepEqual(await store.read(queued.id), applied);
  assert.deepEqual(await Promise.all([delayed.dispatch(queued.id), replica.dispatch(queued.id)]), [false, false]);

  const restarted = new WriteIntentWorker('desk', store, send, readCreate);
  assert.equal(await restarted.recover(queued.id), false);
  assert.equal(await restarted.reconcileCreate(queued.id), false);
  assert.equal(await restarted.dispatch(queued.id), false);
  assert.deepEqual(await store.read(queued.id), applied);
  assert.deepEqual(reads, [request, request]);
  assertSingleCreate();
});

test('missing, inconclusive or mismatched evidence leaves the uncertain create unchanged', async () => {
  const store = fakeStore(uncertain);
  const rejected: (CreateReadBack | undefined)[] = [
    undefined, { kind: 'not-found' }, { kind: 'unknown' }, { kind: 'unavailable' },
    { ...match, kind: 'unverified' },
    { ...match, intentId: 'another-create' },
    { ...match, generation: uncertain.generation - 1 },
    { ...match, accountId: 'account-b' },
    { ...match, calendarId: 'calendar-b' },
    { ...match, providerEventId: 'event-b' },
    { ...match, operationProof: 'create-b' },
    { ...match, operationProof: create.operationProof + ' ' },
    { ...match, operationProof: '' },
  ];
  let reads = 0;
  const worker = new WriteIntentWorker('desk', store, unexpectedSend, async () => rejected[reads++]);
  for (let i = 0; i < rejected.length; i++) {
    assert.equal(await worker.reconcileCreate(queued.id), false);
    assert.equal(reads, i + 1);
    assert.deepEqual(await store.read(queued.id), uncertain);
  }
  assert.equal(await worker.dispatch(queued.id), false);
});

test('a missing or throwing confirmation reader leaves the create uncertain', async () => {
  const store = fakeStore(uncertain);
  const withoutReader = new WriteIntentWorker('desk', store, unexpectedSend);
  assert.equal(await withoutReader.reconcileCreate(queued.id), false);
  let reads = 0;
  const worker = new WriteIntentWorker('desk', store, unexpectedSend, async () => {
    reads++;
    throw new Error('confirmation unavailable');
  });
  assert.equal(await worker.reconcileCreate(queued.id), false);
  assert.equal(reads, 1);
  assert.deepEqual(await store.read(queued.id), uncertain);
  assert.equal(await worker.dispatch(queued.id), false);
});

test('ineligible intents never reach the confirmation reader', async () => {
  const rows: WriteIntent[] = [
    { ...uncertain, id: ' ' },
    { ...uncertain, state: { kind: 'queued' } },
    { ...uncertain, state: { kind: 'sending' } },
    { ...uncertain, state: { kind: 'applied' } },
    { ...uncertain, state: { kind: 'conflict' } },
    { ...uncertain, state: { kind: 'failed' } },
    { ...queued, generation: uncertain.generation, state: { kind: 'uncertain' } },
    { ...uncertain, create: { ...create, accountId: '' } },
    { ...uncertain, create: { ...create, calendarId: ' ' } },
    { ...uncertain, create: { ...create, providerEventId: '' } },
    { ...uncertain, create: { ...create, operationProof: ' ' } },
  ];
  let reads = 0;
  const readCreate = async () => {
    reads++;
    return match;
  };
  const worker = new WriteIntentWorker('desk', fakeStore(uncertain), unexpectedSend, readCreate);
  assert.equal(await worker.reconcileCreate('missing-intent'), false);
  for (const row of rows) {
    const store = fakeStore(row);
    const owner = new WriteIntentWorker('desk', store, unexpectedSend, readCreate);
    assert.equal(await owner.reconcileCreate(row.id), false);
    assert.deepEqual(await store.read(row.id), row);
  }
  assert.equal(reads, 0);
});

test('a generation change during confirmation requires an independent read of the newer generation', async () => {
  const store = fakeStore(uncertain);
  const newer = { ...uncertain, generation: uncertain.generation + 1 };
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<CreateReadBack>();
  const reads: number[] = [];
  const swaps: number[] = [];
  const worker = new WriteIntentWorker('desk', {
    ...store,
    async swap(id, generation, next) {
      swaps.push(generation);
      return store.swap(id, generation, next);
    },
  }, unexpectedSend, async ({ generation }) => {
    reads.push(generation);
    if (reads.length === 1) {
      started.resolve();
      return pending.promise;
    }
    return { ...match, generation };
  });

  const first = worker.reconcileCreate(queued.id);
  await started.promise;
  assert.equal(await store.swap(queued.id, uncertain.generation, newer), true);
  pending.resolve(match);
  assert.equal(await first, false);
  assert.deepEqual(swaps, [uncertain.generation]);
  assert.deepEqual(await store.read(queued.id), newer);

  assert.equal(await worker.reconcileCreate(queued.id), true);
  assert.deepEqual(reads, [uncertain.generation, newer.generation]);
  assert.deepEqual(swaps, [uncertain.generation, newer.generation]);
  assert.deepEqual(await store.read(queued.id), {
    ...newer, generation: newer.generation + 1, state: { kind: 'applied' },
  });
});

test('contending dispatches send once; ambiguity does not become a failed or retryable write', async () => {
  const store = fakeStore(queued);
  let attempts = 0;
  const worker = new WriteIntentWorker('desk', store, async () => {
    attempts++;
    throw new Error('response lost');
  });
  const result = await Promise.all([worker.dispatch(queued.id), worker.dispatch(queued.id)]);
  assert.equal(result.filter(Boolean).length, 1);
  assert.equal(attempts, 1);
  assert.equal((await store.read(queued.id))?.state.kind, 'uncertain');
  assert.equal(await worker.dispatch(queued.id), false);
});
