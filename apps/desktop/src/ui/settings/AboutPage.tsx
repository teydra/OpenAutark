// Settings › About: the version with the real update state and its one action (shell/update-control.ts) – updates download
// by themselves –, the data folder and settings.json (Open: the pane's file tab, a right click the system's own app –
// most things are set there, best by asking the AI), Back up and Restore (a backup folder → the row asks → system.restore
// opens it as a new company; in that company the hint says which backup it came from), the chat export, and how long the
// steps of finished runs are kept (settings lifecycle.retention.traceDays; fewer days ask before they take effect). The owner's phone has the
// same rows (an employee's PC without the steps row); it has no updater of its own, so a waiting update's line says what the PC does with it. When this start's
// install did not land, that line is the hint beside the button. Below it "Beta versions" (lib/beta.ts), the person's one
// switch for all their companies and devices, where this device takes betas.
// Owns: these rows. Never: replaces this company's data.

import { useEffect, useState } from 'preact/hooks';
import type { RestoreStatus } from '../../shared/model/restore.ts';
import type { UpdateState } from '../../shared/model/system.ts';
import { isBeta } from '../../shared/model/autark-releases.ts';
import { retentionOf } from '../../shared/model/lifecycle.ts';
import { showsBetaSwitch } from '../lib/beta.ts';
import { useMemberPc } from '../lib/devices.ts';
import { fileSize, time } from '../lib/format.ts';
import { bridge } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can, canEditOwnerSettings } from '../lib/session.ts';
import { conversations, settings, systemInfo, updateSettings, updateState } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { aboutUpdateAction, autoDownloadApplies, installingText } from '../shell/update-control.ts';
import { act, Group, Row, Select, Toggle, useAsync, useBusy, useInline } from './controls.tsx';
import { plural } from './company-actions.ts';
import { lastRestoreText } from './feedback-text.ts';
import { openInData, openInTab, openPathHere } from './open-file.ts';

function updateText(state: UpdateState | null): string {
  if (!state) return 'Unavailable';
  switch (state.status) {
    case 'development': return 'Development build, no updates';
    case 'checking': return 'Checking for updates…';
    case 'available': return `Version ${state.availableVersion ?? ''} available`;
    case 'downloading': return `Downloading ${Math.round(state.percent)}%`;
    case 'downloaded': return `Version ${state.availableVersion ?? ''} ready`;
    case 'installing': return installingText(state, systemInfo.value?.platform);
    case 'error': return state.message ?? 'Update failed';
    default: return 'Up to date';
  }
}

const open = (path: string) => void openPathHere(path);

/** On the phone (no updater here): what the PC does with a waiting update. */
function pcUpdateLine(state: UpdateState | null): string | undefined {
  if (!state || !['available', 'downloading', 'downloaded', 'error'].includes(state.status) || !autoDownloadApplies(state)) return undefined;
  if (state.needsPassword) return 'Needs the password on your PC';
  return 'Your PC installs it when idle';
}

function FolderRows() {
  const root = useAsync(() => rpc.call('system.root'), []);
  const path = root.data?.path;
  return (
    <>
      <Row label="Data folder" hint={path ?? '–'} reserve>
        <button type="button" class="button ghost small" disabled={!path} onClick={() => path && open(path)}>Open</button>
      </Row>
      <Row label="settings.json" hint="Or ask your AI to change it" reserve menu={() => [{ items: [{ label: 'Open with system', onSelect: () => void openInData('settings.json') }] }]}>
        <button type="button" class="button ghost small" disabled={!path} onClick={() => void openInTab('settings.json')}>Open</button>
      </Row>
    </>
  );
}

function BackupRows() {
  const [saved, setSaved] = useState<{ path: string; bytes: number; at: number } | null>(null);
  const [folder, setFolder] = useState('');
  const [status, setStatus] = useState<RestoreStatus | null>(null);
  const [backingUp, runBackup] = useBusy();
  const restoring = useInline(); // the Restore row: its question, what came of it and an error in the row
  const pickFolder = bridge?.files.pickFolder;
  const loadStatus = () => rpc.call('system.restoreStatus').then(setStatus, () => undefined);
  useEffect(() => { void loadStatus(); return rpc.onOpen(() => { void loadStatus(); }); }, []);
  const backUp = async (dir?: string) => {
    const result = await runBackup(() => rpc.call('system.backup', dir ? { dir } : undefined));
    if (result) setSaved({ ...result, at: Date.now() });
  };
  const backUpTo = async () => {
    const dir = pickFolder && await act(() => pickFolder('backup'), 'Could not choose a folder');
    if (dir) await backUp(dir);
  };
  const choose = async () => {
    const dir = pickFolder && await act(() => pickFolder('restore'), 'Could not choose a folder');
    if (dir) setFolder(dir);
  };
  const restore = () => {
    const target = folder.trim();
    if (target) restoring.ask({ title: 'Open this backup?', body: 'The backup opens as a new company. This company stays as it is. In the new one, agents wait until you press Start, and secrets have to be entered again.', yes: 'Open', calm: true, run: async () => {
      await rpc.call('system.restore', { path: target });
      setFolder('');
      restoring.say('The backup opens as a new company. This one stays as it is.');
    } });
  };
  return (
    <>
      <Row label="Back up" reserve hint={saved ? `Saved ${time(saved.at)} · ${fileSize(saved.bytes)}` : 'Has secrets and website logins, not AI sign-ins; keep it private'}>
        <Button variant="ghost" class="small" disabled={!saved} onClick={() => saved && open(saved.path)}>Show in folder</Button>
        {pickFolder && <Button variant="ghost" class="small" disabled={backingUp} onClick={() => void backUpTo()}>Back up to…</Button>}
        <Button variant="ghost" class="small" busy={backingUp} onClick={() => void backUp()}>Back up</Button>
      </Row>
      <Row label="Restore" reserve inline={restoring} hint={status?.last ? lastRestoreText(status.last) : 'Opens a backup as a new company; this one stays'}>
        <input class="set-input" type="text" aria-label="Backup folder" placeholder={pickFolder ? 'Backup folder' : 'Backup folder on your PC'} value={folder} spellcheck={false}
          onInput={(event) => setFolder((event.currentTarget as HTMLInputElement).value)}
          onKeyDown={(event) => { if (event.key === 'Enter') restore(); }} />
        {pickFolder && <Button variant="ghost" class="small" onClick={() => void choose()}>Choose…</Button>}
        <Button variant="ghost" class="small" busy={restoring.busy} disabled={!folder.trim()} onClick={restore}>Restore</Button>
      </Row>
    </>
  );
}

const MAX_EXPORT = 500; // chats.export takes at most 500 chats a call
type Exported = { dir: string; chats: number; messages: number; files: number };

/** Every chat of the list as a folder with its messages and files (<data>/exports/chats-<time>); more than MAX_EXPORT go call by call into the one folder. */
function ChatExportRow() {
  const [done, setDone] = useState<Exported | null>(null);
  const [busy, run] = useBusy();
  const chats = conversations.value.filter((chat) => !chat.settings.system).map((chat) => chat.id);
  const pickFolder = bridge?.files.pickFolder;
  const start = async (dir?: string) => {
    const result = await run(async () => {
      let all: Exported | null = null;
      for (let from = 0; from < chats.length; from += MAX_EXPORT) {
        const to: string | undefined = all?.dir ?? dir;
        const part: Exported = await rpc.call('chats.export', { conversationIds: chats.slice(from, from + MAX_EXPORT), ...(to ? { dir: to } : {}) });
        all = all ? { dir: all.dir, chats: all.chats + part.chats, messages: all.messages + part.messages, files: all.files + part.files } : part;
      }
      return all;
    });
    if (result) setDone(result);
  };
  const startTo = async () => {
    const dir = pickFolder && await act(() => pickFolder('chats'), 'Could not choose a folder');
    if (dir) await start(dir);
  };
  return (
    <Row label="Export chats" reserve hint={done ? `Exported ${plural(done.chats, 'chat')} · ${plural(done.messages, 'message')} · ${plural(done.files, 'file')}` : 'A readable copy, not a backup'}>
      <Button variant="ghost" class="small" disabled={!done} onClick={() => done && open(done.dir)}>Show in folder</Button>
      {pickFolder && <Button variant="ghost" class="small" disabled={busy || !chats.length} onClick={() => void startTo()}>Export to…</Button>}
      <Button variant="ghost" class="small" busy={busy} disabled={!chats.length} onClick={() => void start()}>Export</Button>
    </Row>
  );
}

/** Off with a beta installed: it stays until a newer official version is out (no downgrade). */
function BetaRow() {
  const on = settings.value?.preferences.betaVersions === true;
  const keeps = !on && isBeta(systemInfo.value?.version ?? '');
  return (
    <Row label="Beta versions" hint={keeps ? 'You keep this beta until the next official version is out.' : 'New versions first, in every company and on every device.'} reserve={bridge ? true : 2}>
      <Toggle label="Beta versions" checked={on} onChange={(betaVersions) => void act(() => updateSettings({ preferences: { betaVersions } }), 'Could not save')} />
    </Row>
  );
}

const KEPT = [7, 30, 90, 365, 0];
const span = (days: number) => (days === 0 ? 'Keep all' : days === 365 ? '1 year' : plural(days, 'day'));

/** How long the steps of finished runs stay (0: all of them). Fewer days delete for good, so the row asks first. */
function HistoryRow() {
  const inline = useInline();
  const days = retentionOf(settings.value ?? undefined).traceDays;
  const choices = KEPT.includes(days) ? KEPT : [days, ...KEPT];
  const keep = (next: number) => updateSettings({ lifecycle: { retention: { traceDays: next } } });
  const choose = (next: number) => {
    if (next === days) return;
    if (next === 0 || (days !== 0 && next > days)) { void inline.run(() => keep(next)); return; }
    const title = next === 365 ? 'Delete steps older than 1 year?' : `Delete steps older than ${span(next)}?`;
    inline.ask({ title, body: 'From now on they are deleted for good. When Autark’s data grows large, newer steps may go too. Answers, results and costs stay.', yes: 'Delete them', run: () => keep(next) });
  };
  return (
    <Row label="Agents' steps" inline={inline} hint={days === 0 ? 'What finished work did, step by step. All of it is kept.'
      : 'What finished work did. Older steps are deleted, newer ones too when Autark’s data grows large.'}>
      <Select label="Keep agents' steps" value={String(days)} disabled={!canEditOwnerSettings() || inline.busy}
        options={choices.map((value) => ({ value: String(value), label: span(value) }))} onChange={(value) => choose(Number(value))} />
    </Row>
  );
}

export function AboutPage() {
  const member = useMemberPc();
  const update = updateState.value;
  const updates = bridge?.updates;
  const action = updates ? aboutUpdateAction(update, systemInfo.value?.notice) : null; // F25: every company updates itself; a not-landed install says why
  const hint = [updateText(update), action?.hint, !updates && pcUpdateLine(update)].filter(Boolean).join(' · ');
  return (
    <Group title="About" id="settings-about">
      <Row label={`Version ${systemInfo.value?.version ?? update?.version ?? '–'}`} hint={hint} reserve={updates ? true : 2}>{/* the phone: two lines, the PC's update line fits */}
        {updates && action && (
          <Button variant={action.primary ? 'primary' : 'secondary'} class="small" busy={update?.status === 'checking'} onClick={() => void act(async () => (action.check ? updates.check() : updates.apply()), 'Update failed')}>{action.label}</Button>
        )}
      </Row>
      {showsBetaSwitch() && settings.value && <BetaRow />}
      {can('system.root') && <FolderRows />}
      {can('settings.update') && settings.value && !member && <HistoryRow />}
      {can('system.backup') && <BackupRows />}
      {can('chats.export') && <ChatExportRow />}
    </Group>
  );
}
