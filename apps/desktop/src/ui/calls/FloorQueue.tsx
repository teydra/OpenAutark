// Meetings with AIs F2 (workspace dev/meetings/SIMPLICITY.md; owner 07.12.2026: "nobody talks over anyone; everyone sees
// who speaks and who wants to speak"): the call floor on the in-call screen, under the faces – the agent who is next
// ("Ben is next – “the date from the mail”", Not now) and each agent who wants to speak, first come first, with what it
// would add (Let speak / Not now – calls.floorTap). Who speaks now is the ring on the face (Roster.tsx). Shown only while
// the call has a floor (floor-queue-model.ts); a one-agent call or the floor switched off looks as before.
// Owns: the queue's markup. Never: decides turns (the runtime's floor), changes state itself (call-live-store.ts floorTap).

import type { ComponentChildren } from 'preact';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { floorTap } from './call-live-store.ts';
import { floorQueue, type FloorRow } from './floor-queue-model.ts';
import { Face } from './Roster.tsx';

export function FloorQueue(props: { state: CallLiveState }) {
  const view = floorQueue(props.state);
  if (!view) return null;
  const { callId } = props.state;
  return (
    <section class="call-floor" aria-label="Who speaks next">
      {view.next && (
        <Row row={view.next} kind="next" text="is next">
          <button type="button" class="button ghost small" onClick={() => floorTap(callId, 'dismiss', view.next!.agentId)}>Not now</button>
        </Row>
      )}
      {view.wants.map((row) => (
        <Row key={row.agentId} row={row} kind="wants" text="wants to speak">
          <button type="button" class="button primary small" onClick={() => floorTap(callId, 'grant', row.agentId)}>Let speak</button>
          <button type="button" class="button ghost small" onClick={() => floorTap(callId, 'dismiss', row.agentId)}>Not now</button>
        </Row>
      ))}
    </section>
  );
}

function Row(props: { row: FloorRow; kind: 'next' | 'wants'; text: string; children: ComponentChildren }) {
  const { row } = props;
  return (
    <div class={`call-floor-row ${props.kind}`} role="group" aria-label={`${row.name} ${props.text}`} data-agent={row.agentId}>
      <Face agentId={row.agentId} name={row.name} size={28} />
      <span class="call-floor-text"><strong>{row.name}</strong> {props.text}{row.about ? <> – “{row.about}”</> : null}</span>
      <span class="call-floor-actions">{props.children}</span>
    </div>
  );
}
