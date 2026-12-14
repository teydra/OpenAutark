/** Persist each returned state with compare-and-set on the previous generation.
 * This module is not wired to live providers or the desktop runtime. */
export type WriteIntentState =
  | { kind: 'queued' }
  | { kind: 'sending' }
  | { kind: 'applied' }
  | { kind: 'uncertain' }
  | { kind: 'conflict' }
  | { kind: 'failed' };

interface CreateIdentity {
  readonly accountId: string;
  readonly calendarId: string;
  readonly providerEventId: string;
  /** Opaque proof specific to this operation, independent of event existence. */
  readonly operationProof: string;
}

export interface CreateConfirmationRequest extends CreateIdentity {
  readonly intentId: string;
  /** Local generation echoed by the reader, independent of the provider record. */
  readonly generation: number;
}

export type CreateReadBack =
  | { readonly kind: 'not-found' | 'unknown' | 'unverified' | 'unavailable' }
  | (CreateConfirmationRequest & { readonly kind: 'verified-create' });

/** Trusted to read fresh evidence for this operation without making any writes. */
export type CreateConfirmationReader = (request: CreateConfirmationRequest) => Promise<CreateReadBack | undefined>;

export interface WriteIntent {
  /** Stable across every attempt at the same logical operation. */
  readonly id: string;
  /** Pinned before dispatch for creates that support reconciliation. */
  readonly create?: CreateIdentity;
  readonly creatorDeviceId: string;
  readonly generation: number;
  readonly state: WriteIntentState;
}

function advance(row: WriteIntent, state: WriteIntentState): WriteIntent {
  return { ...row, generation: row.generation + 1, state };
}

/** A caller may send only after successfully persisting this claim. */
export function claimWrite(row: WriteIntent, deviceId: string): WriteIntent | undefined {
  if (row.creatorDeviceId !== deviceId || row.state.kind !== 'queued') return;
  return advance(row, { kind: 'sending' });
}

export type WriteOutcome = Exclude<WriteIntentState, { kind: 'queued' | 'sending' }>;

/** Pass the generation of the persisted claim, not the current generation. */
export function settleWrite(row: WriteIntent, claimGeneration: number, outcome: WriteOutcome): WriteIntent | undefined {
  if (row.state.kind !== 'sending' || row.generation !== claimGeneration) return;
  return advance(row, outcome);
}

/** Creator startup only, before any worker starts. Never call on a live claim. */
export function recoverWrite(row: WriteIntent, deviceId: string): WriteIntent | undefined {
  if (row.creatorDeviceId !== deviceId || row.state.kind !== 'sending') return;
  return advance(row, { kind: 'uncertain' });
}

type CanonicalValue = string | number | boolean | null;

export interface TouchedField {
  readonly key: string;
  readonly base: CanonicalValue;
  readonly proposed: CanonicalValue;
  readonly remote: CanonicalValue;
}

export type PatchPlan =
  | { kind: 'converged' }
  | { kind: 'patch'; fields: readonly TouchedField[] }
  | { kind: 'conflict'; fields: readonly TouchedField[] };

/** Call only for field-based edits using a fresh provider snapshot.
 * A conflict blocks the whole patch. The caller must condition each write on
 * the version of that snapshot, not the original base version. */
export function planConditionalPatch(touched: readonly TouchedField[]): PatchPlan {
  const pending = touched.filter(({ base, proposed, remote }) => proposed !== base && proposed !== remote);
  const conflicts = pending.filter(({ base, remote }) => base !== remote);
  if (conflicts.length) return { kind: 'conflict', fields: conflicts };
  if (pending.length) return { kind: 'patch', fields: pending };
  return { kind: 'converged' };
}

export interface WriteIntentStore<Row extends WriteIntent> {
  read(id: string): Promise<Row | undefined>;
  /** Durable and atomic; false means there was no write to the store. */
  swap(id: string, generation: number, next: Row): Promise<boolean>;
}

/** Tested with a fake store and provider only. The store pins the operation
 * payload across generations; no provider adapter is wired here yet. */
export class WriteIntentWorker<Row extends WriteIntent> {
  private readonly deviceId: string;
  private readonly store: WriteIntentStore<Row>;
  private readonly send: (claim: Readonly<Row>) => Promise<WriteOutcome>;
  private readonly readCreate: CreateConfirmationReader | undefined;

  constructor(
    deviceId: string,
    store: WriteIntentStore<Row>,
    send: (claim: Readonly<Row>) => Promise<WriteOutcome>,
    readCreate?: CreateConfirmationReader,
  ) {
    this.deviceId = deviceId;
    this.store = store;
    this.send = send;
    this.readCreate = readCreate;
  }

  async dispatch(id: string): Promise<boolean> {
    const row = await this.store.read(id);
    if (!row) return false;
    const transition = claimWrite(row, this.deviceId);
    if (!transition) return false;
    const claim = { ...row, ...transition };
    if (!await this.store.swap(id, row.generation, claim)) return false;

    let outcome: WriteOutcome;
    try {
      outcome = await this.send(claim);
    } catch {
      // A transport error does not tell us whether the provider committed.
      outcome = { kind: 'uncertain' };
    }
    const settled = settleWrite(claim, claim.generation, outcome);
    if (settled) await this.store.swap(id, claim.generation, { ...claim, ...settled });
    return true;
  }

  /** Call after restart, before dispatch, on creator-owned orphaned claims. */
  async recover(id: string): Promise<boolean> {
    const row = await this.store.read(id);
    if (!row) return false;
    const transition = recoverWrite(row, this.deviceId);
    return transition ? this.store.swap(id, row.generation, { ...row, ...transition }) : false;
  }

  /** Only a fresh match can settle this uncertain generation. Never resend here. */
  async reconcileCreate(id: string): Promise<boolean> {
    if (!this.readCreate || typeof id !== 'string' || !id.trim()) return false;
    const row = await this.store.read(id);
    if (!row?.create || row.id !== id || row.creatorDeviceId !== this.deviceId ||
        row.state.kind !== 'uncertain') return false;

    const { generation } = row;
    const { accountId, calendarId, providerEventId, operationProof } = row.create;
    if ([accountId, calendarId, providerEventId, operationProof].some(
      value => typeof value !== 'string' || !value.trim(),
    )) return false;

    let result: CreateReadBack | undefined;
    try {
      result = await this.readCreate({
        intentId: row.id, generation, accountId, calendarId, providerEventId, operationProof,
      });
    } catch {
      return false;
    }
    if (result?.kind !== 'verified-create' || result.intentId !== row.id || result.generation !== generation ||
        result.accountId !== accountId || result.calendarId !== calendarId ||
        result.providerEventId !== providerEventId || result.operationProof !== operationProof) return false;

    const applied = advance(row, { kind: 'applied' });
    return this.store.swap(id, generation, { ...row, ...applied });
  }
}
