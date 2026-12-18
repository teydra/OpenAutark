// Owns: editing a local profile, joining this company to another one here, and choosing one when creating or joining a company.
import { useState } from 'preact/hooks';
import type { CompanyEntry, LocalProfile } from '../../shared/model/companies.ts';
import { rpc } from '../lib/rpc.ts';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { toastError } from '../lib/toasts.ts';
import { paletteIndex } from '../lib/ui.tsx';
import { companyList } from '../settings/settings-lists.ts';

export const profileLine = (account: LocalProfile) => account.name + ' · @' + account.username;

export function Badge({ name, photo, square, size }: { name: string; photo?: string; square?: boolean; size?: number }) {
  return <span class={`avatar company-pic${square ? ' agent' : ''}`} style={size ? { width: size, height: size, fontSize: Math.round(size * .36) } : undefined} data-color={paletteIndex(name)} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : <span>{Array.from(name.trim())[0]?.toUpperCase() || '?'}</span>}
  </span>;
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

export function ProfileForm({ entries, mode, close }: { entries: CompanyEntry[]; mode: 'new' | 'join' | 'edit'; close: () => void }) {
  const create = mode === 'new';
  const join = mode === 'join';
  const choose = create || join;
  const own = entries.find((entry) => entry.current)?.profile;
  // This company first, then the first with an id: the one runtime/root/profiles.ts (createForProfile) takes for it.
  const profiles = new Map<string, LocalProfile>();
  for (const profile of [own, ...entries.map((entry) => entry.profile)]) if (profile && (profile.name || !choose && profile === own) && !profiles.has(profile.id)) profiles.set(profile.id, profile);
  const [selected, select] = useState(!choose || own?.name ? own?.id ?? '' : '');
  const [name, rename] = useState(choose ? '' : own?.name ?? '');
  const [photo, change] = useState(choose ? undefined : own?.photo);
  const [company, setCompany] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const existing = choose || selected !== own?.id ? profiles.get(selected) : undefined; // in My profile: the other one to join
  const ready = (!create || company.trim()) && (existing || name.trim());
  const save = async () => {
    if (!ready || busy) return;
    setFailure('');
    setBusy(true);
    try {
      const identity = existing ? { profileId: existing.id } : { name, photo };
      if (join) await rpc.call('profiles.createCompany', { start: 'join', ...identity });
      else if (create) await rpc.call('profiles.createCompany', { company, ...identity });
      else if (existing) await rpc.call('profiles.join', { profileId: existing.id });
      else await rpc.call('profiles.save', { name, photo: photo ?? null });
      companyList.reload();
      close();
    } catch (error) { setFailure(error instanceof Error ? error.message : 'Could not save. Try again.'); setBusy(false); }
  };
  const fields = <>
    {(choose || profiles.size > 1) && <div class="user-pick" role="radiogroup" aria-label="Users on this PC">
      {Array.from(profiles.values()).map((account) => <button key={account.id} type="button" role="radio" aria-checked={selected === account.id}
        class={`user-pick-row${selected === account.id ? ' chosen' : ''}`} onClick={() => { select(account.id); if (choose) rename(''); }}>
        <Badge name={account.name} photo={account.photo} size={36} /><span><b>{account.name || 'No name yet'}</b><small>@{account.username}</small></span>
      </button>)}
    </div>}
    {(choose || !existing) && <label class="first-run-field">{choose ? 'New user' : 'Your name'}<input class="input" required={!existing} maxLength={120} placeholder={choose ? 'Name of a new user' : undefined} value={name}
      onInput={(e) => { rename(e.currentTarget.value); if (choose) select(''); }} /></label>}
    {existing ? !join && <p class="dialog-text">{create ? 'Use this profile’s calendar and plan sign-ins on this PC.'
      : 'This company then takes this profile’s name and shares its calendar, phones and plan sign-ins. Its own accounts stay. Join only if this profile is yours too.'}</p> : <>
      <Photo name={name} photo={photo} change={change} />
      <p class="dialog-text">Saved on this PC. This photo appears in the company switcher. Your picture is set in Settings › Profile, the company logo at the top of Settings.</p>
    </>}
    <p role="alert" hidden={!failure}>{failure}</p>
  </>;
  if (join) return <form class="set-row local-profile" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    {fields}
    <button type="submit" class="button primary small" style={{ justifySelf: 'start' }} disabled={!ready || busy}>Link profile and continue</button>
  </form>;
  return <Dialog open onClose={close} title={create ? 'New company' : 'My profile'} width={420}>
    <form id="local-profile" class="local-profile" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {create && <label class="first-run-field">Company name<input class="input" required maxLength={200} autoFocus value={company} onInput={(e) => setCompany(e.currentTarget.value)} /></label>}
      {fields}
      <DialogActions>
        <button type="button" class="button secondary" onClick={close}>Cancel</button>
        <button form="local-profile" type="submit" class="button primary" disabled={!ready || busy}>{create ? 'Create company' : existing ? 'Join this profile' : 'Save'}</button>
      </DialogActions>
    </form>
  </Dialog>;
}
