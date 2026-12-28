// Settings › Meetings › Calls from your phone: per app, whether a call on the person's linked Android phone appears in
// Meetings (off, only the person, the company or an agent) and under which name; in the Android app also its notification access.
// Owns: these rows. Never: notices a call or decides what becomes of it (runtime/calls/app/).

import { APP_CALL_MAX, type AppCallMode, type AppCallRule } from '../../shared/model/app-calls.ts';
import { openCallAccess, useCallWatch } from '../lib/call-watch.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { act, Group, Note, Row, Select, TextField, useAsync } from './controls.tsx';

const MODES: Array<{ value: AppCallMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'private', label: 'Only me' },
  { value: 'company', label: 'Company' },
];

const WITH_AGENT: typeof MODES = [...MODES, { value: 'agent', label: 'Agent' }];
const HELPER_HINT = 'For apps set to Agent and apps you haven’t set up yet, this agent sees the app and caller. It can answer, decline or hang up when the phone offers those actions. It can’t hear or speak in the call. Off stays off.';

const HINT = 'An incoming call on your linked Android phone appears in Meetings and notifies your other devices. The sound stays on the phone: Android gives Autark no access to it. Autark needs “notification access” on the phone to notice calls.';

export function PhoneCalls() {
  return can('appCalls.list') ? <PhoneCallRows /> : null;
}

function PhoneCallRows() {
  const list = useAsync(() => rpc.call('appCalls.list'), []);
  const access = useCallWatch();
  const { helpers, helperId, helperUnavailable } = list.data ?? {};
  const canChoose = can('appCalls.helper');
  const choose = async (agentId: string) => {
    await act(() => rpc.call('appCalls.helper', { agentId }), 'Could not change the call agent');
    await list.reload();
  };
  const save = async (rule: AppCallRule, change: { mode?: AppCallMode; title?: string }) => {
    await act(() => rpc.call('appCalls.set', { app: rule.app, mode: change.mode ?? rule.mode, ...(change.title === undefined ? {} : { title: change.title }) }), 'Could not save');
    await list.reload();
  };
  return (
    <Group title="Calls from your phone" hint={HINT}>
      {access !== null && (
        <Row label="Notification access on this phone" hint={access ? 'On' : 'Off: calls on this phone are not noticed.'}>
          <button type="button" class="button secondary small" onClick={openCallAccess}>Open Android settings</button>
        </Row>
      )}
      {list.error && <Note tone="error">{list.error}</Note>}
      {helpers && (helpers.length > 0 || helperUnavailable) && canChoose && (
        <Row label="Call agent" hint={HELPER_HINT}>
          <Select label="Call agent" value={helperUnavailable ? 'unavailable' : helperId ?? ''} options={[
            { value: '', label: 'None' },
            ...(helperUnavailable ? [{ value: 'unavailable', label: 'Unavailable', disabled: true }] : []),
            ...helpers.map(({ id, name }) => ({ value: id, label: name })),
          ]} onChange={(id) => { void choose(id); }} />
        </Row>
      )}
      {list.data?.apps.map((rule) => (
        <Row key={rule.app} label={rule.label} hint={rule.discovered ? 'Follows your call agent.' : rule.mode === 'agent' && !helperId ? 'No call agent available.' : undefined}>
          <div class="set-inline wrap">
            {rule.mode !== 'off' && (rule.mode !== 'agent' || (helperId && canChoose)) && (
              <TextField label={`Meeting name for ${rule.label}`} placeholder="Caller's name" maxLength={APP_CALL_MAX.title}
                value={rule.title ?? ''} onCommit={(title) => { if (title.trim() !== (rule.title ?? '')) void save(rule, { title }); }} />
            )}
            <Select label={`${rule.label} calls`} value={rule.mode} options={(helperId && canChoose) || rule.mode === 'agent' ? WITH_AGENT : MODES} onChange={(mode) => { void save(rule, { mode }); }} />
          </div>
        </Row>
      ))}
      <Note>Other apps, your phone app among them, appear here after their first call. With your own meeting name, no caller name or number is shown or kept.</Note>
    </Group>
  );
}
