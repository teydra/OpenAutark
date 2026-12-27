// The person's own preferences, on the page of the device they are using (27.12.2026: there is no Profile page any more):
// the theme and Enter sends (the PC's window only – a phone follows its own light/dark; finer looks are <data>/theme.css),
// the sound (to-dos, blockers and important messages always arrive, notify/service.ts) and the PC's ring tone, played once
// when chosen. They are the person's, so they count in all their companies; no switch for the usage count (usage-count.ts).
// Owns: these rows. Never: a value of one device (GeneralPage.tsx) or the name and picture (the profile menu).

import { DEFAULT_RINGTONE, RINGTONE_NAMES, RINGTONES } from '../../shared/model/ringtone.ts';
import { tryTone } from '../chat/call/ring-tone.ts';
import { bridge } from '../lib/platform.ts';
import { can, canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { act, Group, Row, Segmented, Select, Toggle } from './controls.tsx';

const THEMES = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] as const;
const TONES = RINGTONE_NAMES.map((value) => ({ value, label: RINGTONES[value].label }));

export function PersonPrefs() {
  const value = settings.value;
  if (!value || !can('settings.update')) return null;
  const prefs = value.preferences;
  const locked = !canEditOwnerSettings();
  const save = (patch: Parameters<typeof updateSettings>[0]) => act(() => updateSettings(patch), 'Could not save');
  return (
    <Group title="Preferences" hint={locked ? settingsLockNote() : 'These count in all your companies'}>
      {bridge && ( // feedback 16.11.2026 F15: a phone follows its own light/dark (lib/theme.ts), so the setting is the PCs'
        <Row label="Theme" hint="Ask your AI for other looks" reserve>
          <Segmented label="Theme" value={prefs.theme} options={[...THEMES]} onChange={(theme) => void save({ preferences: { theme } })} />
        </Row>
      )}
      {bridge && ( // 26.11.2026, owner: no "Enter sends" on the phone – it is a keyboard setting of the PC
        <Row label="Enter sends" hint={prefs.enterSends ? 'Shift+Enter for a new line' : 'Ctrl+Enter sends'}>
          <Toggle label="Enter sends" checked={prefs.enterSends} onChange={(enterSends) => void save({ preferences: { enterSends } })} />
        </Row>
      )}
      <Row label="Sound" hint="Important alerts always arrive">
        <Toggle label="Sound" disabled={locked} checked={value.notifications.sound} onChange={(sound) => void save({ notifications: { sound } })} />
      </Row>
      {bridge && ( // wish 18.12.2026: per person, no page of its own; the Android app rings with its own copy of the bell
        <Row label="Ringtone" hint="When an agent calls">
          <Select label="Ringtone" value={value.notifications.ringtone ?? DEFAULT_RINGTONE} options={TONES}
            onChange={(ringtone) => { tryTone(ringtone); void save({ notifications: { ringtone } }); }} />
        </Row>
      )}
    </Group>
  );
}
