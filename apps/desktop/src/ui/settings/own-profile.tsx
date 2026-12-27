// The person's own picture and name (profile.avatarFileId, profile.name), and the picture row. A securely paired owner phone
// changes them too; colleagues and plain-LAN devices may not. On the PC the name is the account's (profiles.save): all its
// companies here take it. PictureRow also sets the company logo (CompanyFields.tsx).
// Owns: how the picture and the name are saved (the profile menu's account view, shell/AccountView.tsx). Never: the
// company's name or logo rows (CompanyFields.tsx), the person's preferences (PersonPrefs.tsx).

import type { ComponentChildren } from 'preact';
import { pickFiles } from '../lib/field/pick-files.ts';
import { uploadFile } from '../lib/files.ts';
import { platform } from '../lib/platform.ts';
import { canEditOwnerSettings, canUploadOwnerPhoto } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { act, CLEAR, Row } from './controls.tsx';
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
