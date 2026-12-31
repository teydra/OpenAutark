// Profile bubble (bottom of the rail, top right on the phone) and its menu. Stanislaus 23.12.2026: one menu for the PC and
// the phone. On top the user bar: my picture and my name (a press opens my page) and the gear, which shows the account
// settings in the place of everything below (AccountView.tsx) – no pop-up. The line under the bar dips around a small
// plus (AddMenu.tsx). Then this user's companies and under them, as tiles, those that lie only on my other devices
// (CompanyTiles.tsx), then this PC's other users, each with their companies (user-groups.ts), and on the PC Settings (the phone has its plans and its gear in the top row, MobileShell.tsx).
// Stanislaus 30.12.2026: between the name and the gear stands My ID as a small QR code (without one the number, under the bar); a press shows it large
// in the place of the rows, as the account view does (my-id/menu.tsx). Today it is the open company's code for this person; once
// My ID is on (shared/model/my-id.ts), the one number of the person.
// Only where the companies come from differs. PC window: the ones on this PC (B-072; one picked opens its window beside this
// one – 07.12.2026: side by side – and every company's agents keep working); the plus offers a new company, a
// new user, the My ID of another device, another company's code, or an import (B-078). Inside the Android app or the native iPhone app (B-084, 02.12.2026): the ones
// this phone is paired with (their pictures, the current one ticked; a pick lets the app switch); the plus opens the app's
// scanner. A browser or a test profile has no list and no plus. The person's name stands once, over their
// companies (Stanislaus 28.12.2026); a company in which they carry another name says that one, on the PC with the @name in its title.
// 20.11.2026 (owner: "ein Drei-Punkte-Menü ... neben der Firma ... dass man da
// austreten kann ... wie Account-Einstellung"): each company row has its ⋯ (MenuItem.more, its slot always there); it
// opens that company's menu in the same place, like the "+": the open one's name and logo, Export… and (CEO 17.12.2026)
// one "Delete…" (settings/company-actions.ts). Stanislaus 21.12.2026: it asks one question – only this device
// (companies.remove: its folder here goes to the recycle bin once it has stopped, other devices keep it) or all my devices
// (companies.leave: every PC and phone of the person deletes it, one that is off when it next connects). The phone's list
// has the same ⋯ and question once the app can leave; the app does it ({t:'leave', id, all}). Export… writes it into a picked folder (companies.export:
// a backup with its secrets readable); "+" › Import a company (AddMenu.tsx) makes such a folder a new company here (companies.import).
// Stanislaus 26.12.2026: the phone's ⋯ of the open company offers what the PC's does – name and logo (the only place to
// change them) and Export…, which there goes into the PC's Downloads folder. The person's picture, name
// and "Join another profile…" are the account view's; their preferences are on Settings' page of the device in use.
// Owns: the bubble and menu. Never: saves a name or picture itself (settings/own-profile.tsx and CompanyFields.tsx do),
// opens or switches a company itself (main does, through companies.open; on the phone the app, pwa/phone-companies.ts).

import { AddMenu } from './AddMenu.tsx';
import { Badge, JoinProfileForm, otherProfiles, OwnFace, profileLine } from './LocalProfile.tsx';
import { AccountView, OwnName, OwnPicture } from './AccountView.tsx';
import type { RemoveHere } from './AccountView.tsx';
import { CompanyTiles } from './CompanyTiles.tsx';
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { CompanyEntry } from '../../shared/model/companies.ts';
import { companyDetail, companyMenuName } from '../../shared/model/companies.ts';
import { IconButton, Menu } from '../lib/ui.tsx';
import { deviceList } from '../lib/devices.ts';
import type { MenuItem, MenuSection } from '../lib/ui.tsx';
import { isMobile, settings } from '../lib/store.ts';
import { can, canEditOwnerSettings } from '../lib/session.ts';
import { go } from '../lib/router.ts';
import { shortcutHint } from '../lib/hotkeys.ts';
import { bridge, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { choose, confirm } from '../lib/dialog.tsx';
import { phonePcMayGo, phonePcOwns, usePhonePc } from '../lib/phone-pc.ts';
import { act } from '../settings/controls.tsx';
import { companyLine, companyMenu, deleteQuestion, phoneDeleteQuestion, plural, removeHereQuestion } from '../settings/company-actions.ts';
import { besideTiles, offerRows, offersHere, offerSteps, useOffers } from '../settings/company-offers.ts';
import { companyList, pcUsers } from '../settings/settings-lists.ts';
import type { CompanyAction, CompanyRow } from '../settings/company-actions.ts';
import { CompanyPanel, useCompanyEditor, type Editor } from '../settings/CompanyFields.tsx';
import { inNativeApp } from '../pwa/native.ts';
import { addCompany, phoneCompanies, switchCompany } from '../pwa/phone-companies.ts';
import type { PhoneCompany } from '../pwa/phone-companies.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';
import { friends, news } from './friends/state.ts';
import { newsLine, PEOPLE } from './friends/words.ts';
import { useMyIdMenu } from './my-id/menu.tsx';
import { openUser, userGroups, userName } from './user-groups.ts';

/** The PC's way into Settings, under the companies. The phone's is the gear in its top row, beside its plans (MobileShell.tsx). */
export const settingsSection = (): MenuSection => ({ items: [{ label: 'Settings', hint: shortcutHint('mod+,'), onSelect: () => go.settings() }] });

/** The companies on this PC (Settings' list too, settings-lists.ts), kept between openings: the menu opens at its full height. */
const companies = companyList.items;
const loadCompanies = companyList.reload;

export function openCompany(params: { id: string | null }): void {
  rpc.call('companies.open', params).catch((error: unknown) => toastError(error, 'Could not open the company'));
}

/** One user's companies (the current one ticked; each with its logo – two of the same name look apart), each with its ⋯. `user`:
 *  the name that stands over them. */
export function companyItems(list: CompanyEntry[], user?: string, more?: (company: CompanyEntry) => void): MenuItem[] {
  return list.map((company) => {
    const account = company.profile?.name && company.profile.name !== user ? company.profile : undefined;
    const line = account?.name || companyDetail(company);
    return {
      label: companyMenuName(company.label, company.folder),
      ...(line ? { description: line } : {}),
      ...(account ? { title: profileLine(account) } : {}),
      lead: <span class="profile-pair"><Badge name={company.label} photo={company.logo} square />{account && <Badge name={account.name} photo={account.photo} />}</span>,
      checked: company.current,
      onSelect: () => { if (!company.current) openCompany({ id: company.id }); },
      ...(more ? { more: { label: `More for ${companyMenuName(company.label, company.folder)}`, onSelect: () => more(company) } } : {}),
    };
  });
}

/** This PC's other users, each a section: picture and name, under them their companies. One without a company is a single row that
 *  opens their window. */
export function otherUsers(entries: CompanyEntry[], more?: (company: CompanyEntry) => void): MenuSection[] {
  return userGroups(entries, pcUsers.value).filter((user) => !user.current).map((user) => user.companies.length ? {
    above: <div class="menu-user"><Badge name={userName(user)} photo={user.photo} size={22} /><span>{userName(user)}</span></div>,
    items: companyItems(user.companies, user.name, more),
  } : { items: [{ label: userName(user), description: 'No company yet', lead: <span class="profile-pair"><Badge name={userName(user)} photo={user.photo} /></span>, onSelect: () => openUser({ profileId: user.id }) }] });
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

/** Export… on a phone: the PC it is paired with writes the open company into its Downloads folder (a phone cannot pick one there). */
async function exportFromPhone(name: string): Promise<void> {
  const sure = await confirm({ title: `Export ${name}?`, confirmLabel: 'Export', body: 'Your PC writes a copy into its Downloads folder, to open in Autark elsewhere. Its secrets.csv holds your secrets readable: keep that folder private.' });
  const done = sure && await act(() => rpc.call('companies.export', {}), 'Could not export the company');
  if (done) pushToast({ title: `${name} exported`, body: `On your PC: ${done.path} – secrets.csv holds ${plural(done.secrets, 'secret')} readable` }, 12_000);
}

const questionFor = (entry: CompanyEntry) => deleteQuestion(entry, companies.value.filter((other) => other.id !== entry.id));

/** The company goes off this device (companies.remove). */
async function removeFromHere(entry: CompanyEntry): Promise<void> {
  await rpc.call('companies.remove', { id: entry.id });
  pushToast({ title: `${entry.label} is being removed`, body: 'Its folder goes to the recycle bin once it has stopped.' });
  loadCompanies();
}

/** Delete…: one question (deleteQuestion) – from this device (companies.remove), or the person leaves it everywhere (companies.leave). */
async function deleteCompany(entry: CompanyEntry): Promise<void> {
  const where = await choose({ ...questionFor(entry), value: 'here', confirmLabel: 'Delete', danger: true });
  if (where === 'all') {
    if (!await act(() => rpc.call('companies.leave', { id: entry.id }), 'Could not delete the company')) return;
    pushToast({ title: `${entry.label} is being removed`, body: 'From your other devices too – one that is off now when it next connects.' });
    loadCompanies();
  } else if (where === 'here') await act(() => removeFromHere(entry), 'Could not remove the company');
}

const phoneQuestionFor = (company: PhoneCompany) => phoneDeleteQuestion(companyMenuName(company.name), company.person, { pc: phonePcMayGo(company.current), again: nativeCan('offers') });

/** The phone list's Delete…: the same question; the app does it – this phone's goodbye, or the leave, which it keeps until a PC of the company has it (phone.leave). */
async function deletePhoneCompany(company: PhoneCompany): Promise<void> {
  if (phonePcOwns(company.id)) { sendNative({ t: 'leave', id: company.id, all: false }); return; } // it lives on this phone: "your PCs keep it" would be wrong, the app asks
  const where = await choose({ ...phoneQuestionFor(company), value: 'here', confirmLabel: 'Delete', danger: true });
  if (where) sendNative({ t: 'leave', id: company.id, all: where === 'all' });
}

/** Remove on this very device in the account view: the open company goes off it, asked in the device's row. None where there is no list, or an app that cannot leave. */
function removeHere(phone: boolean): RemoveHere | undefined {
  const mine = phone && nativeCan('leave') ? phoneCompanies.value.find((company) => company.current) : undefined;
  if (mine) return (ask) => {
    const leave = () => { sendNative({ t: 'leave', id: mine.id, all: false }); };
    if (phonePcOwns(mine.id)) leave(); // it lives on this phone: the app asks
    else ask({ ...removeHereQuestion(companyMenuName(mine.name), phoneQuestionFor(mine)), run: async () => leave() });
  };
  const entry = platform === 'desktop' && can('companies.remove') ? companies.value.find((company) => company.current) : undefined;
  return entry && ((ask) => ask({ ...removeHereQuestion(entry.label, questionFor(entry)), run: () => removeFromHere(entry) }));
}

/** What a row of a company's ⋯ menu does: edit its name and logo, export it or delete it. */
function companyAction(action: CompanyAction, does: { edit: () => void; export: () => void; remove: () => void }): void {
  if (action === 'edit') does.edit();
  else if (action === 'export') does.export();
  else if (action === 'delete') does.remove();
}

/** The phone's ⋯ rows: for the open company what the PC offers (no Export… for one that lives on the phone itself: there is
 *  no PC folder to write to); another can only be deleted from here, once the app can leave (its 'status' says leave:true). */
function phoneRows(company: PhoneCompany, canEdit: boolean): CompanyRow[] {
  const own = company.current && canEditOwnerSettings();
  return companyMenu({ current: company.current }, {
    canEdit: own && canEdit, canExport: own && can('companies.export') && !phonePcOwns(company.id), canDelete: nativeCan('leave'),
  });
}

/** The companies of this phone's user (the app sends no other's), each with its ⋯ where it has a row to offer. */
function phoneItems(list: PhoneCompany[], user: string, more: (company: PhoneCompany) => void, canEdit: boolean): MenuItem[] {
  return list.map((company) => {
    const label = companyMenuName(company.name);
    const person = company.person !== user ? company.person : undefined;
    return {
      label,
      description: person || undefined,
      lead: <span class="profile-pair"><Badge name={label} photo={company.logo} square />{person && <Badge name={person} photo={company.avatar} />}</span>,
      checked: company.current,
      onSelect: () => { if (!company.current) switchCompany(company.id); },
      ...(phoneRows(company, canEdit).length ? { more: { label: `More for ${label}`, onSelect: () => more(company) } } : {}),
    };
  });
}

/** The line under the user bar. With `onAdd` it dips in a soft curve around a small plus and runs out to the side
 *  (Stanislaus's drawing, 23.12.2026); the first row below ends before it. One stroke, so the curve has no seam. */
export function BarLine(props: { onAdd?: (event: MouseEvent) => void }) {
  return (
    <div class={`profile-line${props.onAdd ? ' dips' : ''}`}>
      <svg width="64" height="50" aria-hidden="true"><path d={props.onAdd ? 'M-2000 .5H0a12 12 0 0 1 12 12v19a18 18 0 0 0 18 18H64' : 'M-2000 .5H64'} /></svg>
      {props.onAdd && <IconButton icon="plus" label={inNativeApp() ? 'Add a company' : 'Add'} size="small" iconSize={14} onClick={props.onAdd} />}
    </div>
  );
}

/** The user bar, the same on the PC and the phone and in every view: picture, name (`line`: what stands under it), My ID's small code, gear. In the
 *  account view the picture and the name are there to change; `title` takes the place of all but the picture. */
export function UserBar(props: { face: ComponentChildren; name: string; account: boolean; gear: RefObject<HTMLSpanElement>; onProfile: () => void; onGear: () => void; title?: string; line?: ComponentChildren; code?: ComponentChildren }) {
  if (props.title) return <div class="profile-head-row"><div class="profile-own">{props.face}<span class="profile-own-text"><span class="profile-name my-id-title" role="heading" aria-level={2}>{props.title}</span></span></div></div>;
  return (
    <div class="profile-head-row">
      {props.account
        ? <div class="profile-own"><OwnPicture face={props.face} /><span class="profile-own-text"><OwnName name={props.name} line={props.line} /></span></div>
        : <button type="button" class="profile-own" onClick={props.onProfile}>{props.face}<span class="profile-own-text"><span class="profile-name">{props.name}</span>{props.line}</span></button>}
      {props.code}
      <span ref={props.gear} class="profile-gear"><IconButton icon="gear-six" label="Your account" pressed={props.account} onClick={props.onGear} /></span>
    </div>
  );
}

export function ProfileButton(props: { size?: number; placement?: 'right-end' | 'bottom-end' }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const gear = useRef<HTMLSpanElement>(null);
  const [acting, setActing] = useState<CompanyEntry | null>(null); // the company whose ⋯ menu is open
  const [phoneActing, setPhoneActing] = useState<PhoneCompany | null>(null); // on the phone
  const [editing, setEditing] = useState<Editor | null>(null); // the open company's name and logo
  const [joining, setJoining] = useState(false); // this company goes to another profile of the person
  const profile = settings.value?.profile;
  const name = profile?.name || 'Profile';
  const phone = inNativeApp(); // the page is the app's own (owner 27.11.2026; Android or the native iPhone app): it always has the companies
  const current = phoneCompanies.value.find((company) => company.current);
  const entry = platform === 'desktop' ? companies.value.find((company) => company.current) : undefined;
  const my = useMyIdMenu({ // the account view and My ID's, in the place of the companies
    open, gear, show: () => { loadCompanies(); setOpen(true); }, close: () => close(), settings: () => go.settings(), devices: () => go.settings('devices'), openCompany: (id) => openCompany({ id }),
    company: phone ? current && companyMenuName(current.name) : entry && companyMenuName(entry.label, entry.folder),
    nameOf: (id) => { const company = companies.value.find((entry) => entry.id === id); return company && companyMenuName(company.label, company.folder); },
  });
  const account = my.top === 'account';
  if (phoneActing || account) usePhonePc(); // the app answers before Delete… or Remove asks
  // Stanislaus 21.12.2026: in the app the picture the phone keeps of this company's person is there at once, also right
  // after a switch – no stand-in while this page loads the picture itself.
  const face = (size: number) => phone && current?.avatar ? <Badge name={current.person || name} photo={current.avatar} size={size} /> : <OwnFace size={size} />;
  companyList.use(platform === 'desktop'); // a phone or browser belongs to the company it is paired with
  deviceList.use(open && can('devices.list')); // with the menu, so the account view has its rows as it opens
  const offered = open && offersHere();
  useOffers(offered);
  const added = [...offerSteps.value.values()].filter(({ at }) => at === 'in').length;
  useEffect(() => { if (open && added && platform === 'desktop') loadCompanies(); }, [added]); // it stands in the list above then; the phone app sends its list itself
  const close = () => { my.end(); setOpen(false); };
  const onJoin = platform === 'desktop' && canEditOwnerSettings() && otherProfiles(companies.value).length > 0 ? () => { close(); setJoining(true); } : undefined;
  // The PC's plus is missing only where the runtime says there is no list (a test profile), not while it is read or a read failed.
  const listed = platform === 'desktop' && (companies.value.length > 0 || !companyList.loaded.value);
  const editor = useCompanyEditor(open || !!acting || !!phoneActing || !!editing);
  const mine = userGroups(companies.value, pcUsers.value).find((user) => user.current);
  const once = <T extends { id: string | null; current: boolean }>(list: T[]) => offered ? besideTiles(list) : list;
  const here = phone ? phoneItems(once(phoneCompanies.value), current?.person || name, setPhoneActing, !!editor) : companyItems(once(mine?.companies ?? []), name, setActing);
  const elsewhere = offered ? <CompanyTiles rows={offerRows.value} close={close} /> : undefined;
  const add = phone ? () => { close(); addCompany(); } : listed ? () => { close(); setAdding(true); } : undefined;
  return (
    <>
      <button ref={ref} type="button" class="profile-button" aria-label={`Profile menu${news.value ? `, ${PEOPLE}: ${newsLine(friends.value)}` : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => { if (open) { close(); return; } loadCompanies(); my.begin(); setOpen(true); }}>
        {face(props.size ?? 36)}
        {news.value && <span class="profile-news" />}
      </button>
      <Menu
        anchor={ref.current}
        open={open}
        onClose={close}
        onBack={my.top ? my.back : undefined}
        placement={props.placement ?? 'right-end'}
        width={320}
        class="profile-menu"
        label={my.label ?? 'Profile'}
        header={<>
          <UserBar face={face(40)} name={name} account={account} gear={gear} onProfile={() => { close(); go.person(HUMAN_ID); }} onGear={my.toggle} title={my.title} line={my.line} code={my.code} />
          {my.small}
          {my.notice}
          <BarLine onAdd={my.top ? undefined : add} />
        </>}
        view={account ? <AccountView onBack={my.back} onJoin={onJoin} removeHere={removeHere(phone)} request={my.request} devices={my.devices} /> : my.body}
        sections={[...(my.request ? [{ above: my.request, items: [] }] : []), ...(here.length || elsewhere ? [{ items: here, below: elsewhere }] : []), ...(phone ? [] : otherUsers(companies.value, setActing)), ...my.sections, ...(isMobile.value && platform !== 'desktop' ? [] : [settingsSection()])]}
      />
      <Menu anchor={ref.current} open={!!phoneActing} onClose={() => setPhoneActing(null)} placement={props.placement ?? 'right-end'} width={256} class="profile-menu" label={phoneActing ? companyMenuName(phoneActing.name) : undefined}
        header={phoneActing && <div class="company-head"><span class="profile-name">{companyMenuName(phoneActing.name)}</span>{phoneActing.person && <span class="profile-company">{phoneActing.person}</span>}</div>}
        sections={phoneActing ? [{ items: phoneRows(phoneActing, !!editor).map((row) => ({ ...row, onSelect: () => companyAction(row.action, {
          edit: () => setEditing(editor), export: () => void exportFromPhone(companyMenuName(phoneActing.name)), remove: () => void deletePhoneCompany(phoneActing),
        }) })) }] : []} />
      <Menu anchor={ref.current} open={!!acting} onClose={() => setActing(null)} placement={props.placement ?? 'right-end'} width={256} class="profile-menu" label={acting ? companyMenuName(acting.label, acting.folder) : undefined}
        header={acting && <div class="company-head"><span class="profile-name">{companyMenuName(acting.label, acting.folder)}</span><span class="profile-company">{companyLine(acting)}</span></div>}
        sections={acting ? [{ items: companyMenu(acting, { canExport: !!bridge?.files.pickFolder, canEdit: !!editor }).map((row) => ({ ...row, onSelect: () => companyAction(row.action, {
          edit: () => setEditing(editor), export: () => void exportCompany(acting), remove: () => void deleteCompany(acting),
        }) })) }] : []} />
      {editor && <CompanyPanel editor={editor} open={editing === editor} onClose={() => setEditing(null)} />}
      {joining && <JoinProfileForm entries={companies.value} close={() => setJoining(false)} />}
      <AddMenu anchor={ref.current} open={adding} onClose={() => setAdding(false)} placement={props.placement} />
    </>
  );
}
