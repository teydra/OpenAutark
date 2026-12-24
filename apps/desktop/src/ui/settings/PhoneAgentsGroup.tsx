// Settings › Devices on the phone › "Agents on this phone" (22.12.2026, 2.1.101; the website's full Android app only): the one
// place that answers "may agents work on this phone?" – the switch, and beneath it, while it is on, what belongs to it: its screen
// and apps, full access, shared files, code from agents, agents that run on it (PhonePcRow.tsx). Off, only a Linux that is still on the phone stays, to remove it.
// While nobody has decided and nothing is set up it is off and an agent may ask for it on the phone; "Don’t ask" ends that, at the switch and, while the screen was never agreed to, at its row.
// Owns: the group's rows. Never: words (lib/agents-phone.ts), or a row where the app has no such switch (the Lite app).

import { agentsHint, letAgentsUseScreen, letAgentsWork, screenHint, usePhoneAgents } from '../lib/agents-phone.ts';
import { livesHere, usePhonePc } from '../lib/phone-pc.ts';
import { Group, Row, Toggle, useInline } from './controls.tsx';
import { PhonePcRow } from './PhonePcRow.tsx';

const WORK = 'Agents may work on this phone';
const SCREEN = 'Use its screen and apps';

/** The app's own page of what agents may read and write in the phone's storage; also in the app without the switch. */
export function SharedFilesRow() {
  return /\bAutarkSharedFiles\/1\b/.test(navigator.userAgent) ? (
    <Row label="Shared files">
      <button type="button" class="button ghost small" onClick={() => { location.href = 'autark-app:shared-files'; }}>Manage</button>
    </Row>
  ) : null;
}

/** The app's own page where the person gives this company's agents Android's debugging rights (2.1.145). */
function FullAccessRow() {
  return /\bAutarkFullAccess\/1\b/.test(navigator.userAgent) ? (
    <Row label="Full access">
      <button type="button" class="button ghost small" onClick={() => { location.href = 'autark-app:full-access'; }}>Manage</button>
    </Row>
  ) : null;
}

/** The app's own page where the person lets this company's agents run code of their own inside the app. */
function AgentCodeRow() {
  return /\bAutarkAgentCode\/1\b/.test(navigator.userAgent) ? (
    <Row label="Code from agents">
      <button type="button" class="button ghost small" onClick={() => { location.href = 'autark-app:agent-code'; }}>Manage</button>
    </Row>
  ) : null;
}

export function PhoneAgentsGroup(props: { ceo: boolean }) {
  const state = usePhoneAgents();
  const pc = usePhonePc();
  const runs = pc?.on === true;
  const work = useInline();
  const screen = useInline();
  if (!state) return null;
  const tap = (inline: typeof work, send: () => boolean) => void inline.run(async () => {
    if (!send()) throw new Error('The app did not answer. Close Autark and open it again.');
  });
  return (
    <Group title="Agents on this phone" id="settings-phone-agents">
      <Row label={WORK} hint={agentsHint(state, runs, livesHere(pc))} inline={work}>
        {state.asks && <button type="button" class="button ghost small" disabled={work.busy} onClick={() => tap(work, () => letAgentsWork(false))}>Don’t ask</button>}
        <Toggle label={WORK} checked={state.on} disabled={work.busy} onChange={(on) => tap(work, () => letAgentsWork(on))} />
      </Row>
      {state.on && (
        <Row label={SCREEN} hint={screenHint(state)} inline={screen}>
          {state.screenAsks && <button type="button" class="button ghost small" disabled={screen.busy} onClick={() => tap(screen, () => letAgentsUseScreen(false))}>Don’t ask</button>}
          {state.screen === 'step' && <button type="button" class="button ghost small" disabled={screen.busy} onClick={() => tap(screen, () => letAgentsUseScreen(true))}>Open</button>}
          <Toggle label={SCREEN} checked={state.screen !== 'off'} disabled={screen.busy} onChange={(on) => tap(screen, () => letAgentsUseScreen(on))} />
        </Row>
      )}
      {state.on && <FullAccessRow />}
      {state.on && <SharedFilesRow />}
      {state.on && <AgentCodeRow />}
      <PhonePcRow ceo={props.ceo} allowed={state.on} />
    </Group>
  );
}
