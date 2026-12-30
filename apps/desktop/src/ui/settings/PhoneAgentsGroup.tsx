// Settings › Devices on the phone › "Agents on this phone" (22.12.2026, 2.1.101; the website's full Android app only): the one
// place that answers "may agents work on this phone?". One switch (30.12.2026), its screen and apps with it; while it is on, what
// goes further stands beneath, each with its own page of the app: full access, shared files, code from agents. Last, the phone as one
// more PC (PhonePcRow.tsx); with the switch off only a Linux that is still on the phone stays, to remove it.
// While nobody has decided and nothing is set up it is off and an agent may ask for it on the phone; "Don’t ask" ends that.
// Owns: the group's rows. Never: the switch's words (lib/agents-phone.ts), or a row where the app has no such switch (the Lite app).

import { agentsHint, letAgentsUseScreen, letAgentsWork, usePhoneAgents } from '../lib/agents-phone.ts';
import { livesHere, usePhonePc } from '../lib/phone-pc.ts';
import { Group, Row, Toggle, useInline } from './controls.tsx';
import { PhonePcRow } from './PhonePcRow.tsx';

const WORK = 'Agents may work on this phone';

/** A page of the app itself, in an app that has it (its user agent names `mark`). */
function AppPage(props: { mark: string; label: string; hint: string; to: string }) {
  return navigator.userAgent.split(' ').includes(`${props.mark}/1`) ? (
    <Row label={props.label} hint={props.hint}>
      <button type="button" class="button ghost small" onClick={() => { location.href = `autark-app:${props.to}`; }}>Manage</button>
    </Row>
  ) : null;
}

/** What agents may read and write in the phone's storage; also in the app without the switch. */
export const SharedFilesRow = () => <AppPage mark="AutarkSharedFiles" label="Shared files" to="shared-files" hint="Photos, downloads and documents that agents may copy and add" />;

export function PhoneAgentsGroup() {
  const state = usePhoneAgents();
  const pc = usePhonePc();
  const work = useInline();
  if (!state) return null;
  const tap = (send: () => boolean) => void work.run(async () => {
    if (!send()) throw new Error('The app did not answer. Close Autark and open it again.');
  });
  return (
    <Group title="Agents on this phone" id="settings-phone-agents">
      <Row label={WORK} hint={agentsHint(state, livesHere(pc))} inline={work}>
        {state.asks && <button type="button" class="button ghost small" disabled={work.busy} onClick={() => tap(() => letAgentsWork(false))}>Don’t ask</button>}
        {state.on && state.screen !== 'on' && <button type="button" class="button ghost small" disabled={work.busy} onClick={() => tap(letAgentsUseScreen)}>{state.screen === 'step' ? 'Open' : 'Allow'}</button>}
        <Toggle label={WORK} checked={state.on} disabled={work.busy} onChange={(on) => tap(() => letAgentsWork(on))} />
      </Row>
      {state.on && <>
        <AppPage mark="AutarkFullAccess" label="Full access" to="full-access" hint="Agents also run commands, install apps and work on a second screen while you use yours" />
        <SharedFilesRow />
        <AppPage mark="AutarkAgentCode" label="Code from agents" to="agent-code" hint="Small programs of their own that run inside Autark, to read the location or sort photos, for example" />
      </>}
      <PhonePcRow allowed={state.on} />
    </Group>
  );
}
