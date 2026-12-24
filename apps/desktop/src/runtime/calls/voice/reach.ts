// 8.1.22: a person's Join takes their running call from its device on another PC, and that device's live voice ends the moment
// the call changes hands. Only this PC can then connect a new one. So before it takes the call it asks whether the voice's
// provider can be reached from here at all; when not, nothing is taken: the voice goes on where it runs and the person reads why.
// The question is one bare request to the provider's host – no login, nothing of the call. Any answer, also a refusal, is a way
// through: whether the login may speak is known only when the voice opens.
// Owns: that question, when it is asked and its sentence. Never: takes a call or opens a voice.

import { WorkforceError } from '../../../shared/errors.ts';
import { callHolder, callState, type CallDevice, type CallRecord } from '../../../shared/model/call.ts';
import { PERSON_CAN_ACT, VOICE_SERVICE } from '../../../shared/model/voice-line.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { attachKind } from '../call-attach.ts';
import { quiet, thisPc } from '../call-row.ts';
import type { EngineCandidate } from './engine-choice.ts';
import { CODEX_CALLS_URL, LIVE_SESSIONS_URL, type LiveFetch } from './live-webrtc.ts';

/** How long the question may take: the voice still runs on the other device, so the person waits for nothing but the move. */
export const REACH_MS = 5_000;

/** The host each WebRTC voice is created at. A socket voice is not asked for. */
const HOST: Partial<Record<EngineCandidate['offer']['id'], string>> = { 'codex-live': new URL(CODEX_CALLS_URL).origin, 'gpt-live': new URL(LIVE_SESSIONS_URL).origin };

async function answers(url: string, fetch: LiveFetch): Promise<boolean> {
  try { await fetch(url, { method: 'HEAD', headers: {}, redirect: 'manual', signal: AbortSignal.timeout(REACH_MS) }); return true; } catch { return false; }
}

/** Whether this Join would move a live call here from a device on another PC that can still go on with it. */
function movesHere(s: RuntimeServices, record: CallRecord, device: CallDevice): boolean {
  if (attachKind(record, callState(record, s.clock.now()), device) !== 'take') return false;
  return record.pc !== undefined && record.pc !== thisPc(s) && quiet(() => s.devices.online(record.pc!), false);
}

/** Refuses the Join of `device` when it would take the call from another PC and no live voice of `candidates` can be reached from this one. */
export async function refuseUnreached(s: RuntimeServices, record: CallRecord | undefined, device: CallDevice, candidates: EngineCandidate[], fetch: LiveFetch): Promise<void> {
  if (!record || !movesHere(s, record, device)) return;
  const first = candidates.find((candidate) => candidate.offer.available)?.offer.id;
  if (!first || !HOST[first]) return; // no live voice here, or a socket voice comes first
  const hosts = new Set(candidates.flatMap((candidate) => (candidate.offer.available && HOST[candidate.offer.id]) || []));
  if ((await Promise.all([...hosts].map((url) => answers(url, fetch)))).some(Boolean)) return;
  const here = device.key === 'pc' ? 'This PC' : quiet(() => s.devices.self().name.trim(), '') || 'The PC';
  quiet(() => s.log.info('call not moved here: the voice cannot be reached', { from: callHolder(record), engine: first }), undefined);
  throw new WorkforceError('unavailable', `${here} can't reach ${VOICE_SERVICE[first]}. Check its internet connection, then join again. The call stays on ${record.name}.`, { details: PERSON_CAN_ACT });
}
