// Owns: the displayed request across opens and reconnects. Never: guesses a model from its start policy.
import { useState } from 'preact/hooks';
import type { ContextPart } from '../../shared/api/methods.ts';
import { rpc, errorText } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';

/** Same dispatch for the profile and context, refreshed on arrival and reconnect, one read at a time: the text can be long and come from another PC – after a failure also once a PC comes online. Late answers never switch agents. */
export function useModelRequest(id: string, summary = false) {
  const [view, set] = useState<{ id: string; part?: ContextPart; error?: string }>();
  useLoad(() => {
    if (!can('agents.context')) return;
    let on = true, busy = false, again = false, failed = false;
    const load = () => {
      if (busy) { again = true; return; }
      busy = true;
      void rpc.call('agents.context', { id, summary }).then(
        ({ parts }) => { failed = false; if (on) set({ id, part: parts[0] }); },
        error => { failed = true; if (on) set(now => ({ ...(now?.id === id && now.part && { part: now.part }), id, error: errorText(error) })); }, // what was there stays
      ).then(() => { busy = false; if (on && again) { again = false; load(); } });
    };
    const offs = [
      rpc.on('agent.request', event => { if (event.id === id) load(); }),
      rpc.on('device.upserted', device => { if (failed && !device.self && device.status === 'online') load(); }),
    ];
    load();
    return () => { on = false; for (const off of offs) off(); };
  }, [id, summary]);
  return view?.id === id && can('agents.context') ? view : undefined;
}
