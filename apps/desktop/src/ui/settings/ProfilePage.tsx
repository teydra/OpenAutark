// Settings › Profile (CEO 17.12.2026: settings split into this device, this user and this company): the person's own rows –
// their picture (profile.avatarFileId), their name (profile.name) and "Count my use anonymously" (usage.count: one value
// for every device of the person, usage-count.ts; the Android app follows it). A securely paired owner phone edits them
// too; colleagues and plain-LAN devices see them locked. On the PC the name is the account's (profiles.save): all its
// companies here take it, and a company that runs under another profile of the same person joins it here. PictureRow also sets the company logo (CompanyHead.tsx).
// Owns: these rows and the picture upload. Never: the company's name or logo rows (CompanyHead.tsx).

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { JoinProfileForm, otherProfiles, OwnFace } from '../shell/LocalProfile.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { platform } from '../lib/platform.ts';
import { canEditOwnerSettings, canUploadOwnerPhoto, settingsLockNote } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { act, CLEAR, Group, Row, TextField, Toggle } from './controls.tsx';
import { companyList } from './settings-lists.ts';
import { COUNT_HINT, COUNT_LABEL } from './usage-count.ts';

/** CEO 17.12.2026: the person's picture and the company's logo are two files; Change uploads one, Remove clears it. */
export function PictureRow(props: { label: string; field: 'avatarFileId' | 'logoFileId'; face: ComponentChildren }) {
  const locked = !canEditOwnerSettings();
  const photoUpload = canUploadOwnerPhoto();
  const own = props.field === 'avatarFileId' ? companyList.items.value.find((entry) => entry.current)?.profile : undefined;
  const save = async (fileId: string | typeof CLEAR) => {
    await updateSettings({ profile: { [props.field]: fileId } });
    if (own?.name && fileId === CLEAR) await rpc.call('profiles.save', { name: own.name, photo: null }); // removed: the account's older photo does not come back
    if (platform === 'desktop') companyList.reload(); // the profile menu shows the same picture
  };
  const pick = () => {
    if (!canUploadOwnerPhoto()) return;
    void pickFiles({ accept: 'image/*' }).then(([file]) => {
      if (file) void act(async () => { await save((await uploadFile(file)).fileId); }, 'Could not upload picture');
    });
  };
  return (
    <Row label={props.label} hint={!locked && !photoUpload ? 'Uploading a picture needs file access on this device' : undefined}>
      <div class="set-inline">
        {props.face}
        {photoUpload && <button type="button" class="button secondary small" onClick={pick}>Change</button>}
        {!locked && <button type="button" class="button ghost small" disabled={!settings.value?.profile[props.field] && !own?.photo} onClick={() => void act(() => save(CLEAR), 'Could not save')}>Remove</button>}
      </div>
    </Row>
  );
}

export function ProfilePage() {
  const value = settings.value;
  companyList.use(platform === 'desktop');
  const [joining, setJoining] = useState(false);
  if (!value) return null;
  const locked = !canEditOwnerSettings();
  const save = (patch: Parameters<typeof updateSettings>[0]) => act(() => updateSettings(patch), 'Could not save');
  const account = companyList.items.value.find((entry) => entry.current)?.profile;
  const rename = (name: string) => account
    ? act(async () => { await rpc.call('profiles.save', { name }); companyList.reload(); }, 'Could not save')
    : save({ profile: { name } });
  return (
    <Group title="You" hint={locked ? settingsLockNote() : undefined}>
      <PictureRow label="Your picture" field="avatarFileId" face={<OwnFace size={36} />} />
      <Row label="Your name">
        <TextField label="Your name" value={value.profile.name} disabled={locked} onCommit={(name) => { if (name.trim()) void rename(name.trim()); }} />
      </Row>
      {platform === 'desktop' && !locked && otherProfiles(companyList.items.value).length > 0 && <Row label="Another profile on this PC is yours too" hint="This company joins it: one name, calendar and plan sign-ins">
        <button type="button" class="button secondary small" onClick={() => setJoining(true)}>Join…</button>
      </Row>}
      {joining && <JoinProfileForm entries={companyList.items.value} close={() => setJoining(false)} />}
      <Row label={COUNT_LABEL} hint={COUNT_HINT}>
        <Toggle label={COUNT_LABEL} checked={value.usage?.count !== false} disabled={locked} onChange={(count) => { if (!locked) void save({ usage: { count } }); }} />
      </Row>
    </Group>
  );
}
