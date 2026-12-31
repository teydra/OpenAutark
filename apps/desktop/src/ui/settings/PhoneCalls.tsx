// Settings › Meetings › Calls from your phone: per calling app on the person's linked Android phone one choice – off, ask them,
// or an agent answers – and whether its calls are theirs or the company's; one row for all other apps; in the Android app, its
// notification access and Full access, which an agent needs to talk on a call and for a second screen: its only row. What differs per caller is said to the person's agent and only listed here.
// Owns: these rows. Never: notices a call or decides what becomes of it (runtime/calls/app/).

import { useEffect } from 'preact/hooks';
import type { AppCallMissing, AppCallRule } from '../../shared/model/app-calls.ts';
import { usePhoneAgents } from '../lib/agents-phone.ts';
import { openCallAccess, useCallWatch } from '../lib/call-watch.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { act, Group, Note, Row, Select, useAsync } from './controls.tsx';

const HINT = 'Choose per app what happens when it rings on your linked Android phone. “Ask me” shows the call in Meetings and on your other devices. An agent you choose answers and talks as your AI; you can take the call back at any moment. Autark needs “notification access” on the phone to notice calls.';
const ANSWERS = 'Answers and talks.';
/** The one thing that is missing, and what to do about it. */
const MISSING: Record<AppCallMissing, string> = {
  away: 'Your phone is not connected to this PC right now. Until it is, the agent cannot answer.',
  agents: 'Calls ring for you: agents are not allowed on your phone. Allow them in Autark on the phone, under Settings, Devices.',
  screen: 'Calls ring for you: agents cannot use your phone’s screen yet. In Autark on the phone, under Settings, Devices, tap the button beside “Agents may work on this phone”.',
  adb: 'Calls ring for you: this PC does not have adb, Google’s program for Android phones. Your agent can install it.',
  off: 'Calls ring for you: turn on Full access in Autark on the phone, under Settings, Meetings.',
  waiting: 'Calls ring for you: Full access has stopped on the phone, for example after a restart. Connect the phone to Wi-Fi, then open Full access in Autark there, under Settings, Meetings.',
  old: 'Calls ring for you: update Autark on the phone.',
  none: 'Calls ring for you: this phone cannot have Full access. It takes Android 13 or newer, the phone’s main user and Autark from our website, not from Google Play.',
  android: 'Calls ring for you: an agent can talk only on Android 13 or newer.',
};
const UNHEARD = 'Autark gets no sound from this app on your phone, so its calls ring for you. Choose the agent again to retry.';
/** The full Android app: Full access can be set up on this device. */
const FULL_APP = /\bAutarkFullAccess\/1\b/.test(navigator.userAgent);
const DECIDES = 'decides';

export function PhoneCalls() {
  return can('appCalls.list') ? <PhoneCallRows /> : null;
}

function PhoneCallRows() {
  const list = useAsync(() => rpc.call('appCalls.list'), []);
  const access = useCallWatch();
  const agents = usePhoneAgents();
  const { apps = [], others = 'off', exceptions = [], helpers = [], helperUnavailable } = list.data ?? {};
  const answers = apps.some((rule) => rule.mode === 'agent' && rule.agentId);
  const phone = useAsync(async () => (answers && can('appCalls.missing') ? rpc.call('appCalls.missing') : undefined), [answers]);
  useEffect(() => { // back from the app's own page of Full access
    const again = () => { if (document.visibilityState === 'visible') void phone.reload(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [answers]);
  // Wherever agents may work on this phone: it is also their way to a second screen, to commands and to installing apps.
  const fullAccess = FULL_APP && (answers || agents?.on);
  const ready = phone.data && (phone.data.missing ? MISSING[phone.data.missing] : ANSWERS);
  const save = async (change: () => Promise<unknown>) => {
    await act(change, 'Could not save');
    await list.reload();
  };
  const name = (id: string) => helpers.find((one) => one.id === id)?.name;
  const othersAgent = others !== 'off' && others !== 'me';
  // The apps' own modes stand in their rows.
  const more = exceptions.filter((line) => line !== 'Other apps: off' && !apps.some(({ label }) => line.startsWith(`${label}: `)));
  return (
    <Group title="Calls from your phone" hint={HINT}>
      {can('appCalls.set') && apps.map((rule) => <AppRow key={rule.app} rule={rule} ready={ready} helpers={helpers} name={name} save={save} />)}
      {list.data && can('appCalls.choose') && (
        <Row label="Other apps" hint={othersAgent ? (helperUnavailable ? 'This agent is not available now.' : 'Sees the call and does not answer by itself.') : undefined}>
          <Select label="Other apps" value={others} options={[
            { value: 'off', label: 'Off' },
            { value: 'me', label: 'Ask me' },
            ...(othersAgent ? [{ value: others, label: `${name(others) ?? 'Agent'} decides`, disabled: true }] : []),
          ]} onChange={(choice) => { void save(() => rpc.call('appCalls.choose', { choice, others: true })); }} />
        </Row>
      )}
      {access !== null && (
        <Row label="Notification access on this phone" hint={access ? 'On' : 'Off: calls on this phone are not noticed.'}>
          <button type="button" class="button secondary small" onClick={openCallAccess}>Open Android settings</button>
        </Row>
      )}
      {fullAccess && (
        <Row label="Full access on this phone" hint="Agents can talk on calls, run commands, install apps and work on a second screen while you use yours">
          <button type="button" class="button secondary small" onClick={() => { location.href = 'autark-app:full-access'; }}>Open</button>
        </Row>
      )}
      {list.error && <Note tone="error">{list.error}</Note>}
      {more.length > 0 && <Note>Also set: {more.join(' · ')}</Note>}
      {helpers.length > 0 && <Note>For one caller, tell your agent, for example “show Mum’s calls to the company”.</Note>}
    </Group>
  );
}

function AppRow({ rule, ready, helpers, name, save }: {
  rule: AppCallRule; /** How it stands on the phone; absent until the phone said. */ ready: string | undefined; helpers: ReadonlyArray<{ id: string; name: string }>; name: (id: string) => string | undefined; save: (change: () => Promise<unknown>) => Promise<void>;
}) {
  const { app, label, mode, agentId } = rule;
  const company = mode === 'company' || (mode === 'agent' && !!rule.company);
  const who = mode === 'off' ? 'off' : mode !== 'agent' ? 'me' : agentId ?? DECIDES;
  const set = (next: string, shared: boolean) => save(() => rpc.call('appCalls.set', {
    app, ...(next === 'off' ? { mode: 'off' } : next === 'me' ? { mode: shared ? 'company' : 'private' } : { mode: 'agent', agentId: next, company: shared }),
  }));
  const hint = rule.phone ? 'Android’s own call service: an agent cannot answer here.' : !agentId || mode !== 'agent' ? undefined
    : !name(agentId) ? 'This agent is not available now: the calls ring for you.' : rule.unheard ? UNHEARD : ready;
  return (
    <Row label={label} hint={hint}>
      <Select label={`${label}: who answers`} value={who} options={[
        { value: 'off', label: 'Off' },
        { value: 'me', label: 'Ask me' },
        ...(rule.phone ? [] : helpers.map((one) => ({ value: one.id, label: `${one.name} answers` }))),
        ...(who === DECIDES ? [{ value: DECIDES, label: 'Agent decides', disabled: true }] : []),
        ...(agentId && who === agentId && !name(agentId) ? [{ value: agentId, label: 'Unavailable', disabled: true }] : []),
      ]} onChange={(next) => { void set(next, company); }} />
      {who !== 'off' && who !== DECIDES && (
        <Select label={`${label}: whose calls`} value={company ? 'company' : 'personal'} options={[
          { value: 'personal', label: 'Personal' },
          { value: 'company', label: 'Company' },
        ]} onChange={(next) => { void set(who, next === 'company'); }} />
      )}
    </Row>
  );
}
