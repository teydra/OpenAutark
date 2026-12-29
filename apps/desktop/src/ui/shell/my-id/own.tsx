// A new device came with the link copied here as text: one yes or no, nothing to type. A copied link travels through chats, so
// whoever holds it can ask; the picture on the screen needs no such question. The name it sent does not stand here.
// Owns: that question. Never: a yes by itself, a word about a device that only typed the number (ask.tsx).

import { useEffect, useState } from 'preact/hooks';
import type { MyIdAsking } from '../../../shared/model/my-id.ts';
import { Button } from '../../lib/ui.tsx';
import { useSubmit } from '../../settings/controls.tsx';
import { whole } from './bar.tsx';
import { askMyId } from './door.ts';
import { andLoad } from './state.ts';
import { OWN_FROM, OWN_GONE, ownLine } from './words.ts';

/** `waits`: the request still stands. Without it the view stays only for an answer that is coming or was given. */
export function OwnView(props: { id: string; kind: MyIdAsking['kind']; waits: boolean; onAdded: (device: string) => void; onLeave: () => void }) {
  const [gone, setGone] = useState(false);
  const form = useSubmit();
  const still = props.waits || gone || form.busy || !!form.error;
  useEffect(() => { if (!still) props.onLeave(); }, [still]);
  const answer = (yes: boolean) => void form.submit(async () => {
    const came = await andLoad(askMyId('myId.own', { id: props.id, yes }));
    if ('ok' in came) props.onAdded(came.device);
    else if (yes) setGone(true);
    else props.onLeave();
  });
  return (
    <div class="my-id-ask my-id-own">
      <p data-first tabIndex={-1} class="my-id-lead">{ownLine(props.kind)}</p>
      <p class="my-id-error" role="alert">{gone ? whole(OWN_GONE) : form.error}</p>
      {!gone && <>
        <p class="my-id-small">{whole(OWN_FROM)}</p>
        <Button variant="primary" busy={form.busy} onClick={() => answer(true)}>Yes</Button>
        <Button disabled={form.busy} onClick={() => answer(false)}>No</Button>
      </>}
    </div>
  );
}
