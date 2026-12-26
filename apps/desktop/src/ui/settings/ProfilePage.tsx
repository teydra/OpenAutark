// Settings › Profile (CEO 17.12.2026: settings split into this device, this user and this company): the person's own rows –
// their picture (profile.avatarFileId), their name (profile.name), their preferences (18.12.2026: the theme – on the PC's window
// only, a phone follows its own light/dark; finer looks are <data>/theme.css –, Enter sends, the sound – to-dos, blockers and
// important messages always arrive, notify/service.ts – and the PC's ring tone, played once when chosen); no switch for the usage count (20.12.2026: every install counts,
// usage-count.ts). A securely paired owner phone edits them
// too; colleagues and plain-LAN devices see them locked. On the PC the name is the account's (profiles.save): all its
// companies here take it, and a company that runs under another profile of the same person joins it here. PictureRow also
// sets the company logo (CompanyHead.tsx).
// Owns: these rows, and how the picture and the name are saved (the profile menu's account view, shell/AccountView.tsx, uses the
// same two). Never: the company's name or logo rows (CompanyHead.tsx).

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { DEFAULT_RINGTONE, RINGTONE_NAMES, RINGTONES } from '../../shared/model/ringtone.ts';
import { tryTone } from '../chat/call/ring-tone.ts';
import { JoinProfileForm, otherProfiles, OwnFace } from '../shell/LocalProfile.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { bridge, platform } from '../lib/platform.ts';
import { canEditOwnerSettings, canUploadOwnerPhoto, settingsLockNote } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { act, CLEAR, Group, Row, Segmented, Select, TextField, Toggle } from './controls.tsx';
import { companyList } from './settings-lists.ts';

type PictureField = 'avatarFileId' | 'logoFileId';
/** The company header remembers where a pick or removal began and checks before uploading and saving. */
type PictureGuard = () => Promise<boolean>;

/** This window's account on this PC (its companies share the name and the picture); none on a phone or in a test profile. */
const ownAccount = () => companyList.items.value.find((entry) => entry.current)?.profile;

/** CEO 17.12.2026: the person's picture and the company's logo are two files. `change` uploads one, `clear` takes it away –
 *  each is there only with the right to it; `shown`: there is one to take away. */
export function pictureSteps(field: PictureField, begin?: () => PictureGuard): { shown: boolean; change?: () => void; clear?: () => void } {
  const own = field === 'avatarFileId' ? ownAccount() : undefined;
  const save = async (fileId: string | typeof CLEAR, current?: PictureGuard) => {
    if (current && !await current()) return;
    await updateSettings({ profile: { [field]: fileId } });
    if (own?.name && fileId === CLEAR) await rpc.call('profiles.save', { photo: null }); // removed: the account's older photo does not come back
    if (platform === 'desktop') companyList.reload(); // the profile menu shows the same picture
  };
  const pick = () => {
    if (!canUploadOwnerPhoto()) return;
    const current = begin?.();
    void pickFiles({ accept: 'image/*' }).then(([file]) => {
      if (file) void act(async () => {
        if (current && !await current()) return;
        await save((await uploadFile(file)).fileId, current);
      }, 'Could not upload picture');
    });
  };
  return {
    shown: !!settings.value?.profile[field] || !!own?.photo,
    ...(canUploadOwnerPhoto() ? { change: pick } : {}),
    ...(canEditOwnerSettings() ? { clear: () => void act(() => save(CLEAR, begin?.()), 'Could not save') } : {}),
  };
}

export function PictureRow(props: { label: string; field: PictureField; face: ComponentChildren; begin?: () => PictureGuard }) {
  const { shown, change, clear } = pictureSteps(props.field, props.begin);
  return (
    <Row label={props.label} hint={clear && !change ? 'Uploading a picture needs file access on this device' : undefined}>
      <div class="set-inline">
        {props.face}
        {change && <button type="button" class="button secondary small" onClick={change}>Change</button>}
        {clear && <button type="button" class="button ghost small" disabled={!shown} onClick={clear}>Remove</button>}
      </div>
    </Row>
  );
}

const THEMES = [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] as const;
const TONES = RINGTONE_NAMES.map((value) => ({ value, label: RINGTONES[value].label }));

/** The person's own name as typed in a field: the account's where there is one; an empty one is no name. */
export function renameOwn(typed: string): void {
  const name = typed.trim();
  if (!name) return;
  void act(async () => {
    if (!ownAccount()) { await updateSettings({ profile: { name } }); return; }
    await rpc.call('profiles.save', { name });
    companyList.reload();
  }, 'Could not save');
}

/** The person's own picture and name. */
function OwnRows() {
  return <>
    <PictureRow label="Your picture" field="avatarFileId" face={<OwnFace size={36} />} />
    <Row label="Your name">
      <TextField label="Your name" value={settings.value?.profile.name ?? ''} disabled={!canEditOwnerSettings()} onCommit={renameOwn} />
    </Row>
  </>;
}

export function ProfilePage() {
  const value = settings.value;
  companyList.use(platform === 'desktop');
  const [joining, setJoining] = useState(false);
  if (!value) return null;
  const prefs = value.preferences;
  const locked = !canEditOwnerSettings();
  const save = (patch: Parameters<typeof updateSettings>[0]) => act(() => updateSettings(patch), 'Could not save');
  return (
    <>
      <Group title="You" hint={locked ? settingsLockNote() : undefined}>
        <OwnRows />
        {platform === 'desktop' && !locked && otherProfiles(companyList.items.value).length > 0 && <Row label="Another profile on this PC is yours too" hint="This company joins it: one name, calendar and plan sign-ins">
          <button type="button" class="button secondary small" onClick={() => setJoining(true)}>Join…</button>
        </Row>}
        {joining && <JoinProfileForm entries={companyList.items.value} close={() => setJoining(false)} />}
      </Group>

      <Group title="Preferences" hint="These count in all your companies">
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
          <Toggle label="Sound" checked={value.notifications.sound} onChange={(sound) => void save({ notifications: { sound } })} />
        </Row>
        {bridge && ( // wish 18.12.2026: per person, no page of its own; the Android app rings with its own copy of the bell
          <Row label="Ringtone" hint="When an agent calls">
            <Select label="Ringtone" value={value.notifications.ringtone ?? DEFAULT_RINGTONE} options={TONES}
              onChange={(ringtone) => { tryTone(ringtone); void save({ notifications: { ringtone } }); }} />
          </Row>
        )}
      </Group>
    </>
  );
}
