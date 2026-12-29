// A headless runtime's first start with a join code (2.1.87, 21.12.2026: `runtime-cli --join <code>` or AUTARK_JOIN – a
// cloud PC, a server): it asks the company once and waits for its answer, which needs nobody there (remote/invites.ts).
// A start that is in a company already skips it, so a restart with the same environment changes nothing. Each outcome is
// one line for the console – never the code, which a log or a screen would keep.
// Owns: the start's join attempt and its lines. Never: the handshake (join.ts), the code's checks (on the device that made it).

import { WorkforceError } from '../../shared/errors.ts';
import { isInvite } from '../../shared/company/index.ts';
import type { RemoteOutgoing, RemoteState } from '../../shared/model/remote.ts';
import { NO_INVITE_DEVICE } from './find.ts';

export interface HeadlessJoinDeps {
  remote: { ids(): { companyId?: string }; keyReady?(): Promise<boolean>; connect(input: { code: string }): Promise<RemoteOutgoing>; state(): RemoteState };
  line(text: string): void;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export type HeadlessJoinResult = 'already' | 'joined' | 'failed';

/** How long the device that made the code may be unreachable at the start (the relays still connecting, the PC waking). */
export const FIND_FOR_MS = 3 * 60_000;
const FIND_EVERY_MS = 10_000;
/** The answer's longest way: a request lives 5 minutes, and the grant comes in pieces. */
const ANSWER_FOR_MS = 7 * 60_000;
const POLL_MS = 1_000;
const DONE: ReadonlySet<RemoteOutgoing['status']> = new Set(['accepted', 'declined', 'expired', 'failed', 'cancelled']);

/** What is in the way, without the code. */
const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** No device of the company reachable yet – the one case another try a little later can change. */
const notYet = (error: unknown) => error instanceof WorkforceError && (error.code === 'unavailable' || (error.code === 'not_found' && error.message === NO_INVITE_DEVICE));

export async function joinOnStart(deps: HeadlessJoinDeps, code: string): Promise<HeadlessJoinResult> {
  const ready = await deps.remote.keyReady?.().catch(() => false); // a joined runtime's key, before its Company ID is read
  const companyId = deps.remote.ids().companyId;
  if (companyId || ready) {
    deps.line(`[join] this runtime is in ${companyId ? `company ${companyId}` : 'a company'} already – the join code is not used.`);
    return 'already';
  }
  if (!isInvite(code)) {
    deps.line('[join] this is not a join code (it starts with AJ1-). Make one with devices.invite on a device of the company.');
    return 'failed';
  }
  const findUntil = deps.now() + FIND_FOR_MS;
  const again = async (why: string) => {
    if (!said) deps.line(`[join] ${why} Trying again for ${Math.round(FIND_FOR_MS / 60_000)} minutes.`);
    said = true;
    await deps.sleep(FIND_EVERY_MS);
  };
  let out: RemoteOutgoing | undefined;
  let said = false, answerUntil = 0;
  for (;;) {
    if (!out) {
      try {
        out = await deps.remote.connect({ code });
        if (!said) deps.line(`[join] asked ${out.company ?? 'the company'} through ${out.name ?? 'one of its devices'} – waiting for its answer.`);
        answerUntil = deps.now() + ANSWER_FOR_MS;
      } catch (error) {
        if (!notYet(error) || deps.now() >= findUntil) {
          deps.line(`[join] failed: ${textOf(error)}`);
          return 'failed';
        }
        await again(textOf(error));
        continue;
      }
    }
    const request = deps.remote.state().outgoing;
    if (request && request.id === out.id && DONE.has(request.status)) {
      if (request.status === 'accepted') {
        deps.line(`[join] joined ${request.company ?? 'the company'} (company ${deps.remote.ids().companyId ?? request.typed}) through ${request.name ?? 'one of its devices'}.`);
        return 'joined';
      }
      if (request.reason === NO_INVITE_DEVICE && deps.now() < findUntil) { // it asked, and nobody was there
        out = undefined;
        await again(request.reason);
        continue;
      }
      deps.line(`[join] failed (${request.status}): ${request.reason ?? 'the request ended.'}`);
      return 'failed';
    }
    if (!request || request.id !== out.id) {
      deps.line('[join] failed: the request ended without an answer.');
      return 'failed';
    }
    if (deps.now() >= answerUntil) {
      deps.line('[join] failed: no answer from the company in time.');
      return 'failed';
    }
    await deps.sleep(POLL_MS);
  }
}
