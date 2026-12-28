// Settings › Meetings › Calls from your phone: per calling app on the person's linked Android phone one choice – off, ask them,
// or an agent answers – and whether its calls are theirs or the company's; one row for all other apps; in the Android app, its
// notification access. What differs per caller is said to the person's agent and only listed here.
// Owns: these rows. Never: notices a call or decides what becomes of it (runtime/calls/app/).

import type { AppCallRule } from '../../shared/model/app-calls.ts';
import { openCallAccess, useCallWatch } from '../lib/call-watch.ts';
import { can } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { act, Group, Note, Row, Select, useAsync } from './controls.tsx';

const HINT = 'Choose per app what happens when it rings on your linked Android phone. “Ask me” shows the call in Meetings and on your other devices. An agent you choose answers and talks as your AI; you can take the call back at any moment. Autark needs “notification access” on the phone to notice calls.';
const ANSWERS = 'Answers and talks. Needs Full access, Android 13 or newer and the phone on this PC’s network; if anything is missing, the call rings for you.';
const UNHEARD = 'Autark gets no sound from this app on your phone, so its calls ring for you. Choose the agent again to retry.';
const DECIDES = 'decides';

export function PhoneCalls() {
  return can('appCalls.list') ? <PhoneCallRows /> : null;
}

function PhoneCallRows() {
  const list = useAsync(() => rpc.call('appCalls.list'), []);
  const access = useCallWatch();
  const { apps = [], others = 'off', exceptions = [], helpers = [], helperUnavailable } = list.data ?? {};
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
      {can('appCalls.set') && apps.map((rule) => <AppRow key={rule.app} rule={rule} helpers={helpers} name={name} save={save} />)}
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
      {list.error && <Note tone="error">{list.error}</Note>}
      {more.length > 0 && <Note>Also set: {more.join(' · ')}</Note>}
      {helpers.length > 0 && <Note>For one caller, tell your agent, for example “show Mum’s calls to the company”.</Note>}
    </Group>
  );
}

function AppRow({ rule, helpers, name, save }: {
  rule: AppCallRule; helpers: ReadonlyArray<{ id: string; name: string }>; name: (id: string) => string | undefined; save: (change: () => Promise<unknown>) => Promise<void>;
}) {
  const { app, label, mode, agentId } = rule;
  const company = mode === 'company' || (mode === 'agent' && !!rule.company);
  const who = mode === 'off' ? 'off' : mode !== 'agent' ? 'me' : agentId ?? DECIDES;
  const set = (next: string, shared: boolean) => save(() => rpc.call('appCalls.set', {
    app, ...(next === 'off' ? { mode: 'off' } : next === 'me' ? { mode: shared ? 'company' : 'private' } : { mode: 'agent', agentId: next, company: shared }),
  }));
  const hint = rule.phone ? 'Android’s own call service: an agent cannot answer here.' : !agentId || mode !== 'agent' ? undefined
    : !name(agentId) ? 'This agent is not available now: the calls ring for you.' : rule.unheard ? UNHEARD : ANSWERS;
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
