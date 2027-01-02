// Settings › Preferences, the first page under "This user" (CEO 30.12.2026): what follows the person to every device:
// the theme and Enter sends (the PC's window only – a phone follows its own light/dark; finer looks are <data>/theme.css),
// the sound (to-dos, blockers and important messages always arrive, notify/service.ts) and the PC's ring tone, played once
// when chosen; which further things notify (finished work, replies) and the quiet hours. They are the person's, so they count
// in all their companies, as does whether their words in company meetings may invite who fits; no switch for the usage count (usage-count.ts).
// Owns: these rows. Never: a value of one device (GeneralPage.tsx) or the name and picture (the profile menu).

import { DEFAULT_RINGTONE, RINGTONE_NAMES, RINGTONES } from '../../shared/model/ringtone.ts';
import { tryTone } from '../chat/call/ring-tone.ts';
import { bridge } from '../lib/platform.ts';
import { can, canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { onlyThisCall, onlyThisNow } from '../meeting/room-listening.ts';
import { act, CLEAR, Group, Row, Segmented, Select, TextField, Toggle } from './controls.tsx';

const THEMES = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] as const;
const TONES = RINGTONE_NAMES.map((value) => ({ value, label: RINGTONES[value].label }));

/** What notifies beyond to-dos, blockers and important messages, which always do (settings notifications.pushFor). */
const MORE = [
  { value: 'none', label: 'Only what needs me', kinds: [] },
  { value: 'done', label: 'Also finished work', kinds: ['done'] },
  { value: 'reply', label: 'Also replies', kinds: ['reply'] },
  { value: 'both', label: 'Replies and finished work', kinds: ['done', 'reply'] },
] as const;
const INVITES = [{ value: 'always', label: 'Yes, always' }, { value: 'never', label: 'No' }] as const;
const NIGHT = { from: '22:00', to: '07:00' };

export function PersonPrefs() {
  const value = settings.value;
  if (!value || !can('settings.update')) return null;
  const prefs = value.preferences;
  const locked = !canEditOwnerSettings();
  const save = (patch: Parameters<typeof updateSettings>[0]) => act(() => updateSettings(patch), 'Could not save');
  const { enabled, pushFor, quietHours } = value.notifications;
  const chosen: string[] = enabled ? pushFor.filter((kind) => kind === 'done' || kind === 'reply') : [];
  const more = MORE.find((option) => option.kinds.length === chosen.length && option.kinds.every((kind) => chosen.includes(kind)))?.value ?? 'none';
  const notifyMore = (next: string) => void save({ notifications: {
    enabled: true,
    pushFor: [...pushFor.filter((kind) => kind !== 'done' && kind !== 'reply'), ...MORE.find((option) => option.value === next)!.kinds],
  } });
  // "Only this meeting" and "not asked yet" stand here only while they are so: the two to choose from stay yes and no.
  const invites = prefs.meetingInvites !== 'always' && onlyThisNow.value ? 'once' : prefs.meetingInvites;
  const quietAt = (end: 'from' | 'to', time: string) => { if (quietHours && time) void save({ notifications: { quietHours: { ...quietHours, [end]: time } } }); };
  return (
    <Group hint={locked ? settingsLockNote() : 'These count in all your companies'}>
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
      <Row label="Notify me about" hint="A chat’s own settings can override this">
        <Select label="Notify me about" disabled={locked} value={more} options={MORE.map(({ value, label }) => ({ value, label }))} onChange={notifyMore} />
      </Row>
      <Row label="Quiet hours" hint={quietHours ? 'Replies and finished work stay silent; to-dos that can wait come later' : 'A time without notices for replies and finished work'}>
        <Toggle label="Quiet hours" disabled={locked} checked={Boolean(quietHours)} onChange={(on) => void save({ notifications: { quietHours: on ? NIGHT : CLEAR } })} />
      </Row>
      {quietHours && (
        <Row label="From – to" hint={quietHours.from === quietHours.to ? 'Both the same: no quiet time' : undefined}>
          <TextField type="time" label="Quiet from" disabled={locked} value={quietHours.from} onCommit={(time) => quietAt('from', time)} />
          <TextField type="time" label="Quiet to" disabled={locked} value={quietHours.to} onCommit={(time) => quietAt('to', time)} />
        </Row>
      )}
      {invites && ( // an older PC does not know it
        <Row label="Invite people and agents who fit" hint="For this, your AI provider hears what you say in company meetings">
          <Select label="Invite people and agents who fit" value={invites}
            options={[...INVITES, ...(invites === 'once' ? [{ value: 'once', label: 'Only this meeting' }] : invites === 'ask' ? [{ value: 'ask', label: 'Ask me' }] : [])]}
            onChange={(next) => {
              if (next !== 'always' && next !== 'never') return;
              onlyThisCall.value = undefined;
              void save({ preferences: { meetingInvites: next } });
            }} />
        </Row>
      )}
    </Group>
  );
}
