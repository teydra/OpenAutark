// Profile bubble (bottom of the rail) and its menu: name/company, the companies on this PC (B-072, desktop window only:
// one picked opens its window beside this one – 07.12.2026: side by side – and every company's agents keep working) and Settings. B-078: a "+" beside
// the company name opens the add menu in the same place – New company / Connect to an existing company (identity-sync P5:
// the first run's "Enter a code" – a Company ID, or a My ID; no role to pick, the code decides) – each starts a new
// company whose first run opens that way (companies.open start). 16.11.2026: the "+" also
// imports an export as a new company (settings/CompaniesGroup.tsx), and two companies of the same name get a local menu ordinal. 21.11.2026 (owner): under each company a small line names the person's
// role there – "CEO" in their own, how the firm names them in another ("Designer · Kim"). In the phone layout, where
// the rail with its quota badges is hidden, the menu shows the same badges (QuotaRail). B-084 (decision 7): inside the
// Android app or the native iPhone app (02.12.2026; once its port is here) the menu is the phone sheet – the photo, the name and one status line
// "<company> · 2 of 3 PCs online" (only words: every online PC is linked, there is no picker), the companies this phone is paired with (their pictures, the
// current one ticked; a pick lets the app switch), "Add a company" (the app's scanner screens) and Settings. "Forget
// this phone" lives in Settings › Devices now. 20.11.2026 (owner: "ein Drei-Punkte-Menü ... neben der Firma ... dass man da
// austreten kann ... wie Account-Einstellung"): each company row has its ⋯ (MenuItem.more, its slot always there); it
// opens that company's menu in the same place, like the "+": the open one's account pages, Export…, Leave or Delete
// (settings/company-actions.ts; the questions and calls of Settings › General › Companies). The list carries each
// company's facts (role, linked PCs), so Leave and Delete read as there.
// Owns: the bubble and menu. Never: edits the profile itself (the AI or Settings does), opens or switches a company
// itself (main does, through companies.open; on the phone the app, pwa/phone-companies.ts).

import { Badge, profileLine, ProfileForm } from './LocalProfile.tsx';
import { useRef, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { CompanyEntry, CompanyStart } from '../../shared/model/companies.ts';
import { companyDetail, companyMenuName } from '../../shared/model/companies.ts';
import { HumanAvatar, IconButton, Menu, paletteIndex } from '../lib/ui.tsx';
import type { MenuItem, MenuSection } from '../lib/ui.tsx';
import { avatarInitials } from '../../shared/text/avatar-looks.ts';
import { isMobile, settings } from '../lib/store.ts';
import { go } from '../lib/router.ts';
import { comboLabel } from '../lib/hotkeys.ts';
import { bridge, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { openFeedback } from '../feedback/feedback.ts';
import { DeleteDialog, exportCompany, importCompany, leaveCompany } from '../settings/CompaniesGroup.tsx';
import { companyLine, companyMenu } from '../settings/company-actions.ts';
import { companyList } from '../settings/settings-lists.ts';
import type { CompanyAction } from '../settings/company-actions.ts';
import { inNativeApp } from '../pwa/native.ts';
import { addCompany, phoneCompanies, phoneStatus, statusLine, switchCompany } from '../pwa/phone-companies.ts';
import type { PhoneCompany } from '../pwa/phone-companies.ts';
import { QuotaRail } from './QuotaRail.tsx';

/** The command palette's Feedback: a screenshot, then the feedback page. */
export { openFeedback };

const ITEMS: MenuItem[] = [
  { label: 'Settings', hint: comboLabel('mod+,'), onSelect: () => go.settings() },
];

/** The companies on this PC (Settings' list too, settings-lists.ts), kept between openings: the menu opens at its full height. */
const companies = companyList.items;
const loadCompanies = companyList.reload;

function openCompany(params: { id: string | null } | { create: true; start: CompanyStart }): void {
  rpc.call('companies.open', params).catch((error: unknown) => toastError(error, 'Could not open the company'));
}

/** The company menu's "+" (B-078): each one starts a new company folder; its first run opens that way (`--start=`). */
const addItems = (create: () => void): MenuItem[] => [
  { label: 'New company', description: 'Use a profile or create one', onSelect: create },
  { label: 'Connect to an existing company', description: 'Enter a code – its Company ID, or your My ID', onSelect: () => openCompany({ create: true, start: 'join' }) },
  { label: 'Import a company', description: 'An export from Autark, as a new company here', onSelect: () => { void importCompany(); } }, // 16.11.2026
];

/** The companies (the current one ticked; shared names get an ordinal – companyDetail), each with its ⋯; none where there is no list (a test profile, the PWA). */
function companySections(list: CompanyEntry[], more: (company: CompanyEntry) => void): MenuSection[] {
  if (!list.length) return [];
  return [{ items: list.map((company) => {
    const account = company.profile;
    const line = account?.name ? profileLine(account) : companyDetail(company, list);
    return {
      label: companyMenuName(company.label, company.folder),
      ...(line ? { description: line } : {}),
      lead: <span class="profile-pair"><Badge name={company.label} square />{account && <Badge name={account.name} photo={account.photo} />}</span>,
      checked: company.current,
      onSelect: () => { if (!company.current) openCompany({ id: company.id }); },
      more: { label: `More for ${companyMenuName(company.label, company.folder)}`, onSelect: () => more(company) },
    };
  }) }];
}

/** What a row of a company's ⋯ menu does: an account page of Settings, or the company's Export… / Leave / Delete. */
function companyAction(entry: CompanyEntry, action: CompanyAction, remove: (entry: CompanyEntry) => void): void {
  if (action === 'profile') go.settings('general');
  else if (action === 'devices') go.settings('devices');
  else if (action === 'models') go.settings('models');
  else if (action === 'export') void exportCompany(entry);
  else if (action === 'leave') void leaveCompany(entry).then((gone) => { if (gone) loadCompanies(); });
  else remove(entry); // Delete: its two questions
}

/** A phone company's 24 px picture: its card photo, else its initials on a colour from its id. */
function CompanyPic(props: { company: PhoneCompany }) {
  const { avatar, id, name } = props.company;
  return (
    <span class="avatar company-pic" data-color={paletteIndex(id)} aria-hidden="true">
      {avatar ? <img src={avatar} alt="" /> : <span>{avatarInitials(companyMenuName(name))}</span>}
    </span>
  );
}

const ADD_COMPANY: MenuItem = { label: 'Add a company', icon: 'plus', description: 'Scan or type another company\'s code', onSelect: () => { addCompany(); } };

/** The phone sheet's sections: the paired companies with "Add a company" under them, then Settings. */
function phoneSections(list: PhoneCompany[]): MenuSection[] {
  const rows: MenuItem[] = list.map((company) => ({
    label: companyMenuName(company.name),
    description: list.filter((other) => companyMenuName(other.name) === companyMenuName(company.name)).length > 1 ? `${list.filter((other) => companyMenuName(other.name) === companyMenuName(company.name)).findIndex((other) => other.id === company.id) + 1}` : undefined,
    lead: <CompanyPic company={company} />,
    checked: company.current,
    onSelect: () => { if (!company.current) switchCompany(company.id); },
  }));
  return [{ items: [...rows, ADD_COMPANY] }, { items: ITEMS }];
}

export function ProfileButton(props: { size?: number; placement?: 'right-end' | 'bottom-end' }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [form, showForm] = useState<'new' | 'edit'>();
  const ADD_ITEMS = addItems(() => showForm('new'));
  const [adding, setAdding] = useState(false);
  const [acting, setActing] = useState<CompanyEntry | null>(null); // the company whose ⋯ menu is open
  const [deleting, setDeleting] = useState<CompanyEntry | null>(null);
  const profile = settings.value?.profile;
  const name = profile?.name || 'Profile';
  const canAdd = companies.value.length > 0;
  const phone = inNativeApp(); // the page is the app's own (owner 27.11.2026; Android or the native iPhone app): it always has the companies
  const current = phoneCompanies.value.find((company) => company.current);
  // 03.12.2026: the head names the company as the list does (this one's entry – "Unnamed company" while it has no name), not the raw saved text
  const desktopCompany = companies.value.find((company) => company.current);
  const headCompany = desktopCompany ? companyMenuName(desktopCompany.label, desktopCompany.folder) : companyMenuName(profile?.company);
  companyList.use(platform === 'desktop'); // a phone or browser belongs to the company it is paired with
  const openOwnProfile = () => { setOpen(false); go.person(HUMAN_ID); };
  const head = phone ? (
    <button type="button" class="profile-head-row phone-head" onClick={openOwnProfile}>
      <HumanAvatar size={40} />
      <div class="profile-head-text">
        <span class="profile-name">{name}</span>
        <span class="profile-status">{statusLine(companyMenuName(current?.name ?? profile?.company), phoneStatus.value)}</span>
      </div>
    </button>
  ) : (
    <div class="profile-head-row">
      <button type="button" class="profile-head" onClick={openOwnProfile}>
        <span class="profile-name">{name}</span>
        {headCompany && <span class="profile-company">{headCompany}</span>}
      </button>
      {desktopCompany?.profile && <button class="button ghost small" onClick={() => { setOpen(false); showForm('edit'); }}>Edit profile</button>}
      {canAdd && <IconButton icon="plus" label="Add a company" class="profile-add" onClick={() => { setOpen(false); setAdding(true); }} />}
    </div>
  );
  return (
    <>
      <button ref={ref} type="button" class="profile-button" aria-label="Profile menu" aria-haspopup="menu" aria-expanded={open} onClick={() => { if (!open) loadCompanies(); setOpen(!open); }}>
        {desktopCompany?.profile ? <Badge name={desktopCompany.profile.name} photo={desktopCompany.profile.photo} size={props.size ?? 36} /> : <HumanAvatar size={props.size ?? 36} />}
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
        sections={phone ? phoneSections(phoneCompanies.value) : [...companySections(companies.value, setActing), { items: ITEMS }]}
      />
      <Menu anchor={ref.current} open={!!acting} onClose={() => setActing(null)} placement={props.placement ?? 'right-end'} width={256} class="profile-menu" label={acting ? companyMenuName(acting.label, acting.folder) : undefined}
        header={acting && <div class="company-head"><span class="profile-name">{companyMenuName(acting.label, acting.folder)}</span><span class="profile-company">{companyLine(acting, false)}</span></div>}
        sections={acting ? [{ items: companyMenu(acting, { only: companies.value.length < 2, canExport: !!bridge?.files.pickFolder }).map((row) => ({ ...row, onSelect: () => companyAction(acting, row.action, setDeleting) })) }] : []} />
      {form && <ProfileForm create={form === 'new'} entries={companies.value} close={() => showForm(undefined)} />}
      <DeleteDialog entry={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); loadCompanies(); }} />
      <Menu anchor={ref.current} open={adding} onClose={() => setAdding(false)} placement={props.placement ?? 'right-end'} width={280} class="profile-menu" label="Add a company" sections={[{ items: ADD_ITEMS }]} />
    </>
  );
}
