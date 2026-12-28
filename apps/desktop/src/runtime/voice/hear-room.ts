// Owns: short, transient microphone turns for room invitations.
// Never: files, transcript cache, listener prompts, other PCs or metered fallback.

import { WorkforceError } from '../../shared/errors.ts';
import { planHears, USE_LOCAL, useValue } from '../../shared/model/models-uses.ts';
import { wavHasVoice } from '../../shared/voice/voiced.ts';
import { tryWays, type Way } from '../flow/ways.ts';
import { planReady, planTranscribe } from './plan-transcribe.ts';
import type { TranscriberDeps } from './transcribe.ts';

function sources(deps: TranscriberDeps) {
  const s = deps.services();
  const routing = s.settings.get().routing;
  const plan = planHears(routing);
  return {
    plan: plan && planReady(s),
    local: (plan || useValue(routing, 'stt') === USE_LOCAL) && !!deps.local?.sttModel(),
  };
}

export function canHearRoom(deps: TranscriberDeps): boolean {
  const { plan, local } = sources(deps);
  return plan || local;
}

export async function hearRoom(deps: TranscriberDeps, bytes: Uint8Array, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const { plan, local } = sources(deps);
  const ways: Way<string>[] = [];
  if (plan) ways.push({ name: 'plan', run: async (stop) =>
    (await planTranscribe(deps.services(), bytes, undefined, deps.fetch, stop)).text });
  if (local) ways.push({ name: 'local', run: (stop) => {
    stop.throwIfAborted();
    if (!deps.local || !sources(deps).local) throw new WorkforceError('unavailable', 'Local speech is unavailable.');
    return deps.local.hearWav(bytes, stop);
  } });
  if (ways.length && !wavHasVoice(bytes)) return '';
  try {
    return (await tryWays(ways, { signal })).value;
  } catch {
    signal.throwIfAborted();
    throw new WorkforceError('unavailable', 'Room transcription is not available.');
  }
}
