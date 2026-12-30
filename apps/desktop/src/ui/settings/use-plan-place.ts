// Settings › Models: the place whose plans are shown (plan-place.ts), from the connection line's facts and this phone's own state.
// Owns: nothing; it only gathers. Never: the words.

import { logTime } from '../lib/format.ts';
import { livesHere, usePhonePc } from '../lib/phone-pc.ts';
import { platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { loaded, loadError } from '../lib/store.ts';
import { connectionFacts } from '../shell/connection-line.ts';
import { ON_THIS_PC, planPlace, type PlanPlace } from './plan-place.ts';

/** `scannedOnPhone`: what the last scan said of the runtime it came from. */
export function usePlanPlace(scannedOnPhone: boolean | undefined): PlanPlace {
  const state = usePhonePc();
  if (platform === 'desktop') return ON_THIS_PC;
  const facts = connectionFacts({ status: rpc.status.value, loaded: loaded.value, loadError: loadError.value });
  const since = facts.cachedAt ?? (facts.loaded ? facts.downSince : null);
  return planPlace({
    desktop: false, away: facts.down && facts.status !== 'open', pc: facts.pc, scannedOnPhone,
    asOf: since === null ? undefined : logTime(since, facts.now),
    phone: state && { name: state.name, here: state.here, own: livesHere(state), on: state.phase === 'on', ready: state.available, kept: state.joined || state.installed },
  });
}