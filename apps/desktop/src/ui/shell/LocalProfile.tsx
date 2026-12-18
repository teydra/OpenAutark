// Owns: the person's own face, and choosing a local profile when creating or joining a company (name and picture are edited in Settings › Profile).
import { useState } from 'preact/hooks';
import type { CompanyEntry, LocalProfile } from '../../shared/model/companies.ts';
import { rpc } from '../lib/rpc.ts';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { toastError } from '../lib/toasts.ts';
import { settings } from '../lib/store.ts';
import { HumanAvatar, paletteIndex } from '../lib/ui.tsx';
import { companyList } from '../settings/settings-lists.ts';

export const profileLine = (account: LocalProfile) => account.name + ' · @' + account.username;

export function Badge({ name, photo, square, size }: { name: string; photo?: string; square?: boolean; size?: number }) {
  return <span class={`avatar company-pic${square ? ' agent' : ''}`} style={size ? { width: size, height: size, fontSize: Math.round(size * .36) } : undefined} data-color={paletteIndex(name)} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : <span>{Array.from(name.trim())[0]?.toUpperCase() || '?'}</span>}
  </span>;
}

/** The person's own picture: the one of Settings › Profile, else their account's photo, else initials. */
export function OwnFace({ size }: { size: number }) {
  const account = companyList.items.value.find((entry) => entry.current)?.profile;
  return account?.photo && !settings.value?.profile.avatarFileId ? <Badge name={account.name} photo={account.photo} size={size} /> : <HumanAvatar size={size} />;
}

/** Only a small square thumbnail stays in the profile, never a path or the original's metadata. */
export function Photo({ name, photo, change }: { name: string; photo?: string; change: (value?: string) => void }) {
  async function pick() {
    try {
      const [file] = await pickFiles({ accept: 'image/*' });
      if (!file) return;
      const image = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 120;
      const side = Math.min(image.width, image.height);
      canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 120, 120);
      image.close();
      change(canvas.toDataURL('image/jpeg', 0.85));
    } catch (error) { toastError(error, 'Could not open photo'); }
  }
  return <div class="set-inline"><Badge name={name} photo={photo} />
    <button class="button secondary small" type="button" onClick={() => void pick()}>{photo ? 'Change photo' : 'Add photo'}</button>
    {photo && <button class="button ghost small" type="button" onClick={() => change()}>Remove</button>}
  </div>;
}

export function ProfileForm({ entries, mode, close }: { entries: CompanyEntry[]; mode: 'new' | 'join'; close: () => void }) {
  const create = mode === 'new';
  const join = mode === 'join';
  const own = entries.find((entry) => entry.current)?.profile;
  const profiles = new Map(entries.flatMap(({ profile }) => profile?.name ? [[profile.id, profile] as const] : []));
  const [selected, select] = useState(own?.name ? own.id : '');
  const [name, rename] = useState('');
  const [photo, change] = useState<string>();
  const [company, setCompany] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const existing = profiles.get(selected);
  const ready = (!create || company.trim()) && (existing || name.trim());
  const save = async () => {
    if (!ready || busy) return;
    setFailure('');
    setBusy(true);
    try {
      const identity = existing ? { profileId: existing.id } : { name, photo };
      if (join) await rpc.call('profiles.createCompany', { start: 'join', ...identity });
      else await rpc.call('profiles.createCompany', { company, ...identity });
      companyList.reload();
      close();
    } catch (error) { setFailure(error instanceof Error ? error.message : 'Could not save. Try again.'); setBusy(false); }
  };
  const fields = <>
    <div class="user-pick" role="radiogroup" aria-label="Users on this PC">
      {Array.from(profiles.values()).map((account) => <button key={account.id} type="button" role="radio" aria-checked={selected === account.id}
        class={`user-pick-row${selected === account.id ? ' chosen' : ''}`} onClick={() => { select(account.id); rename(''); }}>
        <Badge name={account.name} photo={account.photo} size={36} /><span><b>{account.name}</b><small>@{account.username}</small></span>
      </button>)}
    </div>
    <label class="first-run-field">New user<input class="input" required={!existing} maxLength={120} placeholder="Name of a new user" value={name}
      onInput={(e) => { rename(e.currentTarget.value); select(''); }} /></label>
    {existing ? !join && <p class="dialog-text">Use this profile’s calendar and plan sign-ins on this PC.</p> : <>
      <Photo name={name} photo={photo} change={change} />
      <p class="dialog-text">Saved on this PC. You can change your picture later in Settings › Profile, the company logo at the top of Settings.</p>
    </>}
    <p role="alert" hidden={!failure}>{failure}</p>
  </>;
  if (join) return <form class="set-row local-profile" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    {fields}
    <button type="submit" class="button primary small" style={{ justifySelf: 'start' }} disabled={!ready || busy}>Link profile and continue</button>
  </form>;
  return <Dialog open onClose={close} title="New company" width={420}>
    <form id="local-profile" class="local-profile" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label class="first-run-field">Company name<input class="input" required maxLength={200} autoFocus value={company} onInput={(e) => setCompany(e.currentTarget.value)} /></label>
      {fields}
      <DialogActions>
        <button type="button" class="button secondary" onClick={close}>Cancel</button>
        <button form="local-profile" type="submit" class="button primary" disabled={!ready || busy}>Create company</button>
      </DialogActions>
    </form>
  </Dialog>;
}
