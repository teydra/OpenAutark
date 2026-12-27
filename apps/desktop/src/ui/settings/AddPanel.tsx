// "Add a person" and "Add a device": what Settings › Devices shows for joining – the devices asking to join (accept them
// right there) and the ID with its QR – in one body (AddBody) that Devices shows as it is and that these two small windows
// (lib/panel.tsx) show for one case each: Team's "+" (a new person: the Company ID, requests that came with it) and a
// person's own entry (another device of the same person: My ID, requests that came with it).
// Owns: this body and the two windows. Never: pairs or accepts itself (connect-rows.tsx, connect-incoming.tsx do).

import type { RelayState } from '../../shared/model/relay.ts';
import type { RemoteState } from '../../shared/model/remote.ts';
import { Panel } from '../lib/panel.tsx';
import { IncomingRow } from './connect-incoming.tsx';
import { IdRows, useConnectState } from './connect-rows.tsx';
import { ADD_DEVICE_HELP, ADD_PERSON_HELP } from './connect-text.ts';
import { Group } from './controls.tsx';

export type AddKind = 'person' | 'device';

/** The requests (of this kind, or all) and the ID rows (of this kind, or both). */
export function AddBody(props: { remote?: RemoteState; relay?: RelayState; kind?: AddKind }) {
  const { kind } = props;
  const ofKind = (request: { kind: 'company' | 'personal' }) => !kind || request.kind === (kind === 'person' ? 'company' : 'personal');
  const incoming = (props.remote?.incoming ?? []).filter(ofKind);
  return (
    <>
      {incoming.map((request) => <IncomingRow key={request.id + ':' + (request.left ?? 3)} request={request} />)}
      <IdRows self={props.remote?.self} relay={props.relay} {...(kind ? { only: kind === 'person' ? ('company' as const) : ('my' as const) } : {})} />
    </>
  );
}

export function AddPanel(props: { kind: AddKind; onClose: () => void }) {
  const { remote, relay } = useConnectState();
  const person = props.kind === 'person';
  return (
    <Panel open onClose={props.onClose} title={person ? 'Add a person' : 'Add a device'} class="add-panel">
      <Group id="join-panel-rows" hint={person ? ADD_PERSON_HELP : ADD_DEVICE_HELP}>
        <AddBody remote={remote.data} relay={relay.data} kind={props.kind} />
      </Group>
    </Panel>
  );
}
