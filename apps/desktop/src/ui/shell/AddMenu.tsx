// What the small plus under the user bar opens on the PC, the one place for everything new: a company, a user, the My ID of the
// person's other device, a company that exists already, or an export (Stanislaus 28.12.2026: "at the plus you can directly link a
// new My ID, or an account"). The phone's plus asks the same on the app's own page (onboarding/PhoneHome.tsx).
// In the window of a user without a company (`home`) the first two ways to a company are buttons there, so they are not here again.
// Owns: this menu and the form behind it. Never: makes a user or a company itself (profiles.open, profiles.createCompany).

import { useState } from 'preact/hooks';
import { bridge } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { Menu, type MenuItem } from '../lib/ui.tsx';
import { act } from '../settings/controls.tsx';
import { companyList, pcUsers } from '../settings/settings-lists.ts';
import { ProfileForm } from './LocalProfile.tsx';
import { myIdHere } from './my-id/door.ts';
import { openUser } from './user-groups.ts';

/** A picked export (or backup folder) becomes a new company here; its window opens. */
async function importCompany(): Promise<void> {
  const pick = bridge?.files.pickFolder;
  const path = pick && await act(() => pick('restore'), 'Could not choose a folder');
  if (path) await act(() => rpc.call('companies.import', { path }), 'Could not import the company');
}

export function AddMenu(props: { anchor: HTMLElement | null; open: boolean; onClose: () => void; placement?: 'right-end' | 'bottom-end'; home?: boolean }) {
  const [form, showForm] = useState<'new' | 'join'>();
  const users = pcUsers.value !== undefined;
  const items: MenuItem[] = [
    ...(props.home ? [] : [{ label: 'New company', icon: 'plus' as const, description: 'For you or another user', onSelect: () => showForm('new') }]),
    ...(users ? [{ label: 'New user', icon: 'user-plus' as const, description: 'With their own companies and My ID', onSelect: () => openUser({ begin: 'new' }) }] : []),
    ...(users && myIdHere() ? [{ label: 'Connect my other device', icon: 'device-mobile' as const, description: 'With the My ID from there', onSelect: () => openUser({ begin: 'connect' }) }] : []),
    ...(props.home ? [] : [{ label: 'Connect to an existing company', icon: 'plugs' as const, description: myIdHere() ? 'Enter its Company ID' : 'Enter its Company ID or your My ID', onSelect: () => showForm('join') }]),
    { label: 'Import a company', icon: 'download-simple', description: 'An Autark export, as a new company', onSelect: () => { void importCompany(); } },
  ];
  return <>
    {form && <ProfileForm mode={form} entries={companyList.items.value} close={() => showForm(undefined)} />}
    <Menu anchor={props.anchor} open={props.open} onClose={props.onClose} placement={props.placement ?? 'right-end'} width={300} label="Add" sections={[{ title: 'Add', items }]} />
  </>;
}
