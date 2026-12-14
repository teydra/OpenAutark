// Settings › Calendar › Calendars: every connected calendar with what it is, its sync state (syncing, last sync, the
// runtime's error sentence, an expired Google or Microsoft sign-in with "Connect again"), Show on the Tasks page and Remove;
// Sync now; "Add calendar by link (ICS)"; "Add CalDAV account" (address, app password, optional server); "Connect Google
// Calendar" and "Connect Outlook / Microsoft 365 (Teams)" – one click with Autark's built-in apps (disabled with one honest line only in a build without them) – and, behind a collapsed "Advanced", "Use
// your own Google app" (a row whose Set up opens a dialog: the client ID into settings.calendar, the client secret into the
// vault; settings keep its id only) and "Use your own Microsoft app" (the client ID alone: a public client). Reloaded by 'calendar.sources' and settings events and on reconnect (no polling).
// The owner's secure phone can configure the calendar apps. Only the desktop owner can change range sync on this PC.
// Google's consent returns to the PC's own address, so from the phone it opens in the PC's pane, which the phone's
// sheet shows (side.open, workspace/phone-tabs.ts).
// Owns: these rows and the two app dialogs. Never: keeps a calendar link, a password or a secret beyond the field (or the open
// dialog) it is typed into, or words statuses itself (calendar-model.ts).

import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { CalendarSource } from '../../shared/model/calendar.ts';
import { confirm, Dialog, DialogActions } from '../lib/dialog.tsx';
import { openExternal, platform } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, canEditOwnerSettings, isOwner } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { openInPcPane, opensInPcPane } from '../workspace/phone-tabs.ts';
import { caldavValid, clientIdValid, GOOGLE_CLIENT_SUFFIX, googleHint, googleView, linkValid, microsoftHint, microsoftIdValid, READ_ONLY_HINT, removeNote, showReadOnlyTag, sourceKind, syncLine, type GoogleView } from './calendar-model.ts';
import { act, CLEAR, Group, Note, Row, Toggle, useAsync, useBusy, useLive } from './controls.tsx';
import { calendarSourceList } from '../tasks/calendar-sources.ts';
import { settingsSearch } from './SettingsNav.tsx';

const GOOGLE_TOKEN_HOST = 'oauth2.googleapis.com';

/** "Advanced" (the person's own Google / Microsoft app) opened by hand this session – outside the component, like Settings › Models. */
const advancedOpen = signal(false);

/** The consent page where the person sees it: the PC's pane from the phone, else the system browser. */
const showConsent = (url: string): void => { if (opensInPcPane()) void openInPcPane(url); else openExternal(url); };

type Account = 'google' | 'microsoft';
const ACCOUNTS = {
  google: { connect: 'calendar.connectGoogle', failed: 'Could not connect Google Calendar' },
  microsoft: { connect: 'calendar.connectMicrosoft', failed: 'Could not connect Outlook / Microsoft 365' },
} as const;

/** Starts the Google or Microsoft consent; the browser opens on the PC (the link is kept in case it did not) – from the phone in the PC's pane. */
async function startConnect(kind: Account, setLink: (url: string) => void): Promise<void> {
  const result = await act(() => rpc.call(ACCOUNTS[kind].connect, {}), ACCOUNTS[kind].failed);
  if (!result?.authUrl) return;
  setLink(result.authUrl);
  if (opensInPcPane()) void openInPcPane(result.authUrl);
}

function SourceRow(props: { source: CalendarSource; onChanged: () => void; onConnect: (kind: Account) => void }) {
  const { source } = props;
  const [busy, run] = useBusy();
  const line = syncLine(source);
  const room = source.ownerId.startsWith('room:'); // B-078: a room's calendar – booked by the head of staff, never on the Tasks page
  const account = source.kind === 'google' || source.kind === 'microsoft' ? source.kind : undefined; // CalDAV has no sign-in to renew: remove it and add it again
  const remove = async () => {
    const body = removeNote(source.kind);
    if (!(await confirm({ title: `Remove ${source.label}?`, body, confirmLabel: 'Remove', danger: true }))) return;
    await act(async () => { await rpc.call('calendar.removeSource', { id: source.id }); props.onChanged(); }, 'Could not remove');
  };
  return (
    <Row label={showReadOnlyTag(source) ? <><span>{source.label}</span> <span class="state-chip unknown">Read only</span></> : source.label}
      hint={<>{room ? 'Room calendar' : sourceKind(source)} · <span class={line.problem ? 'calendar-settings-problem' : undefined}>{line.text}</span>{showReadOnlyTag(source) && <><br />{READ_ONLY_HINT}</>}</>} reserve>
      <div class="set-inline">
        {source.status === 'reconnect' && account && can(ACCOUNTS[account].connect) && <button type="button" class="button small" onClick={() => props.onConnect(account)}>Connect again</button>}
        {can('calendar.updateSource') && !room && (
          <Toggle label={`Show ${source.label} on the Tasks page`} checked={source.visible} disabled={busy}
            onChange={(visible) => void run(async () => { await rpc.call('calendar.updateSource', { id: source.id, visible }); props.onChanged(); })} />
        )}
        {can('calendar.removeSource') && <button type="button" class="button ghost small danger" disabled={busy} onClick={() => void remove()}>Remove</button>}
      </div>
    </Row>
  );
}

function AddLink(props: { onAdded: () => void }) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = linkValid(url) && !busy;
  const add = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await rpc.call('calendar.addIcs', { url: url.trim(), ...(label.trim() ? { label: label.trim() } : {}) });
      setUrl('');
      setLabel('');
      props.onAdded();
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  };
  const enter = (event: KeyboardEvent) => { if (event.key === 'Enter') void add(); };
  return (
    <Row label="Add calendar by link (ICS)" stack
      hint={error ? <span class="calendar-settings-problem">{error}</span> : 'Read only. In Google Calendar: Settings › your calendar › Secret address in iCal format.'}>
      <div class="set-inline wrap calendar-settings-form">
        <input class="set-input wide" type="url" inputMode="url" aria-label="Calendar link" placeholder="https://… or webcal://…" autoComplete="off" spellcheck={false}
          value={url} disabled={busy} onInput={(event) => setUrl((event.currentTarget as HTMLInputElement).value)} onKeyDown={enter} />
        <input class="set-input" type="text" aria-label="Calendar name" placeholder="Name (optional)" maxLength={80}
          value={label} disabled={busy} onInput={(event) => setLabel((event.currentTarget as HTMLInputElement).value)} onKeyDown={enter} />
        <button type="button" class="button small" disabled={!ready} onClick={() => void add()}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </Row>
  );
}

/** "Use your own Google app": the group's last row opens a dialog with the client ID (settings) and its secret (vault). */
function OwnGoogleApp() {
  const calendar = settings.value?.calendar ?? {};
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState(calendar.googleClientId ?? '');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const id = clientId.trim();
  const invalid = id !== '' && !clientIdValid(id);
  const changed = id !== (calendar.googleClientId ?? '') || secret.length > 0;
  // a client ID needs its secret: typed now or saved before (clearing the ID needs none)
  const needsSecret = id !== '' && !secret && !calendar.googleSecretId;
  const start = () => { setClientId(calendar.googleClientId ?? ''); setSecret(''); setError(undefined); setOpen(true); };
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      let secretId = calendar.googleSecretId;
      if (secret) secretId = (await rpc.call('secrets.save', { ...(secretId ? { id: secretId } : {}), label: 'Google Calendar client secret', kind: 'api_key', value: secret, tags: [`used with ${GOOGLE_TOKEN_HOST}`] })).id;
      await updateSettings({ calendar: { googleClientId: id || CLEAR, ...(secretId ? { googleSecretId: secretId } : {}) } });
      setOpen(false);
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  };
  return (
    <>
      <Row label="Use your own Google app" hint={calendar.googleClientId ? "In use for new connections" : 'Client ID and secret of a Google Cloud desktop app'}>
        <button type="button" class="button secondary small" aria-haspopup="dialog" onClick={start}>Set up</button>
      </Row>
      <Dialog open={open} onClose={() => setOpen(false)} title="Use your own Google app" width={520} class="calendar-google-app anchored">
        <p class="dialog-text calendar-google-hint">Google Cloud › Credentials › OAuth client ID of type “Desktop app”. While that app is in “Testing”, the sign-in ends after 7 days.</p>
        <label class="field-label" for="calendar-client-id">Client ID</label>
        <input id="calendar-client-id" class="input" type="text" placeholder={`…${GOOGLE_CLIENT_SUFFIX}`} autoComplete="off" spellcheck={false}
          value={clientId} disabled={busy} onInput={(event) => setClientId((event.currentTarget as HTMLInputElement).value)} />
        <label class="field-label" for="calendar-client-secret">Client secret</label>
        <input id="calendar-client-secret" class="input" type="password" placeholder={calendar.googleSecretId ? 'Secret saved' : ''} autoComplete="off"
          value={secret} disabled={busy} onInput={(event) => setSecret((event.currentTarget as HTMLInputElement).value)} />
        <DialogActions message={error ?? (invalid ? `Client IDs end in ${GOOGLE_CLIENT_SUFFIX}` : needsSecret ? 'Enter the client secret to save' : undefined)} tone={error || invalid ? 'error' : 'muted'}>
          <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!changed || invalid || needsSecret} onClick={() => void save()}>Save</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** The caldav and own-Microsoft-app parts, then the connect row for either account. */
function AddCaldav(props: { onAdded: () => void }) {
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = caldavValid(address, password, server) && !busy;
  const add = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await rpc.call('calendar.addCaldav', { address: address.trim(), password, ...(server.trim() ? { server: server.trim() } : {}) });
      setAddress('');
      setServer('');
      props.onAdded();
    } catch (cause) { setError(errorText(cause)); } finally { setPassword(''); setBusy(false); } // the password never stays in the field
  };
  const enter = (event: KeyboardEvent) => { if (event.key === 'Enter') void add(); };
  return (
    <Row label="Add CalDAV account (iCloud, Fastmail, Nextcloud …)" stack
      hint={error ? <span class="calendar-settings-problem">{error}</span> : 'iCloud: appleid.apple.com › Sign-In and Security › App-Specific Passwords. Nextcloud: give the server address.'}>
      <div class="set-inline wrap calendar-settings-form">
        <input class="set-input wide" type="text" inputMode="email" aria-label="CalDAV address" placeholder="you@icloud.com" autoComplete="off" spellcheck={false}
          value={address} disabled={busy} onInput={(event) => setAddress((event.currentTarget as HTMLInputElement).value)} onKeyDown={enter} />
        <input class="set-input" type="password" aria-label="App password" placeholder="App password" autoComplete="new-password"
          value={password} disabled={busy} onInput={(event) => setPassword((event.currentTarget as HTMLInputElement).value)} onKeyDown={enter} />
        <input class="set-input small" type="url" inputMode="url" aria-label="Server (optional)" placeholder="Server (optional)" autoComplete="off" spellcheck={false}
          value={server} disabled={busy} onInput={(event) => setServer((event.currentTarget as HTMLInputElement).value)} onKeyDown={enter} />
        <button type="button" class="button small" disabled={!ready} onClick={() => void add()}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </Row>
  );
}

/** "Use your own Microsoft app": the client ID alone (a public client has no secret) into settings.calendar. */
function OwnMicrosoftApp() {
  const calendar = settings.value?.calendar ?? {};
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState(calendar.microsoftClientId ?? '');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const id = clientId.trim();
  const invalid = id !== '' && !microsoftIdValid(id);
  const changed = id !== (calendar.microsoftClientId ?? '');
  const start = () => { setClientId(calendar.microsoftClientId ?? ''); setError(undefined); setOpen(true); };
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await updateSettings({ calendar: { microsoftClientId: id || CLEAR } });
      setOpen(false);
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  };
  return (
    <>
      <Row label="Use your own Microsoft app" hint={calendar.microsoftClientId ? "In use for new connections" : 'Client ID of a Microsoft Entra app (no secret)'}>
        <button type="button" class="button secondary small" aria-haspopup="dialog" onClick={start}>Set up</button>
      </Row>
      <Dialog open={open} onClose={() => setOpen(false)} title="Use your own Microsoft app" width={520} class="calendar-google-app anchored">
        <p class="dialog-text calendar-google-hint">Microsoft Entra › App registrations › Mobile and desktop applications, redirect http://127.0.0.1, permissions Calendars.ReadWrite, User.Read, offline_access</p>
        <label class="field-label" for="calendar-ms-client-id">Application (client) ID</label>
        <input id="calendar-ms-client-id" class="input" type="text" placeholder="00000000-0000-0000-0000-000000000000" autoComplete="off" spellcheck={false}
          value={clientId} disabled={busy} onInput={(event) => setClientId((event.currentTarget as HTMLInputElement).value)} />
        <DialogActions message={error ?? (invalid ? 'A client ID looks like 00000000-0000-0000-0000-000000000000' : undefined)} tone={error || invalid ? 'error' : 'muted'}>
          <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={!changed || invalid} onClick={() => void save()}>Save</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** "Connect Google Calendar" / "Connect Outlook / Microsoft 365 (Teams)": one row, its words from the kind. */
function ConnectAccount(props: { kind: Account; view: GoogleView; link: string | null; onConnect: () => void }) {
  const { view, kind } = props;
  return (
    <Row label={kind === 'google' ? 'Connect Google Calendar' : 'Connect Outlook / Microsoft 365 (Teams)'}
      hint={<>
        <span class={view.error && !view.waiting ? 'calendar-settings-problem' : undefined}>{kind === 'google' ? googleHint(view) : microsoftHint(view)}</span>
        {view.waiting && props.link && <> <a href={props.link} onClick={(event) => { event.preventDefault(); showConsent(props.link!); }}>Open the sign-in page</a></>}
      </>}>
      <button type="button" class="button small" disabled={!view.configured || view.waiting} onClick={props.onConnect}>{view.waiting ? 'Waiting…' : 'Connect'}</button>
    </Row>
  );
}

/** The person's own Google / Microsoft app: collapsed behind "Advanced" – Autark's own apps connect with one click. */
function OwnApps() {
  const google = can('calendar.connectGoogle') && can('secrets.save') && canEditOwnerSettings();
  const microsoft = can('calendar.connectMicrosoft') && canEditOwnerSettings();
  if (!google && !microsoft) return null;
  const open = advancedOpen.value || settingsSearch.value.trim() !== ''; // a search must find the rows behind "Advanced"
  return (
    <>
      <Row label="Your own Google or Microsoft app" hint="Use it instead of Autark's">
        <button type="button" class="text-button" aria-expanded={open} aria-controls="settings-calendar-advanced" onClick={() => { advancedOpen.value = !advancedOpen.value; }}>
          <Icon name={open ? 'caret-down' : 'caret-right'} size={12} />
          <span>Advanced</span>
        </button>
      </Row>
      {open && (
        <div id="settings-calendar-advanced">
          {google && <OwnGoogleApp />}
          {microsoft && <OwnMicrosoftApp />}
        </div>
      )}
    </>
  );
}

export function CalendarsGroup() {
  const list = useLive(calendarSourceList); // the Tasks page's list too (tasks/calendar-sources.ts): read again on 'calendar.sources'
  const google = useAsync(async () => googleView(can('calendar.google') ? await rpc.call('calendar.google') : undefined), []);
  const microsoft = useAsync(async () => googleView(can('calendar.microsoft') ? await rpc.call('calendar.microsoft') : undefined), []);
  const [links, setLinks] = useState<Partial<Record<Account, string>>>({});
  const [busy, run] = useBusy();
  useEffect(() => {
    const reload = () => { void google.reload(); void microsoft.reload(); };
    const offs = [rpc.on('calendar.sources', reload), rpc.on('settings.updated', reload)]; // a reconnect: useAsync; the sources follow themselves
    return () => offs.forEach((off) => off());
  }, [google.reload, microsoft.reload]);
  const sources = list.data ?? [];
  const views = { google: google.data ?? googleView(undefined), microsoft: microsoft.data ?? googleView(undefined) };
  const reloads = { google: google.reload, microsoft: microsoft.reload };
  const connect = (kind: Account) => void startConnect(kind, (url) => setLinks((now) => ({ ...now, [kind]: url }))).then(() => reloads[kind]());
  const syncing = sources.some((source) => source.status === 'syncing');
  const showConnect = (kind: Account) => can(ACCOUNTS[kind].connect) && (!sources.some((source) => source.kind === kind) || views[kind].waiting || Boolean(views[kind].error));
  return (
    <Group title="Calendars"
      actions={can('calendar.sync') && sources.length > 0 && (
        <button type="button" class="button ghost small" disabled={busy || syncing} onClick={() => void run(async () => { for (const source of await rpc.call('calendar.sync', {})) calendarSourceList.put(source); })}>
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
      )}>
      {list.error && <Row label="Unavailable" hint={list.error} />}
      {platform === 'desktop' && isOwner() && can('settings.update') && (
        <Row label="Calendar range sync" hint="Check your calendars regularly, read a wider date range and allow direct meeting edits for this company on this PC">
          <Toggle label="Calendar range sync" checked={settings.value?.calendar?.rangeSync === true} disabled={busy || !settings.value}
            onChange={(rangeSync) => void run(() => updateSettings({ calendar: { rangeSync } }))} />
        </Row>
      )}
      {/* the loading and empty rows reserve a hint line like a calendar's row: adding the first one moves nothing below */}
      {list.loading && !list.data && !list.error && <Row label={<Note>Loading…</Note>} reserve />}
      {list.data && !sources.length && <Row label={<Note>No calendar connected</Note>} reserve />}
      {sources.map((source) => <SourceRow key={source.id} source={source} onChanged={() => void list.reload()} onConnect={connect} />)}
      {can('calendar.addIcs') && <AddLink onAdded={() => void list.reload()} />}
      {can('calendar.addCaldav') && <AddCaldav onAdded={() => void list.reload()} />}
      {showConnect('google') && <ConnectAccount kind="google" view={views.google} link={links.google ?? null} onConnect={() => connect('google')} />}
      {showConnect('microsoft') && <ConnectAccount kind="microsoft" view={views.microsoft} link={links.microsoft ?? null} onConnect={() => connect('microsoft')} />}
      <OwnApps />
    </Group>
  );
}