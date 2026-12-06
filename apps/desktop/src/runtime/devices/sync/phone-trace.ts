// Owns: one compact runtime line per phase of a phone's catch-up. The tag is only an in-process attempt counter.
// Never: logs a payload, request id, device identifier, or key.
import type { RuntimeServices } from '../../contracts.ts';
import { watchListsHops, type PhonePageState, type PhonePortState, type ListsHop } from '../phones/page-state.ts';

type Phase = 'stamp' | 'lists' | 'have' | 'units' | 'claim' | 'done' | 'failed' | 'resume' | ListsHop;

let next = 0;

export function tracePhoneSync(s: RuntimeServices, page: () => PhonePageState | undefined) {
  const tag = 'p' + (++next).toString(36);
  const started = s.clock.now();
  const said = new Set<Phase>();
  const phase = (name: Phase, state: PhonePortState | undefined = page()) => {
    if (said.has(name)) return;
    said.add(name);
    s.log.info('phone sync', { tag, phase: name, ms: Math.max(0, s.clock.now() - started), gen: state?.gen ?? 0, front: state?.front ?? 'unknown' });
  };
  return { phase, watch: (signal: AbortSignal) => watchListsHops(signal, phase) };
}

export type PhoneSyncTrace = ReturnType<typeof tracePhoneSync>;
