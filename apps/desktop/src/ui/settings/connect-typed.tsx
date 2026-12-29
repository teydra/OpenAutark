// A device asking to join by its four digits (design 2.6), on a device of the company: "Somebody wants to join" with the field
// for them, and nothing a stranger could have written. The right ones turn the row into the usual one with Accept
// (connect-incoming.tsx), which asks for a name (WhoJoins) when the new device gave none.
// Owns: these two pieces. Never: accepts, shows a digit, or says who asks before the digits were right.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Button } from '../lib/ui.tsx';
import { Row, useBusy, useSubmit } from './controls.tsx';
import { CROWDED, digitsHint, SOMEBODY } from './join-text.ts';

export function DigitsRow({ request }: { request: RemoteIncoming }) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const [declining, run] = useBusy();
  const form = useSubmit();
  // Whoever lists the row keys it by its tries: after a wrong one it stands here anew, ready for the next.
  useEffect(() => { if (request.left) field.current?.focus(); }, []);
  const decides = can('remote.decide');
  const wrong = form.error || !!request.left;
  const hint = form.error || digitsHint(request);
  const go = () => typed.length === 4 && void form.submit(async () => {
    try { await rpc.call('remote.decide', { id: request.id, accept: true, code: typed }); } catch (error) { setTyped(''); field.current?.focus(); throw error; }
  });
  return (
    <form class="remote-request" data-typed="digits" aria-label={SOMEBODY} onSubmit={(event) => event.preventDefault()}>
      <Row label={<><span class="dot pairing" aria-hidden="true" /> {SOMEBODY}</>} reserve={2}
        hint={<span class={wrong ? 'remote-error' : undefined} role="status" title={hint}>{hint}</span>}>
        {decides && <input ref={field} class="set-input remote-typed-input" aria-label="The four digits" placeholder="0000" value={typed} autoComplete="off" inputMode="numeric"
          onInput={(event) => { const input = event.currentTarget as HTMLInputElement; input.value = input.value.replace(/\D/g, '').slice(0, 4); setTyped(input.value); form.clear(); }} />}
        {decides && <Button type="submit" variant="primary" class="small remote-digits-go" busy={form.busy} disabled={typed.length !== 4} onClick={go}>Continue</Button>}
        {decides && <Button variant="ghost" class="small" disabled={declining || form.busy} onClick={() => void run(() => rpc.call('remote.decide', { id: request.id, accept: false }))}>Decline</Button>}
      </Row>
      {request.crowded && <div class="remote-accept"><div class="muted">{CROWDED}</div></div>}
    </form>
  );
}

/** Who joins, typed by the person who accepts: the new device named nobody. */
export function WhoJoins({ value, onType }: { value: string; onType: (name: string) => void }) {
  return <input class="set-input remote-who-joins" aria-label="Who joins" placeholder="Name" maxLength={80} value={value} autoComplete="off" onInput={(event) => onType((event.currentTarget as HTMLInputElement).value)} />;
}
