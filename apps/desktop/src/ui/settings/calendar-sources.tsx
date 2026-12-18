// Settings › Calendar: the person's working hours (settings.day – "Later › Tomorrow" starts at work start, free gaps and the
// team's availability read them) and every connected calendar with its sync state (calendar-model.ts words it), Show on the
// Tasks page, Remove (asked in its row), Sync now; "Add calendar by link (ICS)", "Add CalDAV account", one-click "Connect
// Google Calendar" / "Connect Outlook / Microsoft 365 (Teams)" with Autark's built-in apps and, behind "Advanced", the
// company's own Google app (client ID in settings.calendar, its secret in the vault) or Microsoft app (a public client: the ID
// alone). Reloaded by 'calendar.sources' and settings events and on reconnect. Every control is gated with can(); Google's
// consent returns to the PC's own address, so from the phone it opens in the PC's pane (workspace/phone-tabs.ts).
// Owns: these rows and the two app forms; Remove asks in its row.
// Never: keeps a calendar link, a password or a secret beyond the field it is typed into.

import { Fragment, type JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { CalendarSource } from '../../shared/model/calendar.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import { isPersonSession } from '../lib/people.ts';
import { openExternal } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can, canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { openInPcPane, opensInPcPane } from '../workspace/phone-tabs.ts';
import { caldavValid, clientIdValid, GOOGLE_CLIENT_SUFFIX, googleHint, googleView, hoursProblem, linkValid, microsoftHint, microsoftIdValid, READ_ONLY_HINT, removeNote, showReadOnlyTag, sourceKind, syncLine, type GoogleView } from './calendar-model.ts';
import { act, CLEAR, FormFoot, Group, InlineForm, Note, Row, TextField, Toggle, useAsync, useBusy, useInline, useLive, useSubmit } from './controls.tsx';
import { calendarSourceList } from '../tasks/calendar-sources.ts';
import { settingsSearch } from './SettingsNav.tsx';

type Values = Record<string, string>;
type Input = JSX.InputHTMLAttributes<HTMLInputElement> & { key: string };
const valueOf = (event: Event) => (event.currentTarget as HTMLInputElement).value;

/** "Advanced" (the company's own Google / Microsoft app) opened by hand this session – outside the component, like Settings › Models. */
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

/** Working hours; a phone changes them only as the owner's securely paired settings device. */
function DayGroup() {
  const value = settings.value;
  if (!value) return null;
  const day = daySettingsOf(value);
  const locked = !canEditOwnerSettings();
  const saveHours = (workStart: string, workEnd: string) => act(async () => {
    const problem = hoursProblem(workStart, workEnd);
    if (problem) throw new Error(problem);
    await updateSettings({ day: { workStart, workEnd } });
  }, 'Could not save');
  return (
    <Group title="Tasks" hint={locked ? settingsLockNote() : undefined}>
      <Row label="Working hours">
        <div class="set-inline">
          <TextField type="time" label="Work starts" value={day.workStart} disabled={locked} onCommit={(start) => void saveHours(start, day.workEnd)} />
          <span class="set-suffix">to</span>
          <TextField type="time" label="Work ends" value={day.workEnd} disabled={locked} onCommit={(end) => void saveHours(day.workStart, end)} />
        </div>
      </Row>
    </Group>
  );
}

function SourceRow(props: { source: CalendarSource; onChanged: () => void; onConnect: (kind: Account) => void }) {
  const { source } = props;
  const inline = useInline();
  const line = syncLine(source);
  const room = source.ownerId.startsWith('room:'); // B-078: a room's calendar – booked by the head of staff, never on the Tasks page
  const account = source.kind === 'google' || source.kind === 'microsoft' ? source.kind : undefined; // CalDAV has no sign-in to renew: remove it and add it again
  const remove = () => inline.ask({
    title: `Remove ${source.label}?`, body: removeNote(source.kind), yes: 'Remove',
    run: async () => { await rpc.call('calendar.removeSource', { id: source.id }); props.onChanged(); },
  });
  return (
    <Row label={showReadOnlyTag(source) ? <><span>{source.label}</span> <span class="state-chip unknown">Read only</span></> : source.label}
      hint={<>{room ? 'Room calendar' : sourceKind(source)} · <span class={line.problem ? 'calendar-settings-problem' : undefined}>{line.text}</span>{showReadOnlyTag(source) && <><br />{READ_ONLY_HINT}</>}</>} reserve inline={inline}>
      <div class="set-inline">
        {source.status === 'reconnect' && account && can(ACCOUNTS[account].connect) && <button type="button" class="button small" onClick={() => props.onConnect(account)}>Connect again</button>}
        {can('calendar.updateSource') && !room && (
          <Toggle label={`Show ${source.label} on the Tasks page`} checked={source.visible} disabled={inline.busy}
            onChange={(visible) => void inline.run(async () => { await rpc.call('calendar.updateSource', { id: source.id, visible }); props.onChanged(); })} />
        )}
        {can('calendar.removeSource') && <button type="button" class="button ghost small danger" disabled={inline.busy} onClick={remove}>Remove</button>}
      </div>
    </Row>
  );
}

/** A row that adds a calendar from its fields in one line; a failed add keeps the fields (`secret` is emptied either way). */
function AddRow(props: { label: string; hint: string; fields: Input[]; ready: (values: Values) => boolean; send: (values: Values) => Promise<unknown>; secret?: string; onAdded: () => void }) {
  const [values, setValues] = useState<Values>({});
  const { busy, error, submit } = useSubmit();
  const ready = props.ready(values) && !busy;
  const add = () => ready && void submit(async () => {
    try { await props.send(values); setValues({}); props.onAdded(); }
    finally { if (props.secret) setValues((now) => ({ ...now, [props.secret!]: '' })); } // the password never stays in the field
  });
  return (
    <Row label={props.label} stack hint={error ? <span class="calendar-settings-problem">{error}</span> : props.hint}>
      <div class="set-inline wrap calendar-settings-form">
        {props.fields.map(({ key, ...field }) => (
          <input key={key} class="set-input" type="text" autoComplete="off" spellcheck={false} {...field} value={values[key] ?? ''} disabled={busy}
            onInput={(event) => setValues((now) => ({ ...now, [key]: valueOf(event) }))} onKeyDown={(event) => { if (event.key === 'Enter') add(); }} />
        ))}
        <button type="button" class="button small" disabled={!ready} onClick={add}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
    </Row>
  );
}

const AddLink = (props: { onAdded: () => void }) => (
  <AddRow label="Add calendar by link (ICS)" hint="Read only. In Google Calendar: Settings › your calendar › Secret address in iCal format." onAdded={props.onAdded}
    fields={[
      { key: 'url', class: 'set-input wide', type: 'url', inputMode: 'url', 'aria-label': 'Calendar link', placeholder: 'https://… or webcal://…' },
      { key: 'label', 'aria-label': 'Calendar name', placeholder: 'Name (optional)', maxLength: 80 },
    ]}
    ready={(v) => linkValid(v.url ?? '')}
    send={(v) => rpc.call('calendar.addIcs', { url: (v.url ?? '').trim(), ...(v.label?.trim() ? { label: v.label.trim() } : {}) })} />
);

export const AddCaldav = (props: { onAdded: () => void }) => (
  <AddRow label="Add CalDAV account (iCloud, Fastmail, Nextcloud …)" secret="password" onAdded={props.onAdded}
    hint="iCloud: appleid.apple.com › Sign-In and Security › App-Specific Passwords. Nextcloud: give the server address."
    fields={[
      { key: 'address', class: 'set-input wide', inputMode: 'email', 'aria-label': 'CalDAV address', placeholder: 'you@icloud.com' },
      { key: 'password', type: 'password', 'aria-label': 'App password', placeholder: 'App password', autoComplete: 'new-password', spellcheck: undefined },
      { key: 'server', class: 'set-input small', type: 'url', inputMode: 'url', 'aria-label': 'Server (optional)', placeholder: 'Server (optional)' },
    ]}
    ready={(v) => caldavValid(v.address ?? '', v.password ?? '', v.server ?? '')}
    send={(v) => rpc.call('calendar.addCaldav', { address: (v.address ?? '').trim(), password: v.password ?? '', ...(v.server?.trim() ? { server: v.server.trim() } : {}) })} />
);

/** The company's own app: a row whose Set up opens its form in place; `check` says why Save is off (`warn`: in the error tone). */
function OwnApp(props: {
  title: string; hint: string; inUse: boolean; text: string; fields: Array<Input & { label: string }>; initial: () => Values;
  check: (values: Values) => { disabled: boolean; note?: string; warn?: boolean }; save: (values: Values) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Values>(props.initial);
  const form = useSubmit();
  const check = props.check(values);
  const start = () => { setValues(props.initial()); form.clear(); setOpen(true); };
  const save = () => void form.submit(async () => { await props.save(values); setOpen(false); });
  return (
    <>
      <Row label={props.title} hint={props.inUse ? 'In use for new connections' : props.hint}>
        {!open && <button type="button" class="button secondary small" onClick={start}>Set up</button>}
      </Row>
      <InlineForm open={open} onClose={() => setOpen(false)} title={props.title} class="calendar-google-app">
        <p class="dialog-text calendar-google-hint">{props.text}</p>
        {props.fields.map(({ key, label, ...field }) => (
          <Fragment key={key}>
            <label class="field-label" for={key}>{label}</label>
            <input id={key} class="input" type="text" autoComplete="off" {...field} value={values[key] ?? ''} disabled={form.busy} onInput={(event) => setValues((now) => ({ ...now, [key]: valueOf(event) }))} />
          </Fragment>
        ))}
        <FormFoot form={form} label="Save" onSubmit={save} onCancel={() => setOpen(false)} disabled={check.disabled} warn={check.warn} note={check.note} />
      </InlineForm>
    </>
  );
}

const GOOGLE_ID = 'calendar-client-id';
const GOOGLE_SECRET = 'calendar-client-secret';
const MICROSOFT_ID = 'calendar-ms-client-id';

function OwnGoogleApp() {
  const calendar = settings.value?.calendar ?? {};
  return (
    <OwnApp title="Use your own Google app" hint="Client ID and secret of a Google Cloud desktop app" inUse={Boolean(calendar.googleClientId)}
      text="Google Cloud › Credentials › OAuth client ID of type “Desktop app”. While that app is in “Testing”, the sign-in ends after 7 days."
      fields={[
        { key: GOOGLE_ID, label: 'Client ID', placeholder: `…${GOOGLE_CLIENT_SUFFIX}`, spellcheck: false },
        { key: GOOGLE_SECRET, label: 'Client secret', type: 'password', placeholder: calendar.googleSecretId ? 'Secret saved' : '' },
      ]}
      initial={() => ({ [GOOGLE_ID]: calendar.googleClientId ?? '' })}
      check={(v) => {
        const id = (v[GOOGLE_ID] ?? '').trim();
        const secret = v[GOOGLE_SECRET] ?? '';
        const invalid = id !== '' && !clientIdValid(id);
        const needsSecret = id !== '' && !secret && !calendar.googleSecretId; // a client ID needs its secret: typed now or saved before
        const changed = id !== (calendar.googleClientId ?? '') || secret.length > 0;
        return { disabled: !changed || invalid || needsSecret, warn: invalid, note: invalid ? `Client IDs end in ${GOOGLE_CLIENT_SUFFIX}` : needsSecret ? 'Enter the client secret to save' : undefined };
      }}
      save={async (v) => {
        const id = (v[GOOGLE_ID] ?? '').trim();
        let secretId = calendar.googleSecretId;
        if (v[GOOGLE_SECRET]) secretId = (await rpc.call('secrets.save', { ...(secretId ? { id: secretId } : {}), label: 'Google Calendar client secret', kind: 'api_key', value: v[GOOGLE_SECRET], tags: ['used with oauth2.googleapis.com'] })).id;
        await updateSettings({ calendar: { googleClientId: id || CLEAR, ...(secretId ? { googleSecretId: secretId } : {}) } });
      }} />
  );
}

export function OwnMicrosoftApp() {
  const calendar = settings.value?.calendar ?? {};
  const idOf = (v: Values) => (v[MICROSOFT_ID] ?? '').trim();
  return (
    <OwnApp title="Use your own Microsoft app" hint="Client ID of a Microsoft Entra app (no secret)" inUse={Boolean(calendar.microsoftClientId)}
      text="Microsoft Entra › App registrations › Mobile and desktop applications, redirect http://127.0.0.1, permissions Calendars.ReadWrite, User.Read, offline_access"
      fields={[{ key: MICROSOFT_ID, label: 'Application (client) ID', placeholder: '00000000-0000-0000-0000-000000000000', spellcheck: false }]}
      initial={() => ({ [MICROSOFT_ID]: calendar.microsoftClientId ?? '' })}
      check={(v) => {
        const invalid = idOf(v) !== '' && !microsoftIdValid(idOf(v));
        return { disabled: idOf(v) === (calendar.microsoftClientId ?? '') || invalid, warn: invalid, note: invalid ? 'A client ID looks like 00000000-0000-0000-0000-000000000000' : undefined };
      }}
      save={(v) => updateSettings({ calendar: { microsoftClientId: idOf(v) || CLEAR } })} />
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

/** The company's own Google / Microsoft app: collapsed behind "Advanced" – Autark's own apps connect with one click. */
function OwnApps() {
  const google = can('calendar.connectGoogle') && can('secrets.save') && canEditOwnerSettings();
  const microsoft = can('calendar.connectMicrosoft') && canEditOwnerSettings();
  if (!google && !microsoft) return null;
  const open = advancedOpen.value || settingsSearch.value.trim() !== ''; // a search must find the rows behind "Advanced"
  return (
    <>
      <Row label="Your own Google or Microsoft app" hint="For this company, instead of Autark's">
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
  const reload = () => void list.reload();
  return (
    <Group title="Calendars"
      actions={can('calendar.sync') && sources.length > 0 && (
        <button type="button" class="button ghost small" disabled={busy || syncing} onClick={() => void run(async () => { for (const source of await rpc.call('calendar.sync', {})) calendarSourceList.put(source); })}>
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
      )}>
      {list.error && <Row label="Unavailable" hint={list.error} />}
      {/* the loading and empty rows reserve a hint line like a calendar's row: adding the first one moves nothing below */}
      {list.loading && !list.data && !list.error && <Row label={<Note>Loading…</Note>} reserve />}
      {list.data && !sources.length && <Row label={<Note>No calendar connected</Note>} reserve />}
      {sources.map((source) => <SourceRow key={source.id} source={source} onChanged={reload} onConnect={connect} />)}
      {can('calendar.addIcs') && <AddLink onAdded={reload} />}
      {can('calendar.addCaldav') && <AddCaldav onAdded={reload} />}
      {(['google', 'microsoft'] as const).map((kind) => showConnect(kind) && <ConnectAccount key={kind} kind={kind} view={views[kind]} link={links[kind] ?? null} onConnect={() => connect(kind)} />)}
      <OwnApps />
    </Group>
  );
}

/** The Calendar page: working hours (the owner's – a colleague (B-078 D20) connects only their own calendars), then the calendars. */
export function CalendarPage() {
  return <div class="calendar-settings">{!isPersonSession() && <DayGroup />}<CalendarsGroup /></div>;
}
