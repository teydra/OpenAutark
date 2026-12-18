// Owns: the displayed request across opens and reconnects. Never: guesses a model from its start policy.
import { useState } from 'preact/hooks';
import type { ContextPart } from '../../shared/api/methods.ts';
import { rpc, errorText } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';

/** Same dispatch for the profile and context, refreshed on arrival and reconnect. Late answers never switch agents. */
export function useModelRequest(id: string, summary = false) {
  const [view, set] = useState<{ id: string; part?: ContextPart; error?: string }>();
  useLoad(() => {
    if (!can('agents.context')) return;
    let latest = 0;
    const load = () => {
      const current = ++latest;
      void rpc.call('agents.context', { id, summary }).then(
        ({ parts }) => { if (latest === current) set({ id, part: parts[0] }); },
        error => { if (latest === current) set(now => ({ ...(now?.id === id && now.part && { part: now.part }), id, error: errorText(error) })); }); // what was there stays
    };
    const off = rpc.on('agent.request', event => { if (event.id === id) load(); });
    load();
    return () => { latest++; off(); };
  }, [id, summary]);
  return view?.id === id && can('agents.context') ? view : undefined;
}
