// An agent's last request, whole, for whoever opens the Context view (CEO 23.12.2026): it lies on the PC that sent it, the
// others know only which one that is (context/model-request.ts) and ask for the text at that moment (peer method agents.context,
// between the PCs of one person: it holds what the agent read in their chats, which another CEO need not see). A phone asks
// the PC it is linked to, which does the same. A request for another CEO's own chat (chat/own-pair.ts) shows its summary only.
// Owns: that question and its answer. Never: keeps a copy of the answer or dials a PC that is not online.

import type { ContextPart } from '../../shared/api/methods.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { ownChats } from '../chat/own-pair.ts';
import { heardPrivateCall } from '../knowledge/acl.ts';
import type { RuntimeServices } from '../contracts.ts';
import { DevicesRepo } from '../devices/repo.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { selfId } from '../devices/sync/home.ts';
import { modelRequest, recordedOn } from './model-request.ts';

export const CONTEXT_METHOD = 'agents.context';
const ASK_MS = 30_000; // up to 2 MB, also over a slow link

/** Refuses the text of a request that was made in a chat `theirs` names. Only the PC that ran the turn knows its chat. */
function notTheirs(s: RuntimeServices, id: string, theirs: (chat: string) => boolean): void {
  const runId = modelRequest(s, id, true)[0]?.runId;
  const chat = runId && s.runs.get(runId)?.conversationId;
  if (chat && theirs(chat)) throw new WorkforceError('forbidden', 'This agent last worked in another CEO\'s own chat. What it read there is shown to that CEO only.');
}

/** The agent's last request, from the PC that has it. `summary`: which one it was, without its text, always from here. `theirs`: another CEO's own chat, for who asks. */
export async function agentContext(s: RuntimeServices, id: string, summary = false, theirs?: (chat: string) => boolean): Promise<ContextPart[]> {
  if (!summary && theirs) notTheirs(s, id, theirs);
  const pc = summary ? undefined : recordedOn(s, id);
  if (!pc) return modelRequest(s, id, summary);
  const here = pc === selfId(s.db), name = here ? 'this PC' : new DevicesRepo(s.db).get(pc)?.name ?? 'another PC';
  if (!here && !s.devices.online(pc)) throw new WorkforceError('unavailable', `This context is on ${name}, which can't be reached right now. It shows here as soon as that PC is online.`, { details: { deviceId: pc, reachable: false } });
  const answer = here ? null : (await s.devices.call(pc, CONTEXT_METHOD, { id }, undefined, ASK_MS)) as { parts?: ContextPart[] } | null;
  // It was there: an empty answer must not read as "nothing sent yet".
  if (!Array.isArray(answer?.parts) || !answer.parts[0]?.text) throw new WorkforceError('unavailable', `The text of this context is no longer on ${name}. It shows here again after the agent's next turn.`);
  return answer.parts;
}

/** Answers this person's other PCs on `mesh`: only with what was recorded here, so a question never travels on. */
export function startContextAnswers(s: RuntimeServices, mesh: { register(method: string, handler: PeerHandler, kinds: readonly ['ceo']): void }): void {
  mesh.register(CONTEXT_METHOD, async (params) => {
    const { id } = (params ?? {}) as { id?: unknown };
    if (typeof id !== 'string') throw new WorkforceError('bad_request', 'Which agent?');
    // Who asks over there is unknown here, so the text of an agent that heard a private call stays on this PC.
    if (heardPrivateCall(s.db, id)) throw new WorkforceError('forbidden', 'This agent has been in a private phone call. Its full context is shown on the PC it runs on only.');
    const own = ownChats(s); // the PC that asks is the same CEO's
    if (own) notTheirs(s, id, own.theirs);
    return { parts: recordedOn(s, id) ? [] : modelRequest(s, id) };
  }, ['ceo']);
}
