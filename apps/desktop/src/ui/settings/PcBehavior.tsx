// How the PC behaves: start at login (closing the window always keeps agents running in the tray, the tray's Quit ends them;
// 20.11.2026: no second toggle for that), keep it awake without keeping the screen on, wake it for work, the line while an agent
// uses it, and what is missing on it: the desktop broker (01.12.2026, BrokerRow.tsx), a bash (bash-view.ts), Chromium's sandbox
// (08.12.2026, SandboxRow.tsx), macOS's permissions (22.12.2026, MacRightsRow.tsx; from elsewhere 2.1.90, DiskAccessRow.tsx), the floating bubble on Wayland (main/bubble-owner.ts).
// 19.12.2026: the switch for closing programs nobody uses, with the last cleaning (runtime/system/pc-cleanup.ts).
// In the PC's own window these rows are part of Settings › General; on a phone or in a browser they are the page "PC settings"
// under "Your PC" (19.12.2026, CEO: no Windows setting is offered as the phone's own), headed with the PC's name. A securely
// paired owner phone changes them there (owner 12.11.2026); colleagues and plain-LAN devices do not.
// Owns: these rows and their mapping onto Settings fields. Never: a value a phone or browser keeps for itself (GeneralPage.tsx).

import { securityOf, type NotificationSettings, type Preferences } from '../../shared/model/system.ts';
import { useThisPc } from '../lib/devices.ts';
import { logTime } from '../lib/format.ts';
import { bridge, os } from '../lib/platform.ts';
import { canEditOwnerSettings } from '../lib/session.ts';
import { settings, systemInfo, updateSettings } from '../lib/store.ts';
import { BUBBLE_WHY, desktopBubble } from '../shell/DesktopBubbleHandle.tsx';
import { bashRowView } from './bash-view.ts';
import { BrokerRow } from './BrokerRow.tsx';
import { cleanHint } from './clean-view.ts';
import { act, Group, Row, Toggle } from './controls.tsx';
import { DiskAccessRow } from './DiskAccessRow.tsx';
import { MacRightsRow } from './MacRightsRow.tsx';
import { pcTitle, PLACE, thePc } from './place.ts';
import { SandboxRow } from './SandboxRow.tsx';

const START_HINT = 'Agents keep working in the background';
/** 16.12.2026: "Wake this PC for scheduled work" says what stands in its way – the start task, or Windows' wake timers. */
function wakeHint(openAtLogin: boolean, timers: { ac: boolean; battery: boolean } | undefined, start: string): string {
  if (!openAtLogin) return `Needs "${start}"`;
  if (timers && !timers.ac) return 'Allow wake timers in Windows Power Options';
  return `Wakes the PC for timed work${timers && !timers.battery ? ', not on battery' : ''}`;
}

export function PcBehavior() {
  const pc = useThisPc();
  const value = settings.value;
  if (!value) return null;
  const prefs = value.preferences;
  const notes = value.notifications;
  const setPrefs = (patch: Partial<Preferences>) => act(() => updateSettings({ preferences: patch }), 'Could not save');
  const setNotes = (patch: Partial<NotificationSettings>) => act(() => updateSettings({ notifications: patch }), 'Could not save');
  const mine = !!bridge || canEditOwnerSettings(); // the PC's window, or my secure phone
  const installed = systemInfo.value?.packaged === true; // the launcher registers only in the installed app
  const pcOs = bridge ? os : systemInfo.value?.platform === 'win32' ? 'windows' : 'other'; // the PC's, not this phone's
  const start = pcOs === 'windows' ? 'Start with Windows' : 'Start at login';
  const cleaned = systemInfo.value?.lastCleanup;
  const decides = securityOf(value).mode === 'trust'; // Trust AI and Full Autark
  const bash = bashRowView(systemInfo.value); // task_ss5jx8n6: a Windows PC where no bash runs

  return (
    <Group title={PLACE === 'pc' ? 'Behavior' : pcTitle(pc)}>
      {mine && (
        <Row label={start} hint={installed ? START_HINT : 'Works in the installed app only'} disabled={!installed}>
          <Toggle label={start} checked={prefs.openAtLogin} disabled={!installed} onChange={(openAtLogin) => void setPrefs({ openAtLogin })} />
        </Row>
      )}
      {mine && (
        <Row label={`Keep ${thePc} awake`} hint="On battery only while agents are working">
          <Toggle label={`Keep ${thePc} awake`} checked={prefs.keepPcAwake} onChange={(keepPcAwake) => void setPrefs({ keepPcAwake })} />
        </Row>
      )}
      {mine && pcOs === 'windows' && installed && (
        <Row label="Close programs nobody uses" hint={cleanHint(thePc, decides, cleaned && { names: cleaned.names, when: logTime(cleaned.at) })}>
          <Toggle label="Close programs nobody uses" checked={prefs.closeUnused !== false} onChange={(closeUnused) => void setPrefs({ closeUnused })} />
        </Row>
      )}
      {mine && pcOs === 'windows' && installed && (
        <Row label={`Wake ${thePc} for scheduled work`} hint={wakeHint(prefs.openAtLogin, systemInfo.value?.wakeTimers, start)}>
          <Toggle label={`Wake ${thePc} for scheduled work`} checked={prefs.wakeForWork !== false} onChange={(wakeForWork) => void setPrefs({ wakeForWork })} />
        </Row>
      )}
      {mine && pcOs === 'windows' && (
        <Row label={`“Hey Autark” on ${thePc}`} hint="The bubble listens and shows it. Needs a speech model on the PC; nothing leaves it before the words.">
          <Toggle label={`“Hey Autark” on ${thePc}`} checked={value.voice.hey === true} onChange={(hey) => void act(() => updateSettings({ voice: { hey } }), 'Could not save')} />
        </Row>
      )}
      <Row label={`While an agent uses ${thePc}`} hint="Shows who is using it, with a Watch button">
        <Toggle label={`Show a line while an agent uses ${thePc}`} checked={notes.computerUse} onChange={(computerUse) => void setNotes({ computerUse })} />
      </Row>
      <SandboxRow />
      {bridge?.macRights ? <MacRightsRow /> : <DiskAccessRow />}
      {desktopBubble.value.wayland && <Row label="Floating bubble isn't available on Wayland yet" />}
      {desktopBubble.value.why && <Row label="The floating bubble isn't here" hint={BUBBLE_WHY[desktopBubble.value.why]} />}
      <BrokerRow />
      {bash && <Row label={bash.label} hint={bash.hint} />}
    </Group>
  );
}
