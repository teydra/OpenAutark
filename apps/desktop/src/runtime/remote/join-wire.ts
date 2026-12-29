// How the old request of a joining device travels (split off join.ts 29.12.2026): one step out and its answer back, the
// first address that answers, the grant in pieces, and the word that a request ended.
// Owns: the steps' times and tries. Never: what a step says, or whether its answer is right (join.ts).
// Goes with the server's half (PR 13).

import { WorkforceError } from '../../shared/errors.ts';
import { GRANT_MAX } from '../../shared/company/index.ts';
import { sas } from '../../shared/link/index.ts';
import { GRANT_PART } from './requests.ts';
import { pause, refusalOf, type Asked, type JoinDeps, type Outgoing } from './join-parts.ts';

export const STEP_TIMEOUT_MS = 15_000;
/** A long grant comes in pieces (requests.ts GRANT_PART), up to what openGrant takes. */
const PARTS_MAX = Math.ceil(GRANT_MAX / GRANT_PART);
/** One piece is asked for this often; past its burst the meeting server lets one request through every 2 s. */
const PART_TRIES = 4;
const PART_PAUSE_MS = 2_500;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class JoinWire {
  readonly #deps: Pick<JoinDeps, 'post' | 'timers' | 'log'>;
  constructor(deps: Pick<JoinDeps, 'post' | 'timers' | 'log'>) { this.#deps = deps; }

  async call(to: Asked, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const reply = (await this.#deps.post(to.address, body, { timeoutMs, signal })) as Record<string, unknown> | undefined;
    if (reply?.ok === true) return reply;
    throw refusalOf(to, reply?.error);
  }

  /** remote1 to the first address that answers; an answer (even a refusal) ends the search. */
  async postAny(addresses: string[], body: unknown, typed: boolean): Promise<{ reply: Record<string, unknown>; address: string }> {
    let last: unknown;
    for (const address of addresses) {
      try { return { reply: await this.call({ address, typed }, body, STEP_TIMEOUT_MS), address }; } catch (error) {
        if (error instanceof WorkforceError) throw error;
        last = error;
      }
    }
    this.#deps.log.warn('pairing request: no address answered', { error: errorText(last) });
    throw new WorkforceError('unavailable', 'The other device is not reachable.');
  }

  async tellCancel(out: Outgoing): Promise<unknown> {
    const body = { kind: 'remoteCancel', session: out.session, mac: await sas.mac(out.key, 'remote-cancel', out.session) };
    return this.#deps.post(out.address, body, { timeoutMs: 3_000 }).catch(() => undefined);
  }

  /** The sealed grant from its pieces, undefined when one does not come; only the whole opens. */
  async collect(out: Outgoing, parts: unknown): Promise<string | undefined> {
    if (!Number.isSafeInteger(parts) || (parts as number) < 1 || (parts as number) > PARTS_MAX) return undefined;
    let sealed = '';
    for (let part = 0, tries = 0; part < (parts as number);) {
      try {
        const body = { kind: 'remote3', session: out.session, part, mac: await sas.mac(out.key, 'remote-part', out.session, part) };
        const reply = await this.call(out, body, STEP_TIMEOUT_MS, out.abort.signal);
        if (reply.status !== 'part' || reply.part !== part || typeof reply.grant !== 'string') return undefined; // the request ended there
        sealed += reply.grant;
        part++;
        tries = 0;
      } catch (error) {
        if (out.abort.signal.aborted) return undefined;
        this.#deps.log.warn('pairing answer: a piece did not come', { part, of: parts, error: errorText(error) });
        if (++tries >= PART_TRIES) return undefined;
        await pause(this.#deps.timers, PART_PAUSE_MS, out.abort.signal);
      }
    }
    return sealed;
  }
}
