// The first run's waiting card: this company was made by "Add to this device" (shell/CompanyTiles.tsx) and is being
// brought from the person's other device right now (remote.state `adding`), so nothing is set up or typed here meanwhile.
// It asks again every few seconds, because an add that breaks off tells nobody; then the first run's own cards return.
// Owns: this card and that question. Never: ends the add or the first run – the runtime does (step 'done').

import { useEffect } from 'preact/hooks';
import { rpc } from '../lib/rpc.ts';
import { useConnectState } from '../settings/connect-rows.tsx';
import { Card } from './parts.tsx';

const ASK_AGAIN_MS = 3000;

/** This company is being added here now. Every first run asks this, "Set up team again" in a company with codes too, and no
 *  code is on show here. */
export function useAdding(): boolean {
  const { remote } = useConnectState(undefined, false);
  const adding = remote.data?.adding === true;
  useEffect(() => {
    if (!adding) return undefined;
    const timer = setInterval(() => { rpc.call('remote.state', { codes: false }).then((next) => remote.set(next), () => undefined); }, ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [adding]);
  return adding;
}

export function AddingCard() {
  return (
    <Card id="first-run-adding" title="Adding your company" actions={null} busy>
      <p class="first-run-text" role="status">It comes from your other device. This can take a few minutes, and there is nothing to do here.</p>
    </Card>
  );
}
