// Owns: the person's own face, and the two forms behind the profile menu's "+" (ProfileMenu.tsx), each with the local
// profile to use: a new company, or the code of an existing one (name and picture are edited in the profile menu).
// CEO 18.12.2026: Connect asks for the other side's code first and looks for it (remote.find) before a company is made
// here, so a cut code or Cancel leaves nothing behind; the new window then asks with that code. A number may find nobody yet
// and is asked for all the same (29.12.2026): only the four digits tell who answers, and that waits in the new window.
// Stanislaus 28.12.2026: "New company" always shows whose it will be. This company's user, or the only named one, is picked
// already (knownUser), so typing the name and pressing Create is enough; another user, a new one or a My ID is one press away.
// The user stands above the company's name: "first you choose a user" (28.12.2026).
// Also JoinProfileForm: this company goes to another profile of the same person here (the account view, AccountView.tsx).
import { useEffect, useRef, useState } from 'preact/hooks';
import { companyMenuName, knownUser, namedProfiles, type CompanyEntry, type LocalProfile } from '../../shared/model/companies.ts';
import { avatarInitials } from '../../shared/text/avatar-looks.ts';
import { TERMS_PRIVACY_URL } from '../../shared/model/terms.ts';
import { openExternal } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { fileBlob, fileUrlReady } from '../lib/files.ts';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { pickFiles } from '../lib/field/pick-files.ts';
import { toastError } from '../lib/toasts.ts';
import { settings } from '../lib/store.ts';
import { HumanAvatar, paletteIndex, Spinner } from '../lib/ui.tsx';
import { findCodeHint, readCode, typedCode } from '../settings/connect-text.ts';
import { companyList, pcUsers } from '../settings/settings-lists.ts';
import { myIdHere } from './my-id/door.ts';
import { openUser, userGroups } from './user-groups.ts';

/** Before a device can reserve a number. Only Company ID follows the company's choice of server. */
export function RegistrationNote({ kind, dialog }: { kind: 'company' | 'user' | 'yes'; dialog?: boolean }) {
  const url = `${TERMS_PRIVACY_URL}#meeting-server`;
  return (
    <p class={dialog ? 'dialog-text' : kind === 'yes' ? 'my-id-small' : 'first-run-note'}>
      {kind === 'company'
        ? 'With company connections on, Autark can automatically reserve a Company ID on the selected meeting server. It sends the number, company public key and signature. '
        : <>{kind === 'user' ? 'Creating a user can register My ID automatically.' : 'Yes registers My ID.'} Your device sends the number, public keys and signatures to our meeting server even with a custom company server or company connections off. </>}
      The server keeps the number, public key fingerprint and setup status indefinitely, even if setup stops.{' '}
      <a href={url} onClick={(event) => { event.preventDefault(); openExternal(url); }}>Privacy details</a>
    </p>
  );
}

export const profileLine = (account: LocalProfile) => account.name + ' · @' + account.username;

export function Badge({ name, photo, square, size }: { name: string; photo?: string; square?: boolean; size?: number }) {
  return <span class={`avatar company-pic${square ? ' agent' : ''}`} style={size ? { width: size, height: size, fontSize: Math.round(size * .36) } : undefined} data-color={paletteIndex(name)} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : <span>{square ? Array.from(name.trim())[0]?.toUpperCase() || '?' : avatarInitials(name)}</span>}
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
 * thumbnail; it follows the person's own picture – one for all the person's companies here – once it changed.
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

/** The person's own picture: their profile's thumbnail while it is the person's own (at once, also right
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
/** `reading`: true while a picked picture is being made small. */
export function Photo({ name, photo, change, disabled, reading }: { name: string; photo?: string; change: (value?: string, file?: File) => void; disabled?: boolean; reading?: (on: boolean) => void }) {
  async function pick() {
    try {
      const [file] = await pickFiles({ accept: 'image/*' });
      if (!file) return;
      reading?.(true);
      change(await squareThumb(file), file);
    } catch (error) { toastError(error, 'Could not open photo'); } finally { reading?.(false); }
  }
  return <div class="set-inline"><Badge name={name} photo={photo} />
    <button class="button secondary small" type="button" disabled={disabled} onClick={() => void pick()}>{photo ? 'Change photo' : 'Add photo'}</button>
    {photo && <button class="button ghost small" type="button" disabled={disabled} onClick={() => change()}>Remove</button>}
  </div>;
}


/** The profiles here this company could join: every named one but its own; none while its own is unknown. A user added on this
 * PC is another person: not offered, and their own company is offered nobody. */
export function otherProfiles(entries: CompanyEntry[]): LocalProfile[] {
  const here = entries.find((entry) => entry.current);
  if (!here?.profile || here.userAdded) return [];
  const others = new Set([here.profile.id, ...entries.flatMap(({ profile, userAdded }) => (profile && userAdded ? [profile.id] : []))]);
  return Array.from(namedProfiles(entries).values()).filter((profile) => !others.has(profile.id));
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
        <button form="join-profile" type="submit" class="button primary" disabled={!selected || busy}
          onKeyDown={(event) => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}>Join this profile</button>
      </DialogActions>
    </form>
  </Dialog>;
}

export function ProfileForm({ entries, mode, close }: { entries: CompanyEntry[]; mode: 'new' | 'join'; close: () => void }) {
  const join = mode === 'join';
  const current = entries.find((entry) => entry.current);
  const own = current?.profile;
  const known = join ? undefined : knownUser(entries);
  const profiles = namedProfiles(entries);
  for (const { id, name, photo } of userGroups(entries, pcUsers.value)) if (name && !profiles.has(id)) profiles.set(id, { id, name, username: '', photo });
  const [selected, select] = useState(own?.name ? own.id : known?.id ?? '');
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
  const existing = profiles.get(selected);
  // this company knows no name yet: picking the only user there is, or typing the first name, names the person who is here (profiles.ts own)
  const here = !own?.name && (existing ? existing.id === known?.id && !current?.userAdded : !profiles.size);
  const inMenu = myIdHere(); // a person's own number then joins in the profile menu, and only a company's code here
  const code = readCode(typed, inMenu);
  const ready = (join ? code.code : company.trim()) && (existing || name.trim());
  const save = async () => {
    if (!ready || busy) return;
    setFailure('');
    setBusy(true);
    try {
      const identity = { ...(existing ? { profileId: existing.id } : { name, photo }), ...(here ? { own: true } : {}) };
      if (join) {
        await rpc.call('remote.find', { code: code.code! });
        if (gone.current) return; // cancelled while looking
        await rpc.call('profiles.createCompany', { start: 'join', code: code.code!, ...identity });
      } else await rpc.call('profiles.createCompany', { company, ...identity });
      companyList.reload();
      if (!gone.current) close();
    } catch (error) { setFailure(error instanceof Error ? error.message : 'Could not save. Try again.'); setBusy(false); }
  };
  const fields = <>
    {!join && profiles.size > 0 && <p class="dialog-text">Who is it for?</p>}
    <ProfilePick entries={entries} profiles={Array.from(profiles.values())} selected={selected} pick={(id) => { select(id); rename(''); }} />
    <label class="first-run-field">New user<input class="input" required={!existing} maxLength={120} placeholder="Name of a new user" value={name}
      onInput={(e) => { rename(e.currentTarget.value); select(''); }} /></label>
    {!join && inMenu && pcUsers.value && <button type="button" class="button secondary small" onClick={() => { close(); openUser({ begin: 'connect', setup: true }); }}>Connect with a My ID instead</button>}
    {existing ? <p class="dialog-text">Use this profile’s calendar and plan sign-ins on this PC.</p> : <>
      <Photo name={name} photo={photo} change={change} />
      <p class="dialog-text">Saved on this PC. You can change your picture later in the profile menu, and the company logo in the ⋯ beside the company.</p>
    </>}
  </>;
  const news = <>
    <p ref={said} class="dialog-text remote-error" role="alert" hidden={!failure}>{failure}</p>
    {join && <p ref={looking} class="dialog-text" role="status" hidden={!busy}>{busy && <><Spinner inline label="" /> Looking for the company</>}</p>}
  </>;
  return <Dialog open onClose={close} title={join ? 'Connect to an existing company' : 'New company'} width={420}>
    <form id="local-profile" class="local-profile" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {!join && fields}
      {join ? <label class="first-run-field">{inMenu ? 'Company ID' : 'Company ID or My ID'}<input class="input" required maxLength={200} autoFocus autoComplete="off" inputMode="numeric" placeholder="482 913 076" readOnly={busy} value={typed}
        onInput={(e) => { setTyped(typedCode(e.currentTarget.value)); setFailure(''); }} /><small class={code.problem ? 'remote-error' : 'muted'} role="status">{code.problem ?? findCodeHint(inMenu)}</small></label>
        : <label class="first-run-field">Company name<input class="input" required maxLength={200} autoFocus={!!selected} value={company} onInput={(e) => setCompany(e.currentTarget.value)} /></label>}
      {join && fields}
      {news}
      {!existing && <RegistrationNote kind="user" dialog />}
      {!join && <RegistrationNote kind="company" dialog />}
      <DialogActions>
        <button type="button" class="button secondary" onClick={close}>Cancel</button>
        <button form="local-profile" type="submit" class="button primary" disabled={!ready || busy}>{join ? 'Connect' : 'Create company'}</button>
      </DialogActions>
    </form>
  </Dialog>;
}
