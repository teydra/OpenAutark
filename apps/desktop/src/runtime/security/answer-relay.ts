// An approval request answered on another of the person's PCs (Umzug 21.11.2026, PCSEC H2): the request lives on the
// PC whose rules asked (security/service.ts, kept in its kv), its to-do travels to the PCs of the company's CEOs with its client id
// apr:<id> (devices/sync/tables.ts). An answer to that to-do on a PC that does not hold the request goes to the
// person's other online PCs as the peer method 'security.answer'; the one that holds it applies it like an answer given there (the
// change of a switch, the to-do closed – which travels back –, the asking agent woken) and the others say not_found.
// The first answer wins, as for an answer given twice on one PC. With own PCs linked but none online the answer is
// refused with that reason and the to-do stays open; when no PC holds it any more the to-do is dropped here. A request on
// another CEO's PC is theirs to answer: while such a PC is linked, an answer no own PC took leaves the to-do open.
// Owns: forwarding the answer and the receiving method. Never: answers for the person (the answering PC took the
// person's answer, tasks/human.ts), or takes an answer from another person's PC.

import type { RuntimeServices } from '../contracts.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isOwnPc, links } from '../devices/sync/home.ts';

export const ANSWER_METHOD = 'security.answer';
const ANSWERS: readonly ApprovalAnswer[] = ['once', 'setting', 'place', 'decline'];
/** How long an online PC gets to say whether it holds the request. */
const ASK_MS = 15_000;

/**
 * Sends the answer to the person's own online PCs: 'sent' (one of them will apply it; `gone` runs when none holds it),
 * 'offline' (own PCs linked, none online now), 'theirs' (only another CEO's PC can hold it),
 * 'none' (no such PC is linked: the request is gone).
 */
export function relayAnswer(s: RuntimeServices, requestId: string, answer: ApprovalAnswer, gone: () => void): 'sent' | 'offline' | 'theirs' | 'none' {
  let ceo: string[] = [];
  try { ceo = links(s.db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record.id); } catch { ceo = []; }
  const own = ceo.filter((id) => isOwnPc(s.db, id));
  const others = own.length < ceo.length;
  if (!own.length) return others ? 'theirs' : 'none';
  const online = own.filter((id) => { try { return s.devices.online(id); } catch { return false; } });
  if (!online.length) return 'offline';
  void Promise.allSettled(online.map((id) => s.devices.call(id, ANSWER_METHOD, { id: requestId, answer }, undefined, ASK_MS))).then((results) => {
    if (results.some((result) => result.status === 'fulfilled')) return;
    const notHeld = results.every((result) => result.status === 'rejected' && (result.reason as { code?: string })?.code === 'not_found');
    if (notHeld && !others) gone();
    else s.log.warn('security answer not delivered', { id: requestId });
  });
  return 'sent';
}

/** The peer method on the PC that holds the request: applies the answer given on another PC of the same person. */
export async function serveAnswer(s: RuntimeServices, params: unknown, from: string): Promise<{ ok: true }> {
  if (!isOwnPc(s.db, from)) throw new WorkforceError('forbidden', 'Security requests are answered only from the person\'s own PCs.');
  const p = (params ?? {}) as { id?: unknown; answer?: unknown };
  const answer = ANSWERS.find((one) => one === p.answer);
  if (typeof p.id !== 'string' || !p.id || p.id.length > 100 || !answer) throw new WorkforceError('bad_request', 'An answer names its request and one of its options.');
  s.security.answer(p.id, answer); // not_found when this PC does not hold it
  return { ok: true };
}
