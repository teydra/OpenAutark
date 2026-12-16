// Settings › General (B-078, D17 – owner 06.11.2026: only what is really worth it): company name and team photo,
// appearance (the theme, on the PC's window only – a phone follows its own light/dark; finer looks are <data>/theme.css;
// 21.11.2026 the Labels and Text sizes in px, kept on this device – lib/text-size.ts),
// notifications (the sound – to-dos, blockers and important
// messages always arrive, notify/service.ts) and behaviour (start at login – desktop window only; closing the window
// always keeps agents running in the tray, the tray's Quit ends them (20.11.2026: no second toggle for that) –, keep this
// PC awake without keeping the screen on, Enter sends). The app is English only (CEO 14.12.2026: no language choice); the
// time zone comes from the PC; the AI notices the language the person speaks and keeps profile.language and
// profile.notes itself (skill app-settings). The removed rows'
// keys stay in settings.json for the AI. Every row is a view on settings.json. A securely paired owner phone
// also edits profile and day, and (owner 12.11.2026) the PC's own start at login, marked as changing the PC (the automatic
// update download sits in About, beside the version, on every device); colleagues and plain-LAN devices do not.
// 16.11.2026: last, the companies on this PC like accounts – export, import, leave, delete (CompaniesGroup.tsx).
// 28.11.2026: inside the Android app, Behavior also shows the phone's own "Include phone audio" (lib/phone-audio.ts – the
// app keeps it, not settings.json).
// 01.12.2026: in the Windows app, Behavior says when the desktop broker is not set up and offers it (BrokerRow.tsx).
// task_ss5jx8n6: Behavior says in one line when no bash runs on the Windows PC (bash-view.ts).
// 08.12.2026: Behavior says when a Linux PC runs Autark without Chromium's sandbox, with the command (SandboxRow.tsx).
// 08.12.2026: on a Wayland PC, Behavior says in one line that there is no floating bubble (main/bubble-owner.ts).
// 10.12.2026: Behavior has "Count my use anonymously" – settings.usage.count, one value for every device (usage-count.ts).
// Owns: these rows and their mapping onto Settings fields. Never: invents options without effect.

import type { NotificationSettings, Preferences, Profile } from '../../shared/model/system.ts';
import { HumanAvatar } from '../lib/avatar.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { setPhoneAudio, usePhoneAudio } from '../lib/phone-audio.ts';
import { setHotword, useHotword } from '../lib/hotword.ts';
import { isPersonSession } from '../lib/people.ts';
import { bridge, os } from '../lib/platform.ts';
import { canEditOwnerSettings, canUploadOwnerPhoto, settingsLockNote } from '../lib/session.ts';
import { settings, systemInfo, updateSettings } from '../lib/store.ts';
import { desktopBubble } from '../shell/DesktopBubbleHandle.tsx';
import { BrokerRow } from './BrokerRow.tsx';
import { SandboxRow } from './SandboxRow.tsx';
import { bashRowView } from './bash-view.ts';
import { CompaniesGroup } from './CompaniesGroup.tsx';
import { LABELS, labelPx, setSize, TEXT, textPx } from '../lib/text-size.ts';
import { act, CLEAR, Group, PxField, Row, Segmented, TextField, Toggle } from './controls.tsx';
import { paceChoices } from './pace-options.ts';
import { COUNT_HINT, COUNT_LABEL } from './usage-count.ts';

const START_HINT = 'Opens the app when the PC starts and keeps agents working in the background';
/** 16.12.2026: "Wake this PC for scheduled work" says what stands in its way – the start task, or Windows' wake timers. */
function wakeHint(openAtLogin: boolean, timers: { ac: boolean; battery: boolean } | undefined, start: string): string {
  if (!openAtLogin) return `Needs "${start}" – it sets the wake-up time`;
  if (timers && !timers.ac) return 'Windows does not allow wake timers here: Power Options › Change advanced settings › Sleep › Allow wake timers';
  return `Wakes the PC from sleep when work with a time is due${timers && !timers.battery ? ' – not on battery (Windows power plan)' : ''}`;
}
const THEMES = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] as const;

export function GeneralPage() {
  const value = settings.value;
  if (!value) return null;
  const profile = value.profile;
  const prefs = value.preferences;
  const notes = value.notifications;
  const setProfile = (patch: Partial<Profile>) => act(() => updateSettings({ profile: patch }), 'Could not save');
  const setPrefs = (patch: Partial<Preferences>) => act(() => updateSettings({ preferences: patch }), 'Could not save');
  const setNotes = (patch: Partial<NotificationSettings>) => act(() => updateSettings({ notifications: patch }), 'Could not save');
  const locked = !canEditOwnerSettings();
  const photoUpload = canUploadOwnerPhoto();
  const lockNote = settingsLockNote();
  const person = isPersonSession();
  const installed = systemInfo.value?.packaged === true; // the launcher registers only in the installed app
  const pcOs = bridge ? os : systemInfo.value?.platform === 'win32' ? 'windows' : 'other'; // the PC's, not this phone's
  const start = pcOs === 'windows' ? 'Start with Windows' : 'Start at login';
  const remote = !bridge && !locked; // my secure phone changes the PC's behaviour from here
  const onPc = (hint: string) => (remote ? `On your PC: ${hint}` : hint);
  const phoneAudio = usePhoneAudio();
  const wake = useHotword();
  const bash = bashRowView(systemInfo.value); // task_ss5jx8n6: a Windows PC where no bash runs

  const pickPhoto = () => {
    if (!canUploadOwnerPhoto()) return;
    void pickFiles({ accept: 'image/*' }).then(([file]) => {
      if (file) void act(async () => { const ref = await uploadFile(file); await updateSettings({ profile: { avatarFileId: ref.fileId } }); }, 'Could not upload photo');
    });
  };

  return (
    <>
      <Group title="Company" hint={locked ? (person ? 'Your name and title are set by the owner of the organisation' : lockNote) : undefined}>
        <Row label="Team photo" hint={!locked && !photoUpload ? 'Uploading a photo needs file access on this device' : 'Visible in this company’s chats'}>
          <div class="set-inline">
            <HumanAvatar size={36} />
            {photoUpload && <button type="button" class="button secondary small" onClick={pickPhoto}>Change</button>}
            {!locked && <button type="button" class="button ghost small" disabled={!profile.avatarFileId} onClick={() => void setProfile({ avatarFileId: CLEAR })}>Remove</button>}
          </div>
        </Row>
        <Row label="Company" hint="Used by your agents"><TextField label="Company" value={profile.company} disabled={locked} onCommit={(company) => { if (company.trim()) void setProfile({ company: company.trim() }); }} /></Row>
      </Group>

      <Group title="Appearance">
        {bridge && ( // feedback 16.11.2026 F15: a phone follows its own light/dark (lib/theme.ts), so the setting is the PCs'
          <Row label="Theme" hint="More of the look is theme.css in the data folder – ask your AI" reserve>
            <Segmented label="Theme" value={prefs.theme} options={[...THEMES]} onChange={(theme) => void setPrefs({ theme })} />
          </Row>
        )}
        {/* owner 21.11.2026: two text sizes in px, kept on this device (lib/text-size.ts) */}
        <Row label="Labels size" hint={`Headings, chat names, setting names and other short texts · ${LABELS.min}–${LABELS.max} px, ${LABELS.base} by default`}>
          <PxField label="Labels size" value={labelPx.value} min={LABELS.min} max={LABELS.max} onCommit={(px) => setSize(LABELS, px)} />
        </Row>
        <Row label="Text size" hint={`Chats, prompts and other long texts · ${TEXT.min}–${TEXT.max} px, ${TEXT.base} by default${bridge ? ` – also ${os === 'mac' ? '⌘' : 'Ctrl'} + and −` : ''}`}>
          <PxField label="Text size" value={textPx.value} min={TEXT.min} max={TEXT.max} onCommit={(px) => setSize(TEXT, px)} />
        </Row>
      </Group>

      <Group title="Notifications">
        <Row label="Sound" hint="To-dos for you, blockers and important messages always arrive">
          <Toggle label="Sound" checked={notes.sound} onChange={(sound) => void setNotes({ sound })} />
        </Row>
        <Row label="While an agent uses this PC" hint="A line at the bottom says who and what, with Watch to open the screen">
          <Toggle label="Show a line while an agent uses this PC" checked={notes.computerUse} onChange={(computerUse) => void setNotes({ computerUse })} />
        </Row>
      </Group>

      <Group title="Behavior">
        {(bridge || remote) && (
          <Row label={start} hint={onPc(installed ? START_HINT : `${START_HINT} – in the installed app`)} disabled={!installed}>
            <Toggle label={start} checked={prefs.openAtLogin} disabled={!installed} onChange={(openAtLogin) => void setPrefs({ openAtLogin })} />
          </Row>
        )}
        {(bridge || remote) && (
          <Row label="Keep this PC awake" hint={onPc('Stays awake on mains power; on battery only for active turns or queued night work. The screen may turn off.')}>
            <Toggle label="Keep this PC awake" checked={prefs.keepPcAwake} onChange={(keepPcAwake) => void setPrefs({ keepPcAwake })} />
          </Row>
        )}
        {(bridge || remote) && pcOs === 'windows' && installed && (
          <Row label="Wake this PC for scheduled work" hint={onPc(wakeHint(prefs.openAtLogin, systemInfo.value?.wakeTimers, start))}>
            <Toggle label="Wake this PC for scheduled work" checked={prefs.wakeForWork !== false} onChange={(wakeForWork) => void setPrefs({ wakeForWork })} />
          </Row>
        )}
        {(bridge || remote) && (
          <Row label="Wait when memory is low" hint={onPc('Wait before starting more agent turns when memory is low or Autark is falling behind. Running turns are not stopped.')}>
            <Toggle label="Wait when memory is low" checked={prefs.memoryAwareTurns !== false} onChange={(memoryAwareTurns) => void setPrefs({ memoryAwareTurns })} />
          </Row>
        )}
        <Row label="Pointer speed" hint={locked ? lockNote : onPc('How fast the agents move the mouse in your style: Like you = the speed of your recorded hand; Default: 1 in the browsers, 0.5 for this PC')}>
          <Segmented label="Pointer speed" {...paceChoices(value.pointer?.pace)} onChange={(next) => { if (!locked) void act(() => updateSettings({ pointer: { pace: next === 'default' ? CLEAR : Number(next) } }), 'Could not save'); }} />
        </Row>
        <Row label={COUNT_LABEL} hint={locked ? lockNote : onPc(COUNT_HINT)}>
          <Toggle label={COUNT_LABEL} checked={value.usage?.count !== false} disabled={locked} onChange={(count) => { if (!locked) void act(() => updateSettings({ usage: { count } }), 'Could not save'); }} />
        </Row>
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

      <CompaniesGroup />
    </>
  );
}
