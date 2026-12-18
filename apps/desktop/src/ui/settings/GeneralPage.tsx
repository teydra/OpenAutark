// Settings › General (B-078, D17 – owner 06.11.2026: only what is really worth it), in the group "This device" (CEO
// 17.12.2026; the picture, name and usage count are Settings › Profile, the company name and logo the header, CompanyHead.tsx):
// appearance (the theme, on the PC's window only – a phone follows its own light/dark; finer looks are <data>/theme.css;
// 21.11.2026 the Labels and Text sizes in px, kept on this device – lib/text-size.ts),
// notifications (the sound – to-dos, blockers and important
// messages always arrive, notify/service.ts) and behaviour (start at login – desktop window only; closing the window
// always keeps agents running in the tray, the tray's Quit ends them (20.11.2026: no second toggle for that) –, keep this
// PC awake without keeping the screen on, the memory all of Autark may use on this PC (18.12.2026; 0 = automatic), Enter
// sends). The app is English only (CEO 14.12.2026: no language choice); the time zone comes from the PC; the AI notices
// the language the person speaks and keeps profile.language and profile.notes itself (skill app-settings). The removed rows'
// keys stay in settings.json for the AI. Every row is a view on settings.json. A securely paired owner phone
// also edits profile and day, and (owner 12.11.2026) the PC's own start at login, marked as changing the PC (the automatic
// update download sits in About, beside the version, on every device); colleagues and plain-LAN devices do not.
// 28.11.2026: inside the Android app, Behavior also shows the phone's own "Include phone audio" (lib/phone-audio.ts – the
// app keeps it, not settings.json).
// 01.12.2026: in the Windows app, Behavior says when the desktop broker is not set up and offers it (BrokerRow.tsx).
// task_ss5jx8n6: Behavior says in one line when no bash runs on the Windows PC (bash-view.ts).
// 08.12.2026: Behavior says when a Linux PC runs Autark without Chromium's sandbox, with the command (SandboxRow.tsx).
// 08.12.2026: on a Wayland PC, Behavior says in one line that there is no floating bubble (main/bubble-owner.ts).
// 17.12.2026: last, "Connect other apps (Audio Port)" of this PC (CallVoice.tsx AudioPortGroup, placed by Settings.tsx).
// Owns: these rows and their mapping onto Settings fields. Never: invents options without effect.

import { useEffect } from 'preact/hooks';
import { aiOf, MEMORY_MAX_GB, type NotificationSettings, type Preferences } from '../../shared/model/system.ts';
import { setPhoneAudio, usePhoneAudio } from '../lib/phone-audio.ts';
import { setHotword, useHotword } from '../lib/hotword.ts';
import { bridge, os } from '../lib/platform.ts';
import { canEditOwnerSettings } from '../lib/session.ts';
import { loadSystemInfo, settings, systemInfo, updateSettings } from '../lib/store.ts';
import { desktopBubble } from '../shell/DesktopBubbleHandle.tsx';
import { BrokerRow } from './BrokerRow.tsx';
import { SandboxRow } from './SandboxRow.tsx';
import { bashRowView } from './bash-view.ts';
import { memoryHint, memoryTaken } from './memory-view.ts';
import { LABELS, labelPx, setSize, TEXT, textPx } from '../lib/text-size.ts';
import { act, Group, PxField, Row, Segmented, Toggle } from './controls.tsx';

const START_HINT = 'Agents keep working in the background';
/** 16.12.2026: "Wake this PC for scheduled work" says what stands in its way – the start task, or Windows' wake timers. */
function wakeHint(openAtLogin: boolean, timers: { ac: boolean; battery: boolean } | undefined, start: string): string {
  if (!openAtLogin) return `Needs "${start}"`;
  if (timers && !timers.ac) return 'Allow wake timers in Windows Power Options';
  return `Wakes the PC for timed work${timers && !timers.battery ? ', not on battery' : ''}`;
}
const THEMES = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] as const;

export function GeneralPage() {
  const value = settings.value;
  const memoryGb = value ? aiOf(value).memoryGb : 0; // 0 = automatic
  useEffect(() => void loadSystemInfo(), [memoryGb]); // the number that counts on the PC may have changed, also by another company
  if (!value) return null;
  const prefs = value.preferences;
  const notes = value.notifications;
  const setPrefs = (patch: Partial<Preferences>) => act(() => updateSettings({ preferences: patch }), 'Could not save');
  const setNotes = (patch: Partial<NotificationSettings>) => act(() => updateSettings({ notifications: patch }), 'Could not save');
  const locked = !canEditOwnerSettings();
  const installed = systemInfo.value?.packaged === true; // the launcher registers only in the installed app
  const pcOs = bridge ? os : systemInfo.value?.platform === 'win32' ? 'windows' : 'other'; // the PC's, not this phone's
  const start = pcOs === 'windows' ? 'Start with Windows' : 'Start at login';
  const remote = !bridge && !locked; // my secure phone changes the PC's behaviour from here
  const onPc = (hint: string) => (remote ? `On your PC: ${hint}` : hint);
  const phoneAudio = usePhoneAudio();
  const wake = useHotword();
  const bash = bashRowView(systemInfo.value); // task_ss5jx8n6: a Windows PC where no bash runs
  const setMemory = (gb: number): number => {
    const next = memoryTaken(gb, memoryGb);
    if (next !== memoryGb) void act(() => updateSettings({ ai: { memoryGb: next } }), 'Could not save');
    return next;
  };

  return (
    <>
      <Group title="Appearance">
        {bridge && ( // feedback 16.11.2026 F15: a phone follows its own light/dark (lib/theme.ts), so the setting is the PCs'
          <Row label="Theme" hint="Ask your AI for other looks" reserve>
            <Segmented label="Theme" value={prefs.theme} options={[...THEMES]} onChange={(theme) => void setPrefs({ theme })} />
          </Row>
        )}
        {/* owner 21.11.2026: two text sizes in px, kept on this device (lib/text-size.ts) */}
        <Row label="Labels size" hint="Headings and names">
          <PxField label="Labels size" value={labelPx.value} min={LABELS.min} max={LABELS.max} onCommit={(px) => setSize(LABELS, px)} />
        </Row>
        <Row label="Text size" hint={`Chats and long texts${bridge ? ` – also ${os === 'mac' ? '⌘' : 'Ctrl'} + and −` : ''}`}>
          <PxField label="Text size" value={textPx.value} min={TEXT.min} max={TEXT.max} onCommit={(px) => setSize(TEXT, px)} />
        </Row>
      </Group>

      <Group title="Notifications">
        <Row label="Sound" hint="Important alerts always arrive">
          <Toggle label="Sound" checked={notes.sound} onChange={(sound) => void setNotes({ sound })} />
        </Row>
        <Row label="While an agent uses this PC" hint="Shows who is using it, with a Watch button">
          <Toggle label="Show a line while an agent uses this PC" checked={notes.computerUse} onChange={(computerUse) => void setNotes({ computerUse })} />
        </Row>
      </Group>

      <Group title="Behavior">
        {(bridge || remote) && (
          <Row label={start} hint={onPc(installed ? START_HINT : 'Works in the installed app only')} disabled={!installed}>
            <Toggle label={start} checked={prefs.openAtLogin} disabled={!installed} onChange={(openAtLogin) => void setPrefs({ openAtLogin })} />
          </Row>
        )}
        {(bridge || remote) && (
          <Row label="Keep this PC awake" hint={onPc('On battery only while agents are working')}>
            <Toggle label="Keep this PC awake" checked={prefs.keepPcAwake} onChange={(keepPcAwake) => void setPrefs({ keepPcAwake })} />
          </Row>
        )}
        {(bridge || remote) && ( // 18.12.2026: one budget for all companies on the PC (runtime/system/pc-memory.ts)
          <Row label="Memory for Autark" hint={onPc(memoryHint(memoryGb, systemInfo.value?.memoryBudgetGb))}>
            <PxField label="Memory for Autark" unit="GB" value={memoryGb} min={0} max={MEMORY_MAX_GB} onCommit={setMemory} />
          </Row>
        )}
        {(bridge || remote) && pcOs === 'windows' && installed && (
          <Row label="Wake this PC for scheduled work" hint={onPc(wakeHint(prefs.openAtLogin, systemInfo.value?.wakeTimers, start))}>
            <Toggle label="Wake this PC for scheduled work" checked={prefs.wakeForWork !== false} onChange={(wakeForWork) => void setPrefs({ wakeForWork })} />
          </Row>
        )}
        {phoneAudio && ( // 28.11.2026 (task_ce8270pp): this phone's own switch, kept by the Android app (lib/phone-audio.ts)
          <Row label={phoneAudio.title} hint={phoneAudio.text} disabled={!phoneAudio.available}>
            <Toggle label={phoneAudio.title} checked={phoneAudio.on && phoneAudio.available} disabled={!phoneAudio.available} onChange={(on) => { setPhoneAudio(on); }} />
          </Row>
        )}
        {wake && ( // 16.12.2026: "Hey Autark" opens the bubble listening, kept by the Android app (lib/hotword.ts)
          <Row label={wake.title} hint={wake.text} disabled={!wake.available}>
            <Toggle label={wake.title} checked={wake.on && wake.available} disabled={!wake.available} onChange={(on) => { setHotword(on); }} />
          </Row>
        )}
        {bridge && ( // 26.11.2026, owner: no "Enter sends" on the phone – it is a keyboard setting of the PC
          <Row label="Enter sends" hint={prefs.enterSends ? 'Shift+Enter for a new line' : 'Ctrl+Enter sends'}>
            <Toggle label="Enter sends" checked={prefs.enterSends} onChange={(enterSends) => void setPrefs({ enterSends })} />
          </Row>
        )}
        <SandboxRow />
        {desktopBubble.value.wayland && <Row label="Floating bubble isn't available on Wayland yet" />}
        <BrokerRow />
        {bash && <Row label={bash.label} hint={bash.hint} />}
      </Group>
    </>
  );
}
