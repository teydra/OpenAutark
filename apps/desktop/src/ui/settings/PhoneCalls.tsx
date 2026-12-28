// Settings › Meetings › Calls from your phone: the one choice for incoming calls on the person's linked Android phone (off, only
// them, or an agent) and, in the Android app, its notification access. What differs per app or caller is said to the person's
// agent and only listed here.
// Owns: these rows. Never: notices a call or decides what becomes of it (runtime/calls/app/).

import { openCallAccess, useCallWatch } from '../lib/call-watch.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { act, Group, Note, Row, Select, useAsync } from './controls.tsx';

const HINT = 'An incoming call on your linked Android phone appears in Meetings and notifies your other devices. The sound stays on the phone: Android gives Autark no access to it. Autark needs “notification access” on the phone to notice calls.';
const AGENT_HINT = 'This agent sees the app and caller. It can answer, decline or hang up when the phone offers those actions. It can’t hear or speak in the call.';

export function PhoneCalls() {
  return can('appCalls.list') ? <PhoneCallRows /> : null;
}

function PhoneCallRows() {
  const list = useAsync(() => rpc.call('appCalls.list'), []);
  const access = useCallWatch();
  const { choice = 'off', exceptions = [], helpers = [], helperUnavailable } = list.data ?? {};
  const agent = choice !== 'off' && choice !== 'me';
  const choose = async (next: string) => {
    await act(() => rpc.call('appCalls.choose', { choice: next }), 'Could not save');
    await list.reload();
  };
  return (
    <Group title="Calls from your phone" hint={HINT}>
      {list.data && can('appCalls.choose') && (
        <Row label="Incoming calls" hint={agent ? (helperUnavailable ? 'This agent is not available now.' : AGENT_HINT) : undefined}>
          <Select label="Incoming calls" value={choice} options={[
            { value: 'off', label: 'Off' },
            { value: 'me', label: 'Only me' },
            ...helpers.map(({ id, name }) => ({ value: id, label: name })),
            ...(agent && !helpers.some(({ id }) => id === choice) ? [{ value: choice, label: 'Unavailable', disabled: true }] : []),
          ]} onChange={(next) => { void choose(next); }} />
        </Row>
      )}
      {access !== null && (
        <Row label="Notification access on this phone" hint={access ? 'On' : 'Off: calls on this phone are not noticed.'}>
          <button type="button" class="button secondary small" onClick={openCallAccess}>Open Android settings</button>
        </Row>
      )}
      {list.error && <Note tone="error">{list.error}</Note>}
      {exceptions.length > 0 && <Note>{choice === 'off' ? 'Kept for when calls are on' : 'Except'}: {exceptions.join(' · ')}</Note>}
      {helpers.length > 0 && <Note>For one app or caller, tell your agent, for example “keep WhatsApp out”.</Note>}
    </Group>
  );
}
