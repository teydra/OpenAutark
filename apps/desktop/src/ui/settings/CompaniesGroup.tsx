// Settings › General › Companies (owner 16.11.2026: "die Firmen nur wie Konten ... in den Einstellungen ... austreten ...
// einfach löschen, mit dann noch mehrmals Abfrage und vielleicht auch früher exportieren, kann man sie einfach irgendwo
// importieren wieder"): one fixed row per company on this PC – its name, under it its folder ("first", "company-2": two
// of the same name stay apart), "this one" or whether it runs, the role and the linked PCs – with Export… and Leave or
// Delete. Export… writes it into a chosen folder (companies.export: a backup plus its secrets readable, which
// companies.import opens elsewhere); Import… in the head makes such a folder a new company here (also the profile
// menu's "+"). Leave – a company shared with linked PCs or joined as an employee: this PC leaves it (its linked PCs drop
// this one), the others keep it – asks once. Delete asks twice: what goes, with "Export first…", then the company's name typed. Both are
// companies.remove: its folder goes to the recycle bin once it has stopped, and the one open here hands over to the next.
// The only company on this PC has neither. Desktop window only; the group sits last, so nothing below it moves when it
// arrives.
// 20.11.2026: Leave, Delete and Export… are the profile menu's ⋯ too (shell/ProfileMenu.tsx); the rules sit in company-actions.ts.
// Owns: these rows, the import pick and the two confirmations. Never: removes, exports or imports anything itself (the
// runtime and main do).

import { t } from '../lib/i18n.ts';
import { useEffect, useState } from 'preact/hooks';
import type { CompanyEntry } from '../../shared/model/companies.ts';
import { confirm, Dialog, DialogActions } from '../lib/dialog.tsx';
import { bridge, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { act, Group, Row } from './controls.tsx';
import { companyLine, leaves, plural } from './company-actions.ts';
import { companyList } from './settings-lists.ts';


/** "+" › Import a company and the group's Import…: a picked export (or backup folder) becomes a new company here; its window opens. */
export async function importCompany(): Promise<void> {
  const pick = bridge?.files.pickFolder;
  const path = pick && await act(() => pick('restore'), t('general.chooseFolderError'));
  if (path) await act(() => rpc.call('companies.import', { path }), t('general.importError'));
}

/** Export… : the company into a new folder inside a picked one (also the profile menu's ⋯). */
export async function exportCompany(entry: CompanyEntry): Promise<void> {
  const pick = bridge?.files.pickFolder;
  const dir = pick && await act(() => pick('backup'), t('general.chooseFolderError'));
  if (!dir) return;
  const done = await act(() => rpc.call('companies.export', { id: entry.id, dir }), t('general.exportError'));
  if (done) {
    pushToast({
      title: `${entry.label} exported`, body: `${done.path} – secrets.csv holds ${plural(done.secrets, 'secret')} readable: keep the folder private`,
      action: { label: t('general.show'), run: () => void act(() => rpc.call('files.openPath', { path: done.path }), t('general.openError')) },
    }, 12_000);
  }
}

async function removeCompany(entry: CompanyEntry): Promise<boolean> {
  const done = await act(() => rpc.call('companies.remove', { id: entry.id }), t('general.removeError'));
  if (done) pushToast({ title: `${entry.label} is being removed`, body: t('general.deleteHint') });
  return !!done;
}

const handOver = (entry: CompanyEntry) => (entry.current ? ' This window closes and another company opens.' : '');
/** A company that does not run is removed without starting it: PCs it may be linked with hear no goodbye (runtime companies.remove). */
const untold = (entry: CompanyEntry) => (entry.running === false ? ' It does not run, so PCs it may be linked with are not told – open it first to leave them cleanly.' : '');

/** Leave (also the profile menu's ⋯): one question naming what happens, then companies.remove; true when it goes. */
export async function leaveCompany(entry: CompanyEntry): Promise<boolean> {
  const others = entry.role === 'employee' ? t('general.companyStays') : t('general.otherPcsKeep');
  const body = entry.running === false
    ? `Its folder on this PC goes to the recycle bin. ${others}.${untold(entry)}`
    : `Its folder on this PC goes to the recycle bin, and the PCs it is linked with drop this one. ${others}.${handOver(entry)}`;
  return await confirm({ title: `Leave ${entry.label}?`, body, confirmLabel: t('general.leave'), danger: true }) && removeCompany(entry);
}

/** Delete's two questions (also from the profile menu's ⋯): what goes (with Export first…), then the name typed. */
export function DeleteDialog(props: { entry: CompanyEntry | null; onClose: () => void; onDone: () => void }) {
  const { entry } = props;
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setStep(1); setTyped(''); setBusy(false); }, [entry]);
  const named = !!entry && typed.trim().toLowerCase() === entry.label.trim().toLowerCase();
  const run = async (work: () => Promise<unknown>) => { setBusy(true); try { await work(); } finally { setBusy(false); } };
  const remove = () => run(async () => { if (entry && named && await removeCompany(entry)) props.onDone(); });
  return (
    <Dialog open={!!entry} onClose={props.onClose} title={entry ? `Delete ${entry.label}?` : undefined} width={440}>
      {entry && step === 1 && (
        <>
          <p class="dialog-text">
            {`Its agents, chats, tasks, files and settings on this PC go to the recycle bin${entry.id === null ? '; its workspace folder in your user folder stays' : ''}. `}
            {`Export it first to open it again in Autark elsewhere.${handOver(entry)}${untold(entry)}`}
          </p>
          <DialogActions>
            <button type="button" class="button secondary" onClick={props.onClose}>{t('general.cancel')}</button>
            <Button variant="secondary" busy={busy} onClick={() => void run(() => exportCompany(entry))}>{t('general.exportFirst')}</Button>
            <button type="button" class="button danger-fill" disabled={busy} onClick={() => setStep(2)}>{t('general.continue')}</button>
          </DialogActions>
        </>
      )}
      {entry && step === 2 && (
        <form onSubmit={(event) => { event.preventDefault(); void remove(); }}>
          <p class="dialog-text">{`Second question: type the company's name. Only the recycle bin brings ${entry.label} back.`}</p>
          <input class="input dialog-field" value={typed} aria-label={t('general.companyName')} placeholder={entry.label} maxLength={120} autoFocus
            onInput={(event) => setTyped((event.currentTarget as HTMLInputElement).value)} />
          <DialogActions>
            <button type="button" class="button secondary" onClick={props.onClose}>{t('general.cancel')}</button>
            <Button variant="danger" class="danger-fill" busy={busy} disabled={!named} onClick={() => void remove()}>{t('general.delete')}</Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}

export function CompaniesGroup() {
  const [deleting, setDeleting] = useState<CompanyEntry | null>(null);
  const shown = platform === 'desktop' && can('companies.list');
  const list = companyList.use(shown); // the profile menu's list too (settings-lists.ts): again after every reconnect
  const load = companyList.reload;
  if (!shown || !list.length) return null;
  const only = list.length === 1;
  const remove = async (entry: CompanyEntry) => {
    if (!leaves(entry)) { setDeleting(entry); return; }
    if (await leaveCompany(entry)) void load();
  };
  return (
    <Group title={t('general.companies')} id="settings-companies" actions={bridge?.files.pickFolder && <Button variant="ghost" class="small" onClick={() => void importCompany()}>{t('general.import')}</Button>}>
      {list.map((entry) => (
        <Row key={entry.folder} label={entry.label} hint={only ? `${companyLine(entry)} · the only company on this PC` : companyLine(entry)} reserve>
          {bridge?.files.pickFolder && <Button variant="ghost" class="small" onClick={() => void exportCompany(entry)} disabled={!entry.current && entry.running === false}>{t('general.exportCompany')}</Button>}
          <Button variant="ghost" class="small" disabled={only} onClick={() => void remove(entry)}>{leaves(entry) ? t('general.leave') : t('general.delete')}</Button>
        </Row>
      ))}
      <DeleteDialog entry={deleting} onClose={() => setDeleting(null)} onDone={() => { setDeleting(null); void load(); }} />
    </Group>
  );
}
