// Owns: the person's own face, and the two forms behind "+" beside the company name (ProfileMenu.tsx), each with the local
// profile to use: a new company, or the code of an existing one (name and picture are edited in Settings › Profile).
// CEO 18.12.2026: Connect asks for the other side's code first and looks for it (remote.find) before a company is made
// here, so a wrong code, nobody online or Cancel leave nothing behind; the new window then asks with that code.
// CEO 20.12.2026: "New company" from a company whose user has a name – or on a PC with only one named user – asks only the
// company's name and takes that user (knownUser).
// Also JoinProfileForm: this company goes to another profile of the same person here (Settings › Profile).
import { useEffect, useRef, useState } from 'preact/hooks';
import { companyMenuName, type CompanyEntry, type LocalProfile } from '../../shared/model/companies.ts';
import { rpc } from '../lib/rpc.ts';
import { fileBlob, fileUrlReady } from '../lib/files.ts';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { toastError } from '../lib/toasts.ts';
import { settings } from '../lib/store.ts';
import { HumanAvatar, paletteIndex } from '../lib/ui.tsx';
import { FIND_CODE_HINT, readCode, typedCode } from '../settings/connect-text.ts';
import { companyList } from '../settings/settings-lists.ts';

export const profileLine = (account: LocalProfile) => account.name + ' · @' + account.username;

export function Badge({ name, photo, square, size }: { name: string; photo?: string; square?: boolean; size?: number }) {
  return <span class={`avatar company-pic${square ? ' agent' : ''}`} style={size ? { width: size, height: size, fontSize: Math.round(size * .36) } : undefined} data-color={paletteIndex(name)} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : <span>{Array.from(name.trim())[0]?.toUpperCase() || '?'}</span>}
  </span>;
}

/** The small square JPEG a profile keeps of a picture (runtime/root/profiles.ts: at most 48,000 characters). */
export async function squareThumb(source: Blob): Promise<string> {
  const image = await createImageBitmap(source);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 120;
  const side = Math.min(image.width, image.height);
  canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 120, 120);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

const thumbed = new Set<string>(); // pictures a thumbnail was asked for in this window (once each)

/**
 * Stanislaus 21.12.2026: the PC's lists (profile menu, company picker, the other companies' rows) show the profile's
 * thumbnail; it follows the picture of Settings › Profile – one for all the person's companies here – once it changed.
 */
function useThumbOf(account: LocalProfile | undefined, fileId: string | undefined): void {
  useEffect(() => {
    if (!account?.name || !fileId || account.photoOf === fileId || thumbed.has(fileId)) return;
    thumbed.add(fileId);
    void (async () => {
      try {
        await fileUrlReady(fileId);
        const blob = fileBlob(fileId); // 22.12.2026: not a fetch of its blob: URL – the desktop page's CSP refuses that, so 0.3.75 never saved a thumbnail here
        if (!blob) return;
        // No name: this window's list may still hold the one from before a rename in another company or on another PC.
        await rpc.call('profiles.save', { photo: await squareThumb(blob), photoOf: fileId });
        companyList.reload();
      } catch { /* a phone, a picture that does not load: the lists keep the last thumbnail */ }
    })();
  }, [account?.id, account?.name, account?.photoOf, fileId]);
}

/** The person's own picture: their profile's thumbnail while it is the picture of Settings › Profile (at once, also right
 * after a switch), else that picture, else initials. */
export function OwnFace({ size }: { size: number }) {
  const account = companyList.items.value.find((entry) => entry.current)?.profile;
  const fileId = settings.value?.profile.avatarFileId;
  useThumbOf(account, fileId);
  const same = settings.value ? !fileId || account?.photoOf === fileId : !!account?.photoOf; // settings not here yet: a thumbnail of a picture
  return account?.photo && same ? <Badge name={account.name} photo={account.photo} size={size} /> : <HumanAvatar size={size} />;
}

/** Only a small square thumbnail stays in the profile, never a path or the original's metadata; `file` is the picked
 * original, for a form that stores it as the picture too (onboarding/AboutCard.tsx). */
export function Photo({ name, photo, change }: { name: string; photo?: string; change: (value?: string, file?: File) => void }) {
  async function pick() {
    try {
      const [file] = await pickFiles({ accept: 'image/*' });
      if (!file) return;
      change(await squareThumb(file), file);
    } catch (error) { toastError(error, 'Could not open photo'); }
  }
  return <div class="set-inline"><Badge name={name} photo={photo} />
    <button class="button secondary small" type="button" onClick={() => void pick()}>{photo ? 'Change photo' : 'Add photo'}</button>
    {photo && <button class="button ghost small" type="button" onClick={() => change()}>Remove</button>}
  </div>;
}

/** This company's first, then the first with an id: the one runtime/root/profiles.ts (chosen) takes for it. */
function namedProfiles(entries: CompanyEntry[]): Map<string, LocalProfile> {
  const profiles = new Map<string, LocalProfile>();
  for (const profile of [entries.find((entry) => entry.current)?.profile, ...entries.map((entry) => entry.profile)]) {
    if (profile?.name && !profiles.has(profile.id)) profiles.set(profile.id, profile);
  }
  return profiles;
}

/** The profiles here this company could join: every named one but its own; none while its own is unknown. */
export function otherProfiles(entries: CompanyEntry[]): LocalProfile[] {
  const own = entries.find((entry) => entry.current)?.profile;
  return own ? Array.from(namedProfiles(entries).values()).filter((profile) => profile.id !== own.id) : [];
}

/**
 * CEO 20.12.2026: the user a "New company" takes without asking – this company's own when it has a name, else the only
 * named user on this PC. Several others and none of them this company's: the person picks; nobody named yet: a new user.
 */
export function knownUser(entries: CompanyEntry[]): LocalProfile | undefined {
  const own = entries.find((entry) => entry.current)?.profile;
  if (own?.name) return own;
  const named = Array.from(namedProfiles(entries).values());
  return named.length === 1 ? named[0] : undefined;
}

/** The companies here that use a profile: what tells two profiles of one name apart (CEO 19.12.2026: no id behind the name). */
export const companiesOf = (entries: CompanyEntry[], id: string): string =>
  entries.filter((entry) => entry.profile?.id === id).map((entry) => companyMenuName(entry.label, entry.folder)).join(', ');

function ProfilePick({ entries, profiles, selected, pick }: { entries: CompanyEntry[]; profiles: LocalProfile[]; selected: string; pick: (id: string) => void }) {
  return <div class="user-pick" role="radiogroup" aria-label="Users on this PC">
    {profiles.map((account) => <button key={account.id} type="button" role="radio" aria-checked={selected === account.id}
      class={`user-pick-row${selected === account.id ? ' chosen' : ''}`} onClick={() => pick(account.id)}>
      <Badge name={account.name} photo={account.photo} size={36} /><span><b>{account.name}</b><small>{companiesOf(entries, account.id)}</small></span>
    </button>)}
  </div>;
}

/** Never by a name alone: the person says which profile here is theirs too. */
export function JoinProfileForm({ entries, close }: { entries: CompanyEntry[]; close: () => void }) {
  const [selected, select] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const join = async () => {
    if (!selected || busy) return;
    setFailure('');
    setBusy(true);
    try {
      await rpc.call('profiles.join', { profileId: selected });
      companyList.reload();
      close();
    } catch (error) { setFailure(error instanceof Error ? error.message : 'Could not save. Try again.'); setBusy(false); }
  };
  return <Dialog open onClose={close} title="Join another profile" width={420}>
    <form id="join-profile" class="local-profile" onSubmit={(event) => { event.preventDefault(); void join(); }}>
      <p class="dialog-text">This company then takes that profile’s name and shares its calendar, phones and plan sign-ins. Its own accounts stay. Join only if that profile is yours too.</p>
      <ProfilePick entries={entries} profiles={otherProfiles(entries)} selected={selected} pick={select} />
      <p class="dialog-text remote-error" role="alert" hidden={!failure}>{failure}</p>
      <DialogActions>
        <button type="button" class="button secondary" onClick={close}>Cancel</button>
        <button form="join-profile" type="submit" class="button primary" disabled={!selected || busy}>Join this profile</button>
      </DialogActions>
    </form>
  </Dialog>;
}

export function ProfileForm({ entries, mode, close }: { entries: CompanyEntry[]; mode: 'new' | 'join'; close: () => void }) {
  const join = mode === 'join';
  const own = entries.find((entry) => entry.current)?.profile;
  const profiles = namedProfiles(entries);
  const [selected, select] = useState(own?.name ? own.id : '');
  const [name, rename] = useState('');
  const [photo, change] = useState<string>();
  const [company, setCompany] = useState('');
  const [typed, setTyped] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const gone = useRef(false);
  useEffect(() => () => { gone.current = true; }, []);
  const said = useRef<HTMLParagraphElement>(null);
  const looking = useRef<HTMLParagraphElement>(null);
  // the profiles above can fill the panel: what Connect or Create says must not stay below its edge
  useEffect(() => { if (failure || busy) (failure ? said : looking).current?.scrollIntoView?.({ block: 'nearest' }); }, [failure, busy]);
  // CEO 20.12.2026: "New company" by a known user asks only the company's name – it is theirs, no user to pick or type again
  const known = join ? undefined : knownUser(entries);
  const existing = known ?? profiles.get(selected);
  const code = readCode(typed);
  const ready = (join ? code.digits : company.trim()) && (existing || name.trim());
  const save = async () => {
    if (!ready || busy) return;
    setFailure('');
    setBusy(true);
    try {
      const identity = existing ? { profileId: existing.id } : { name, photo };
      if (join) {
        await rpc.call('remote.find', { code: code.digits! });
        if (gone.current) return; // cancelled while looking
        await rpc.call('profiles.createCompany', { start: 'join', code: code.digits!, ...identity });
      } else await rpc.call('profiles.createCompany', { company, ...identity });
      companyList.reload();
      if (!gone.current) close();
    } catch (error) { setFailure(error instanceof Error ? error.message : 'Could not save. Try again.'); setBusy(false); }
  };
  const fields = known ? <p ref={said} class="dialog-text remote-error" role="alert" hidden={!failure}>{failure}</p> : <>
    <ProfilePick entries={entries} profiles={Array.from(profiles.values())} selected={selected} pick={(id) => { select(id); rename(''); }} />
    <label class="first-run-field">New user<input class="input" required={!existing} maxLength={120} placeholder="Name of a new user" value={name}
      onInput={(e) => { rename(e.currentTarget.value); select(''); }} /></label>
    {existing ? <p class="dialog-text">Use this profile’s calendar and plan sign-ins on this PC.</p> : <>
      <Photo name={name} photo={photo} change={change} />
      <p class="dialog-text">Saved on this PC. You can change your picture later in Settings › Profile, the company logo at the top of Settings.</p>
    </>}
    <p ref={said} class="dialog-text remote-error" role="alert" hidden={!failure}>{failure}</p>
    {join && <p ref={looking} class="dialog-text" role="status" hidden={!busy}>{busy && 'Looking for the company…'}</p>}
  </>;
  return <Dialog open onClose={close} title={join ? 'Connect to an existing company' : 'New company'} width={420}>
    <form id="local-profile" class="local-profile" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {join ? <label class="first-run-field">Company ID or My ID<input class="input" required maxLength={200} autoFocus autoComplete="off" inputMode="numeric" placeholder="482 913 076" readOnly={busy} value={typed}
        onInput={(e) => { setTyped(typedCode(e.currentTarget.value)); setFailure(''); }} /><small class={code.problem ? 'remote-error' : 'muted'} role="status">{code.problem ?? FIND_CODE_HINT}</small></label>
        : <label class="first-run-field">Company name<input class="input" required maxLength={200} autoFocus value={company} onInput={(e) => setCompany(e.currentTarget.value)} /></label>}
      {fields}
      <DialogActions>
        <button type="button" class="button secondary" onClick={close}>Cancel</button>
        <button form="local-profile" type="submit" class="button primary" disabled={!ready || busy}>{join ? 'Connect' : 'Create company'}</button>
      </DialogActions>
    </form>
  </Dialog>;
}
