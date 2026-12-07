// Settings › General (B-078, D17 – owner 06.11.2026: only what is really worth it): profile (photo, name, company),
// appearance (the theme, on the PC's window only – a phone follows its own light/dark; finer looks are <data>/theme.css;
// 21.11.2026 the Labels and Text sizes in px, kept on this device – lib/text-size.ts),
// notifications (the sound – to-dos, blockers and important
// messages always arrive, notify/service.ts) and behaviour (start at login – desktop window only; closing the window
// always keeps agents running in the tray, the tray's Quit ends them (20.11.2026: no second toggle for that) –, keep this
// PC awake without keeping the screen on, Enter sends). Language reads and writes profile.language (also used in setup).
// Time zone follows the PC. The team's internal language is a separate setting on the AI page. Every row is a view on settings.json. A securely paired owner phone
// also edits profile and day, and (owner 12.11.2026) the PC's own start at login, marked as changing the PC (the automatic
// update download sits in About, beside the version, on every device); colleagues and plain-LAN devices do not.
// 16.11.2026: last, the companies on this PC like accounts – export, import, leave, delete (CompaniesGroup.tsx).
// 28.11.2026: inside the Android app, Behavior also shows the phone's own "Include phone audio" (lib/phone-audio.ts – the
// app keeps it, not settings.json).
// 01.12.2026: in the Windows app, Behavior says when the desktop broker is not set up and offers it (BrokerRow.tsx).
// task_ss5jx8n6: Behavior says in one line when no bash runs on the Windows PC (bash-view.ts).
// Owns: these rows and their mapping onto Settings fields. Never: invents options without effect.

import { WELCOME_LANGUAGES, WELCOME_LANGUAGE_NAMES } from '../../shared/text/welcome-languages.ts';
import { t } from '../lib/i18n.ts';
import type { NotificationSettings, Preferences, Profile } from '../../shared/model/system.ts';
import { HumanAvatar } from '../lib/avatar.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { setPhoneAudio, usePhoneAudio } from '../lib/phone-audio.ts';
import { isPersonSession } from '../lib/people.ts';
import { bridge, os } from '../lib/platform.ts';
import { canEditOwnerSettings, canUploadOwnerPhoto, settingsLockNote } from '../lib/session.ts';
import { settings, systemInfo, updateSettings } from '../lib/store.ts';
import { BrokerRow } from './BrokerRow.tsx';
import { bashRowView } from './bash-view.ts';
import { CompaniesGroup } from './CompaniesGroup.tsx';
import { LABELS, labelPx, setSize, TEXT, textPx } from '../lib/text-size.ts';
import { act, CLEAR, Group, PxField, Row, Segmented, TextField, Toggle } from './controls.tsx';
import { paceChoices } from './pace-options.ts';

const themes = () => [{ value: 'system', label: t('general.system') }, { value: 'light', label: t('general.light') }, { value: 'dark', label: t('general.dark') }] as const;

export function GeneralPage() {
  const value = settings.value;
  if (!value) return null;
  const profile = value.profile;
  const lang = profile.language.trim().toLowerCase().split(/[-_]/)[0];
  const knownLanguage = WELCOME_LANGUAGES.some((code) => code === lang);
  const languageLabel = t('general.language');
  const prefs = value.preferences;
  const notes = value.notifications;
  const setProfile = (patch: Partial<Profile>) => act(() => updateSettings({ profile: patch }), t('general.saveError'));
  const setPrefs = (patch: Partial<Preferences>) => act(() => updateSettings({ preferences: patch }), t('general.saveError'));
  const setNotes = (patch: Partial<NotificationSettings>) => act(() => updateSettings({ notifications: patch }), t('general.saveError'));
  const locked = !canEditOwnerSettings();
  const photoUpload = canUploadOwnerPhoto();
  const lockNote = settingsLockNote();
  const person = isPersonSession();
  const installed = systemInfo.value?.packaged === true; // the launcher registers only in the installed app
  const pcOs = bridge ? os : systemInfo.value?.platform === 'win32' ? 'windows' : 'other'; // the PC's, not this phone's
  const start = pcOs === 'windows' ? t('general.startWindows') : t('general.startLogin');
  const remote = !bridge && !locked; // my secure phone changes the PC's behaviour from here
  const onPc = (hint: string) => remote ? t('general.onPc', { hint }) : hint;
  const startHint = t('general.startHint');
  const phoneAudio = usePhoneAudio();
  const bash = bashRowView(systemInfo.value); // task_ss5jx8n6: a Windows PC where no bash runs

  const pickPhoto = () => {
    if (!canUploadOwnerPhoto()) return;
    void pickFiles({ accept: 'image/*' }).then(([file]) => {
      if (file) void act(async () => { const ref = await uploadFile(file); await updateSettings({ profile: { avatarFileId: ref.fileId } }); }, t('general.photoError'));
    });
  };

  return (
    <>
      <Group title={t('general.profile')} hint={locked ? (person ? t('general.profileLocked') : lockNote) : undefined}>
        <Row label={languageLabel} hint={lang !== 'de' && lang !== 'en' ? t('general.languageFallback') : undefined}>
          <select class="set-select" aria-label={languageLabel} value={knownLanguage ? lang : profile.language} disabled={locked}
            onChange={(event) => void setProfile({ language: event.currentTarget.value })}>
            {!knownLanguage && <option value={profile.language}>{profile.language}</option>}
            {WELCOME_LANGUAGES.map((code) => <option key={code} value={code} lang={code}>{WELCOME_LANGUAGE_NAMES[code]}</option>)}
          </select>
        </Row>
        <Row label={t('general.photo')} hint={!locked && !photoUpload ? t('general.photoAccess') : undefined}>
          <div class="set-inline">
            <HumanAvatar size={36} />
            {photoUpload && <button type="button" class="button secondary small" onClick={pickPhoto}>{t('general.change')}</button>}
            {!locked && <button type="button" class="button ghost small" disabled={!profile.avatarFileId} onClick={() => void setProfile({ avatarFileId: CLEAR })}>{t('general.remove')}</button>}
          </div>
        </Row>
        <Row label={t('general.name')}><TextField label={t('general.name')} value={profile.name} disabled={locked} onCommit={(name) => void setProfile({ name: name.trim() })} /></Row>
        <Row label={t('general.company')} hint={t('general.usedByAgents')}><TextField label={t('general.company')} value={profile.company} disabled={locked} onCommit={(company) => void setProfile({ company: company.trim() })} /></Row>
      </Group>

      <Group title={t('general.appearance')}>
        {bridge && ( // feedback 16.11.2026 F15: a phone follows its own light/dark (lib/theme.ts), so the setting is the PCs'
          <Row label={t('general.theme')} hint={t('general.themeHint')} reserve>
            <Segmented label={t('general.theme')} value={prefs.theme} options={[...themes()]} onChange={(theme) => void setPrefs({ theme })} />
          </Row>
        )}
        {/* owner 21.11.2026: two text sizes in px, kept on this device (lib/text-size.ts) */}
        <Row label={t('general.labelSize')} hint={t('general.labelsHint', { min: LABELS.min, max: LABELS.max, base: LABELS.base })}>
          <PxField label={t('general.labelSize')} value={labelPx.value} min={LABELS.min} max={LABELS.max} onCommit={(px) => setSize(LABELS, px)} />
        </Row>
        <Row label={t('general.textSize')} hint={t('general.textHint', { min: TEXT.min, max: TEXT.max, base: TEXT.base }) + (bridge ? t('general.sizeKeys', { key: os === 'mac' ? '⌘' : 'Ctrl' }) : '')}>
          <PxField label={t('general.textSize')} value={textPx.value} min={TEXT.min} max={TEXT.max} onCommit={(px) => setSize(TEXT, px)} />
        </Row>
      </Group>

      <Group title={t('general.notifications')}>
        <Row label={t('general.sound')} hint={t('general.soundHint')}>
          <Toggle label={t('general.sound')} checked={notes.sound} onChange={(sound) => void setNotes({ sound })} />
        </Row>
        <Row label={t('general.computerUse')} hint={t('general.computerUseHint')}>
          <Toggle label={t('general.computerUseToggle')} checked={notes.computerUse} onChange={(computerUse) => void setNotes({ computerUse })} />
        </Row>
      </Group>

      <Group title={t('general.behavior')}>
        {(bridge || remote) && (
          <Row label={start} hint={onPc(installed ? startHint : t('general.installedOnly', { hint: startHint }))} disabled={!installed}>
            <Toggle label={start} checked={prefs.openAtLogin} disabled={!installed} onChange={(openAtLogin) => void setPrefs({ openAtLogin })} />
          </Row>
        )}
        {(bridge || remote) && (
          <Row label={t('general.awake')} hint={onPc(t('general.awakeHint'))}>
            <Toggle label={t('general.awake')} checked={prefs.keepPcAwake} onChange={(keepPcAwake) => void setPrefs({ keepPcAwake })} />
          </Row>
        )}
        {(bridge || remote) && (
          <Row label={t('general.memory')} hint={onPc(t('general.memoryHint'))}>
            <Toggle label={t('general.memory')} checked={prefs.memoryAwareTurns !== false} onChange={(memoryAwareTurns) => void setPrefs({ memoryAwareTurns })} />
          </Row>
        )}
        <Row label={t('general.pointer')} hint={locked ? lockNote : onPc(t('general.pointerHint'))}>
          <Segmented label={t('general.pointer')} {...paceChoices(value.pointer?.pace)} onChange={(next) => { if (!locked) void act(() => updateSettings({ pointer: { pace: next === 'default' ? CLEAR : Number(next) } }), t('general.saveError')); }} />
        </Row>
        {phoneAudio && ( // 28.11.2026 (task_ce8270pp): this phone's own switch, kept by the Android app (lib/phone-audio.ts)
          <Row label={phoneAudio.title} hint={phoneAudio.text} disabled={!phoneAudio.available}>
            <Toggle label={phoneAudio.title} checked={phoneAudio.on && phoneAudio.available} disabled={!phoneAudio.available} onChange={(on) => { setPhoneAudio(on); }} />
          </Row>
        )}
        {bridge && ( // 26.11.2026, owner: no "Enter sends" on the phone – it is a keyboard setting of the PC
          <Row label={t('general.enter')} hint={prefs.enterSends ? t('general.newLine') : t('general.ctrlEnter')}>
            <Toggle label={t('general.enter')} checked={prefs.enterSends} onChange={(enterSends) => void setPrefs({ enterSends })} />
          </Row>
        )}
        <BrokerRow />
        {bash && <Row label={bash.label} hint={bash.hint} />}
      </Group>

      <CompaniesGroup />
    </>
  );
}
