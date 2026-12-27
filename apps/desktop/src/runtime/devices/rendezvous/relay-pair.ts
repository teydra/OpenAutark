// A sealed pairing message that came through the meeting server: opened in arrival order; its answer (it may wait for a person)
// goes back whenever it is ready. Split out of relay-client.ts (its hard line limit) without a change in behaviour.
// Owns: opening it, sealing the answer, and that the answer fits the server. Never: what is asked, or the connection.

import type { Logger } from '../../contracts.ts';
import { PAIR_INFO, fromSender, openJson, sealJson, type Box } from '../../../shared/link/index.ts';
import type { RelayEvents } from './relay-shapes.ts';
import { FINGERPRINT, SOURCE_TAG, fitting } from './relay-wire.ts';

/** `send`: on the connection the message came from; false when that one ended. */
interface PairDeps { box: Promise<Box>; take(e: string): boolean; log: Logger; pair: RelayEvents['pair']; send(reply: Record<string, unknown>): boolean }

export async function pairIn(frame: Record<string, unknown>, { box, take, log, pair, send }: PairDeps): Promise<void> {
  const ref = frame.ref;
  const cipher = await fromSender(await box, frame.e, PAIR_INFO);
  const body = cipher ? await openJson(cipher, frame.c) : undefined;
  if (!cipher || body === undefined || typeof frame.from !== 'string' || !FINGERPRINT.test(frame.from) || !take(frame.e as string)) { send({ t: 'pairReply', ref, error: 'stale' }); return; }
  const source = typeof frame.src === 'string' && SOURCE_TAG.test(frame.src) ? frame.src : undefined;
  const answer = (reply: Record<string, unknown>) => {
    if (!send(reply)) log.warn('pairing answer not sent: the meeting server connection ended'); // the server told the asking device; its ref means nothing on a new connection
  };
  const tooLong = (bytes: number) => log.warn('pairing answer not sent: too long for the meeting server', { bytes });
  void pair(frame.from, body, source)
    .then(async (reply) => answer({ t: 'pairReply', ref, c: await sealJson(cipher, fitting(ref, reply, tooLong)) })) // sealed once: the cipher counts
    .catch(() => answer({ t: 'pairReply', ref, error: 'failed' }));
}
