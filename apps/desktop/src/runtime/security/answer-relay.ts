// An approval request answered on another of the person's PCs (Umzug 21.11.2026, PCSEC H2): the request lives on the
// PC whose rules asked (security/service.ts, kept in its kv), its to-do travels to the PCs of the company's CEOs with its client id
// apr:<id> (devices/sync/tables.ts). An answer to that to-do on a PC that does not hold the request goes to the
// person's other online PCs as the peer method 'security.answer'; the one that holds it applies it like an answer given there (the
// change of a switch, the to-do closed – which travels back –, the asking agent woken) and the others say not_found.
// The first answer wins, as for an answer given twice on one PC: while one is on its way, and once a PC applied it, another
// one sends nothing. Delivered is what a PC says it applied. The to-do is dropped here only when every own PC was reached
// and none holds the request; with one out of reach it stays open and the person reads why. A request on
// another CEO's PC is theirs to answer: while such a PC is linked, an answer no own PC took leaves the to-do open.
// Owns: forwarding the answer, what became of it, and the receiving method. Never: answers for the person (the answering PC took the
// person's answer, tasks/human.ts), or takes an answer from another person's PC.

import type { RuntimeServices } from '../contracts.ts';
import type { ApprovalAnswer } from '../../shared/model/security-settings.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { isOwnPc, links } from '../devices/sync/home.ts';
import { approvalIdOf } from '../tasks/approval-todo.ts';

export const ANSWER_METHOD = 'security.answer';
const ANSWERS: readonly ApprovalAnswer[] = ['once', 'setting', 'place', 'decline'];
/** How long an online PC gets to say whether it holds the request. */
const ASK_MS = 15_000;

/** What became of an answer: a PC applied it, one that may hold the request is out of reach, only another CEO's PC can hold it, or none does. */
type Outcome = 'applied' | 'offline' | 'theirs' | 'none';
/** The answers on their way and those a PC applied, by request. */
const sent = new WeakMap<RuntimeServices['db'], Map<string, Promise<Outcome>>>();
function sentFrom(s: RuntimeServices): Map<string, Promise<Outcome>> {
  const here = sent.get(s.db) ?? new Map<string, Promise<Outcome>>();
  sent.set(s.db, here);
  return here;
}

/** Throws why an answer that no PC applied leaves the to-do open. */
export function refuseWaiting(outcome: Outcome | 'sent'): void {
  if (outcome === 'offline') throw new WorkforceError('unavailable', 'The PC that asked is not reachable right now; this request waits until it is back.');
  if (outcome === 'theirs') throw new WorkforceError('forbidden', 'None of your PCs is waiting for this answer. If another CEO\'s PC asked, only that CEO can answer.');
}

/** The to-do `view` just answered, once the PCs asked have said what became of the answer – or why it still waits; every other to-do as it is. */
export function answered(s: RuntimeServices, view: TaskView | undefined): TaskView | undefined | Promise<TaskView> {
  if (!view) return view;
  const outcome = sentFrom(s).get(approvalIdOf(s.db, view.id) ?? '');
  return outcome ? outcome.then((how) => { refuseWaiting(how); return s.tasks.get(view.id) ?? view; }) : view;
}

/**
 * Sends the answer to the person's own online PCs: 'sent' (`answered` tells what became of it; `gone` runs when none holds
 * the request), 'offline' (own PCs linked, none online now), 'theirs' (only another CEO's PC can hold it),
 * 'none' (no such PC is linked: the request is gone).
 */
export function relayAnswer(s: RuntimeServices, requestId: string, answer: ApprovalAnswer, gone: () => void): 'sent' | 'offline' | 'theirs' | 'none' {
  const answers = sentFrom(s);
  if (answers.has(requestId)) return 'sent';
  let ceo: string[] = [];
  try { ceo = links(s.db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record.id); } catch { ceo = []; }
  const own = ceo.filter((id) => isOwnPc(s.db, id));
  const others = own.length < ceo.length;
  if (!own.length) return others ? 'theirs' : 'none';
  const online = own.filter((id) => { try { return s.devices.online(id); } catch { return false; } });
  if (!online.length) return 'offline';
  answers.set(requestId, Promise.allSettled(online.map((id) => s.devices.call(id, ANSWER_METHOD, { id: requestId, answer }, undefined, ASK_MS))).then((results): Outcome => {
    if (results.some((result) => result.status === 'fulfilled')) return 'applied';
    const notHeld = online.length === own.length && results.every((result) => result.status === 'rejected' && (result.reason as { code?: string })?.code === 'not_found');
    if (notHeld && !others) { gone(); return 'none'; }
    s.log.warn('security answer not delivered', { id: requestId });
    return notHeld ? 'theirs' : 'offline';
  }).catch((error): Outcome => {
    s.log.warn('to-do of a security request not closed', { id: requestId, error: String(error) });
    return 'none';
  }).then((outcome) => {
    if (outcome !== 'applied') answers.delete(requestId); // the person may answer again
    return outcome;
  }));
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
