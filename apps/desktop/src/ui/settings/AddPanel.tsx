// "Add a person" and "Add a device", two small windows (lib/panel.tsx) with the ID and its QR and the devices asking to join
// with it (accept them right there): Team's "+" (a new person: the Company ID) and a person's own entry (another device of
// the same person: My ID).
// Owns: the two windows. Never: pairs or accepts itself (connect-rows.tsx, connect-incoming.tsx do).

import { Panel } from '../lib/panel.tsx';
import { IncomingRow } from './connect-incoming.tsx';
import { IdRows, useConnectState } from './connect-rows.tsx';
import { ADD_DEVICE_HELP, ADD_PERSON_HELP } from './connect-text.ts';
import { Group } from './controls.tsx';

export type AddKind = 'person' | 'device';

export function AddPanel(props: { kind: AddKind; onClose: () => void }) {
  const { remote, relay } = useConnectState();
  const person = props.kind === 'person';
  const incoming = (remote.data?.incoming ?? []).filter((request) => request.kind === (person ? 'company' : 'personal'));
  return (
    <Panel open onClose={props.onClose} title={person ? 'Add a person' : 'Add a device'} class="add-panel">
      <Group id="join-panel-rows" hint={person ? ADD_PERSON_HELP : ADD_DEVICE_HELP}>
        {incoming.map((request) => <IncomingRow key={request.id + ':' + (request.left ?? 3)} request={request} />)}
        <IdRows self={remote.data?.self} relay={relay.data} only={person ? 'company' : 'my'} />
      </Group>
    </Panel>
  );
}
