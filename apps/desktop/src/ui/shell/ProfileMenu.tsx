// Profile bubble (bottom of the rail) and its menu: name/company, the companies on this PC (B-072, desktop window only:
// one picked opens its window beside this one – 07.12.2026: side by side – and every company's agents keep working) and Settings. B-078: a "+" beside
// the company name offers a new company, the place to enter another company's code, or an import.
// Each company shows the person’s role – "CEO" in their own, how the firm names them in another ("Designer · Kim"). In the phone layout, where
// the rail with its quota badges is hidden, the menu shows the same badges (QuotaRail). B-084 (decision 7): inside the
// Android app or the native iPhone app (02.12.2026; once its port is here) the menu is the phone sheet – the photo, the name and one status line
// "<company> · 2 of 3 PCs online" (only words: every online PC is linked, there is no picker), the companies this phone is paired with (their pictures, the
// current one ticked; a pick lets the app switch), "Add a company" (the app's scanner screens) and Settings. "Forget
// this phone" lives in Settings › Devices now. 20.11.2026 (owner: "ein Drei-Punkte-Menü ... neben der Firma ... dass man da
// austreten kann ... wie Account-Einstellung"): each company row has its ⋯ (MenuItem.more, its slot always there); it
// opens that company's menu in the same place, like the "+": the open one's account pages, Export… and (CEO 17.12.2026)
// one "Delete…" (settings/company-actions.ts). Stanislaus 21.12.2026: it asks one question – only this device
// (companies.remove: its folder here goes to the recycle bin once it has stopped, other devices keep it) or all my devices
// (companies.leave: every PC and phone of the person deletes it, one that is off when it next connects). The phone's list
// has the same ⋯ and question once the app can leave; the app does it ({t:'leave', id, all}). Export… writes it into a picked folder (companies.export:
// a backup with its secrets readable); "+" › Import a company makes such a folder a new company here (companies.import).
// CEO 19.12.2026: the own picture stands in the head on the PC too, with a pencil for the own name and picture (OwnProfilePanel).
// Owns: the bubble and menu. Never: saves the profile itself (settings/ProfilePage.tsx does), opens or switches a company
// itself (main does, through companies.open; on the phone the app, pwa/phone-companies.ts).

import { Badge, OwnFace, profileLine, ProfileForm } from './LocalProfile.tsx';
import { useRef, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { CompanyEntry } from '../../shared/model/companies.ts';
import { companyDetail, companyMenuName } from '../../shared/model/companies.ts';
import { IconButton, Menu } from '../lib/ui.tsx';
import { CompanyLogo } from '../lib/avatar.tsx';
import type { MenuItem, MenuSection } from '../lib/ui.tsx';
import { isMobile, settings } from '../lib/store.ts';
import { canEditOwnerSettings } from '../lib/session.ts';
import { go } from '../lib/router.ts';
import { shortcutHint } from '../lib/hotkeys.ts';
import { bridge, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { choose } from '../lib/dialog.tsx';
import { phonePcMayGo, phonePcOwns, usePhonePc } from '../lib/phone-pc.ts';
import { act } from '../settings/controls.tsx';
import { OwnProfilePanel } from '../settings/ProfilePage.tsx';
import { companyLine, companyMenu, deleteQuestion, phoneDeleteQuestion, plural } from '../settings/company-actions.ts';
import { companyList } from '../settings/settings-lists.ts';
import type { CompanyAction } from '../settings/company-actions.ts';
import { inNativeApp } from '../pwa/native.ts';
import { addCompany, phoneCompanies, phoneStatus, statusLine, switchCompany } from '../pwa/phone-companies.ts';
import type { PhoneCompany } from '../pwa/phone-companies.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';
import { QuotaRail } from './QuotaRail.tsx';

const items = (): MenuItem[] => [ // read when shown: isMobile is set after this module loads
  { label: 'Settings', hint: shortcutHint('mod+,'), onSelect: () => go.settings() },
];

/** The companies on this PC (Settings' list too, settings-lists.ts), kept between openings: the menu opens at its full height. */
const companies = companyList.items;
const loadCompanies = companyList.reload;

function openCompany(params: { id: string | null }): void {
  rpc.call('companies.open', params).catch((error: unknown) => toastError(error, 'Could not open the company'));
}

const addItems = (form: (mode: 'new' | 'join') => void): MenuItem[] => [
  { label: 'New company', icon: 'plus', description: 'Start a new one on this PC', onSelect: () => form('new') },
  { label: 'Connect to an existing company', icon: 'plugs', description: 'Enter its Company ID or your My ID', onSelect: () => form('join') },
  { label: 'Import a company', icon: 'download-simple', description: 'An Autark export, as a new company', onSelect: () => { void importCompany(); } }, // 16.11.2026
];

/** The companies (the current one ticked; each with its logo – two of the same name look apart), each with its ⋯; none where there is no list (a test profile, the PWA). */
function companySections(list: CompanyEntry[], more: (company: CompanyEntry) => void): MenuSection[] {
  if (!list.length) return [];
  return [{ items: list.map((company) => {
    const account = company.profile;
    const line = account?.name ? profileLine(account) : companyDetail(company);
    return {
      label: companyMenuName(company.label, company.folder),
      ...(line ? { description: line } : {}),
      lead: <span class="profile-pair"><Badge name={company.label} photo={company.logo} square />{account && <Badge name={account.name} photo={account.photo} />}</span>,
      checked: company.current,
      onSelect: () => { if (!company.current) openCompany({ id: company.id }); },
      more: { label: `More for ${companyMenuName(company.label, company.folder)}`, onSelect: () => more(company) },
    };
  }) }];
}

/** "+" › Import a company: a picked export (or backup folder) becomes a new company here; its window opens. */
async function importCompany(): Promise<void> {
  const pick = bridge?.files.pickFolder;
  const path = pick && await act(() => pick('restore'), 'Could not choose a folder');
  if (path) await act(() => rpc.call('companies.import', { path }), 'Could not import the company');
}

/** Export…: the company into a new folder inside a picked one. */
async function exportCompany(entry: CompanyEntry): Promise<void> {
  const pick = bridge?.files.pickFolder;
  const dir = pick && await act(() => pick('backup'), 'Could not choose a folder');
  const done = dir && await act(() => rpc.call('companies.export', { id: entry.id, dir }), 'Could not export the company');
  if (done) {
    pushToast({
      title: `${entry.label} exported`, body: `${done.path} – secrets.csv holds ${plural(done.secrets, 'secret')} readable: keep the folder private`,
      action: { label: 'Show', run: () => void act(() => rpc.call('files.openPath', { path: done.path }), 'Could not open it') },
    }, 12_000);
  }
}

/** Delete…: one question (deleteQuestion) – from this device (companies.remove), or the person leaves it everywhere (companies.leave). */
async function deleteCompany(entry: CompanyEntry): Promise<void> {
  const where = await choose({ ...deleteQuestion(entry, companies.value.filter((other) => other.id !== entry.id)), value: 'here', confirmLabel: 'Delete', danger: true });
  if (where === 'all') {
    if (!await act(() => rpc.call('companies.leave', { id: entry.id }), 'Could not delete the company')) return;
    pushToast({ title: `${entry.label} is being removed`, body: 'From your other devices too – one that is off now when it next connects.' });
  } else if (where === 'here') {
    if (!await act(() => rpc.call('companies.remove', { id: entry.id }), 'Could not remove the company')) return;
    pushToast({ title: `${entry.label} is being removed`, body: 'Its folder goes to the recycle bin once it has stopped.' });
  } else return;
  loadCompanies();
}

/** The phone list's Delete…: the same question; the app does it – this phone's goodbye, or the leave, which it keeps until a PC of the company has it (phone.leave). */
async function deletePhoneCompany(company: PhoneCompany): Promise<void> {
  if (phonePcOwns(company.id)) { sendNative({ t: 'leave', id: company.id, all: false }); return; } // it lives on this phone: "your PCs keep it" would be wrong, the app asks
  const where = await choose({ ...phoneDeleteQuestion(companyMenuName(company.name), company.person, { pc: phonePcMayGo(company.current), again: nativeCan('offers') }), value: 'here', confirmLabel: 'Delete', danger: true });
  if (where) sendNative({ t: 'leave', id: company.id, all: where === 'all' });
}

/** What a row of a company's ⋯ menu does: an account page of Settings, Export… or Delete…. */
function companyAction(entry: CompanyEntry, action: CompanyAction): void {
  if (action === 'profile') go.settings('team');
  else if (action === 'devices') go.settings('devices');
  else if (action === 'models') go.settings('models');
  else if (action === 'export') void exportCompany(entry);
  else void deleteCompany(entry);
}

const ADD_COMPANY: MenuItem = { label: 'Add a company', icon: 'plus', description: 'Scan or type another company\'s code', onSelect: () => { addCompany(); } };

/** The phone sheet's sections: the paired companies (each with its ⋯ once the app can leave – its 'status' says leave:true)
 *  with "Add a company" under them, then Settings. */
function phoneSections(list: PhoneCompany[], more: (company: PhoneCompany) => void): MenuSection[] {
  const canLeave = nativeCan('leave');
  const rows: MenuItem[] = list.map((company) => {
    const label = companyMenuName(company.name);
    return {
      label,
      description: company.person || undefined,
      lead: <span class="profile-pair"><Badge name={label} photo={company.logo} square /><Badge name={company.person || '?'} photo={company.avatar} /></span>,
      checked: company.current,
      onSelect: () => { if (!company.current) switchCompany(company.id); },
      ...(canLeave ? { more: { label: `More for ${label}`, onSelect: () => more(company) } } : {}),
    };
  });
  return [{ items: [...rows, ADD_COMPANY] }, { items: items() }];
}

export function ProfileButton(props: { size?: number; placement?: 'right-end' | 'bottom-end' }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [form, showForm] = useState<'new' | 'join'>();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [acting, setActing] = useState<CompanyEntry | null>(null); // the company whose ⋯ menu is open
  const [phoneActing, setPhoneActing] = useState<PhoneCompany | null>(null); // on the phone
  const profile = settings.value?.profile;
  const name = profile?.name || 'Profile';
  const canAdd = companies.value.length > 0;
  if (phoneActing) usePhonePc(); // the app answers before Delete… asks
  const phone = inNativeApp(); // the page is the app's own (owner 27.11.2026; Android or the native iPhone app): it always has the companies
  const current = phoneCompanies.value.find((company) => company.current);
  // Stanislaus 21.12.2026: in the app the picture the phone keeps of this company's person is there at once, also right
  // after a switch – no stand-in while this page loads the picture itself.
  const face = (size: number) => phone && current?.avatar ? <Badge name={current.person || name} photo={current.avatar} size={size} /> : <OwnFace size={size} />;
  // 03.12.2026: the head names the company as the list does (this one's entry – "Unnamed company" while it has no name), not the raw saved text
  const desktopCompany = companies.value.find((company) => company.current);
  const headCompany = desktopCompany ? companyMenuName(desktopCompany.label, desktopCompany.folder) : companyMenuName(profile?.company);
  companyList.use(platform === 'desktop'); // a phone or browser belongs to the company it is paired with
  const openOwnProfile = () => { setOpen(false); go.person(HUMAN_ID); };
  const pencil = canEditOwnerSettings() && <IconButton icon="pencil-simple" label="Edit your name and picture" class="profile-add" onClick={() => { setOpen(false); setEditing(true); }} />;
  const head = phone ? (
    <div class="profile-head-row">
      <button type="button" class="profile-own" onClick={openOwnProfile}>
        {face(40)}
        <div class="profile-head-text">
          <span class="profile-name">{name}</span>
          <span class="profile-status">{statusLine(companyMenuName(current?.name ?? profile?.company), phoneStatus.value)}</span>
        </div>
      </button>
      {pencil}
    </div>
  ) : (
    <div class="profile-head-row">
      <button type="button" class="profile-own" onClick={openOwnProfile}>
        <OwnFace size={40} />
        <div class="profile-head-text">
          <span class="profile-name">{name}</span>
          {headCompany && <span class="profile-company"><CompanyLogo size={16} /> {headCompany}</span>}
        </div>
      </button>
      {pencil}
      {canAdd && <IconButton icon="plus" label="Add a company" class="profile-add" onClick={() => { setOpen(false); setAdding(true); }} />}
    </div>
  );
  return (
    <>
      <button ref={ref} type="button" class="profile-button" aria-label="Profile menu" aria-haspopup="menu" aria-expanded={open} onClick={() => { if (!open) loadCompanies(); setOpen(!open); }}>
        {face(props.size ?? 36)}
      </button>
      <Menu
        anchor={ref.current}
        open={open}
        onClose={() => setOpen(false)}
        placement={props.placement ?? 'right-end'}
        width={320}
        class="profile-menu"
        label="Profile"
        header={
          <>
            {head}
            {isMobile.value && <div class="profile-quota"><QuotaRail /></div>}
          </>
        }
        sections={phone ? phoneSections(phoneCompanies.value, setPhoneActing) : [...companySections(companies.value, setActing), { items: items() }]}
      />
      <Menu anchor={ref.current} open={!!phoneActing} onClose={() => setPhoneActing(null)} placement={props.placement ?? 'right-end'} width={256} class="profile-menu" label={phoneActing ? companyMenuName(phoneActing.name) : undefined}
        header={phoneActing && <div class="company-head"><span class="profile-name">{companyMenuName(phoneActing.name)}</span>{phoneActing.person && <span class="profile-company">{phoneActing.person}</span>}</div>}
        sections={phoneActing ? [{ items: [{ label: 'Delete…', description: 'From this phone or all your devices', danger: true, onSelect: () => { void deletePhoneCompany(phoneActing); } }] }] : []} />
      <Menu anchor={ref.current} open={!!acting} onClose={() => setActing(null)} placement={props.placement ?? 'right-end'} width={256} class="profile-menu" label={acting ? companyMenuName(acting.label, acting.folder) : undefined}
        header={acting && <div class="company-head"><span class="profile-name">{companyMenuName(acting.label, acting.folder)}</span><span class="profile-company">{companyLine(acting)}</span></div>}
        sections={acting ? [{ items: companyMenu(acting, { canExport: !!bridge?.files.pickFolder }).map((row) => ({ ...row, onSelect: () => companyAction(acting, row.action) })) }] : []} />
      <OwnProfilePanel open={editing} onClose={() => setEditing(false)} />
      {form && <ProfileForm mode={form} entries={companies.value} close={() => showForm(undefined)} />}
      <Menu anchor={ref.current} open={adding} onClose={() => setAdding(false)} placement={props.placement ?? 'right-end'} width={300} label="Add a company" sections={[{ title: 'Add a company', items: addItems(showForm) }]} />
    </>
  );
}
