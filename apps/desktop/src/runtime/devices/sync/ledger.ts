// What of the agents' records goes beside their units (identity-sync P6c, 30.11.2026; the entries themselves are units of
// the version-vector sync, kinds/record.ts). Mesh method 'sync.ledger', the CEO's own PCs only, never passed on: op 'fetch'
// (ledger-fetch.ts) – originals of named run items, for a PC an agent just came to (fetchOriginals; their blobs through
// blobs.ts needBlob) or a restore of a hidden item there – and op 'forget' (ledger-forget.ts) – the person's "Forget
// permanently" on every PC, owed to an offline one until its link-up (service.ts afterLinkUp). flushLedger is the leave: what
// changed in the record this moment goes now.
// Before identity-sync P6c this file pushed the records itself – cursors per PC, owed rows, branches of two PCs' work, the
// busy/settled announcements a takeover waited for; the units and their vectors replace all of it, and two devices' work
// merges by id.
// Owns: the 'sync.ledger' ops, flushLedger and fetchOriginals. Never: logs item text or sends a hidden row's original.

import type { RuntimeServices } from '../../contracts.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { blobIdsOf } from '../../context/ledger/originals.ts';
import { needBlob } from './blobs.ts';
import { isCeoPc } from './home.ts';
import { onlinePeers, pullItems, serveFetch } from './ledger-fetch.ts';
import { forgetHere } from './ledger-forget.ts';
import { lookAtRecord } from './kinds/record.ts';

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** Per database: the engine's push of what gathered, resolved once answered or failed (service.ts sets it). */
export const flushers = new WeakMap<object, () => Promise<void>>();

/** How long a leave waits for its record's push to be answered (a slow link: the new PC's hand-over wait, move.ts HANDOVER_MS, is longer). */
export const FLUSH_WAIT_MS = 20_000;

/** 'sync.ledger' from one of my PCs: originals of named run items, or a print to forget. */
export async function receiveLedger(s: RuntimeServices, params: unknown, from: string): Promise<unknown> {
  if (!isCeoPc(s.db, from)) throw new WorkforceError('forbidden', 'This PC takes no record request from that PC.');
  const message = (params ?? {}) as Record<string, unknown>;
  if (message.op === 'fetch') return serveFetch(s, message.agentId, message.ids);
  if (message.op === 'forget') return forgetHere(s, message.print);
  throw new WorkforceError('bad_request', 'Unknown record sync request.');
}

/**
 * The leave of an agent (agents/move.ts): what changed in the record this moment is stamped and goes now; resolves once that
 * push was answered (so the hand-over's answer never overtakes the record), failed, or after FLUSH_WAIT_MS. Never throws.
 */
export async function flushLedger(s: RuntimeServices, _agentId: string): Promise<void> {
  try {
    lookAtRecord(s.db);
    const pushed = flushers.get(s.db)?.();
    if (!pushed) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([pushed, new Promise<void>((resolve) => { timer = setTimeout(resolve, FLUSH_WAIT_MS); (timer as { unref?: () => void }).unref?.(); })]);
    clearTimeout(timer);
  } catch (error) {
    s.log.info('record not flushed', { error: errorText(error) });
  }
}

/** After this PC became `agentId`'s PC: pulls the originals of its kept and condensed rows that are missing here (any online CEO PC), then their blobs. Best effort. */
export async function fetchOriginals(s: RuntimeServices, agentId: string): Promise<void> {
  try {
    const missing = s.db.all<{ id: string }>(
      `SELECT DISTINCT substr(c.ref, 6) AS id FROM context_items c WHERE c.agent_id = ? AND c.state <> 'hidden' AND c.ref LIKE 'item:%'
         AND NOT EXISTS (SELECT 1 FROM run_items r WHERE r.id = substr(c.ref, 6))`, [agentId]).map((row) => row.id);
    await pullItems(s, agentId, missing, onlinePeers(s));
    if (!s.files || !s.paths) return;
    const held = s.db.all<{ data: string }>(
      `SELECT r.data FROM context_items c JOIN run_items r ON r.id = substr(c.ref, 6) WHERE c.agent_id = ? AND c.state <> 'hidden' AND c.ref LIKE 'item:%'`, [agentId]);
    for (const { data } of held) {
      let parsed: Record<string, unknown> = {};
      try { parsed = JSON.parse(data) as Record<string, unknown>; } catch { continue; }
      for (const blob of blobIdsOf(parsed)) await needBlob(s, blob);
    }
  } catch (error) {
    s.log.info('record originals not fetched', { agentId, error: errorText(error) });
  }
}
