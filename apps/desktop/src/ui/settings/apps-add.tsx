// Settings › Apps › "Add an app": a search over the one-click catalog in a list box of one fixed height (typing never moves what
// is below it; nothing found offers the AI, which also searches the MCP registry), each with Connect, and three rows that open a
// dialog: an MCP server by address or command (with env or header Name | Value rows, a secret value masked), a pasted mcpServers block (Claude
// Desktop, Claude Code, Cursor) in a fixed-height box with one fixed check line, and a mailbox. A token dialog serves a catalog
// entry that needs a key and a connected app that asks for one. MCP additions are preflighted, their keys saved to Secrets,
// then sent through apps.add as handles; the mailbox form writes mail.json itself. The runtime connects, and
// a server that signs in opens the PC browser. The
// Connected row shows how it went. 3.1.138: a plain http:// home-network address says before Connect that it is not
// encrypted (addLine); 3.1.215: any other http:// address is stopped there (addressBlock) – Connect off – instead of adding a failed row. 16.11.2026: what runs on the PC – a local command server, a pasted one, the mailbox –
// is offered wherever this session manages the PC's files (files.writePath: the owner and the owner's own phone; the runtime
// checks the same, connected-apps.ts onPc); a device without that adds web servers only.
// The forms open in this group's own place (InlineForm), not in a panel.
// Owns: these rows and forms. Never: keeps a typed token or password after saving, writes one into a file, or logs it.

import { useState } from 'preact/hooks';
import { newId } from '../../shared/ids.ts';
import type { ConnectedApp } from '../../shared/model/apps.ts';
import { DialogActions } from '../lib/dialog.tsx';
import { openExternal } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can, isOwner } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { GITHUB_HANDLE } from '../../shared/model/github.ts';
import { startGitHubSignIn } from './apps-github.tsx';

/** This session runs what runs on the PC (a command server, the mailbox): it manages the PC's files. */
const onPc = (): boolean => can('files.writePath');
import { Button } from '../lib/ui.tsx';
import { setUpWithAi } from '../team/set-up-with-ai.ts';
import { ActionButton, Group, InlineForm, Row, Segmented, useBusy } from './controls.tsx';
import { APP_CATALOG, searchCatalog, type CatalogEntry } from '../../shared/model/apps-catalog.ts';
import { catalogConnected } from './apps-catalog.ts';
import {
  addLine, addressBlock, addServers, editConnectors, entryUsesSecretReference, hasSecretReference, holdsSecret, mailEntry, namedValues, nameFromAddress, pastedServers, pasteBlock, pasteLine, secretSpots, splitCommand, storeKey, withEntry,
  type MailFields,
} from './apps-files.ts';
import type { KvRow } from './secret-groups.ts';
import { NameValueRows } from './SecretRows.tsx';

const valueOf = (event: Event) => (event.currentTarget as HTMLInputElement).value;
const addMcp = (name: string, entry: Record<string, unknown>) => addServers([{ name, entry }]);
const freshRow = (): KvRow => ({ id: newId('req'), name: '', value: '' });
const storeToken = (name: string, token: string) => storeKey(`${name} token`, 'token', token, `Connects the app ${name} (Settings › Apps).`);

/** GitHub (task 3.1.152): with the one sign-in, its handle is the token; without it, Connect starts the sign-in (Settings › Apps › GitHub shows the code). */
async function connectGitHub(entry: CatalogEntry): Promise<void> {
  const status = await rpc.call('github.status');
  if (status.state === 'signed-in') { await addMcp(entry.name, { url: entry.url, headers: { Authorization: `Bearer ${GITHUB_HANDLE}` } }); return; }
  try {
    await startGitHubSignIn(() => undefined);
    pushToast({ title: 'Sign in to GitHub first', body: 'The code is copied and GitHub is open. Then press Connect again.' });
  } catch (failure) { pushToast({ title: 'GitHub sign-in did not start', body: errorText(failure) }); }
}

/** What the token dialog is for: a catalog entry to connect or a connected app. */
export type TokenTarget = { kind: 'catalog'; entry: CatalogEntry } | { kind: 'app'; app: ConnectedApp };

function TokenForm(props: { target: TokenTarget; onClose: () => void }) {
  const { target } = props;
  const name = target.kind === 'catalog' ? target.entry.name : target.app.name;
  const hint = target.kind === 'catalog' ? target.entry.tokenHint : APP_CATALOG.find((entry) => catalogConnected(entry, [target.app.address]))?.tokenHint;
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => void run(async () => {
    setError('');
    if (!can('secrets.save')) { setError('Saving a token requires Settings › Secrets access.'); return; }
    try {
      if (target.kind === 'catalog') await addMcp(name, { url: target.entry.url, headers: { Authorization: `Bearer ${token.trim()}` } }); // addServers stores it after the file checked out
      else {
        const secretId = await storeToken(name, token.trim());
        await rpc.call('apps.setToken', { id: target.app.id, name: target.app.name, transport: 'http', secretId });
      }
      props.onClose();
    } catch (failure) { setError(errorText(failure)); }
  });
  return (
    <>
      <label class="field-label" for="apps-token">{hint?.label ?? 'Token'}</label>
      <input id="apps-token" class="input" type="password" autocomplete="off" spellcheck={false} value={token} onInput={(event) => setToken(valueOf(event))} />
      <DialogActions message={error || 'Goes into Secrets; the file holds only its handle'} tone={error ? 'error' : 'muted'}>
        {hint && <Button variant="ghost" onClick={() => openExternal(hint.createUrl)}>Create one</Button>}
        <Button variant="secondary" onClick={props.onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!token.trim() || !can('secrets.save')} onClick={save}>Connect</Button>
      </DialogActions>
    </>
  );
}

/** The token form in its group's own place (InlineForm), for a catalog entry or a connected app. */
export function TokenArea(props: { target: TokenTarget | null; onClose: () => void }) {
  const { target } = props;
  const name = target?.kind === 'catalog' ? target.entry.name : target?.app.name;
  return (
    <InlineForm open={target !== null} onClose={props.onClose} title={name ? `Connect ${name}` : undefined} class="secret-edit">
      {target && <TokenForm target={target} onClose={props.onClose} />}
    </InlineForm>
  );
}

function CatalogRow(props: { entry: CatalogEntry; connected: boolean; onToken: () => void }) {
  const { entry } = props;
  const [busy, run] = useBusy();
  const connect = () => {
    if (entry.auth === 'token') props.onToken();
    else if (entry.auth === 'github') void run(() => connectGitHub(entry));
    else void run(() => addMcp(entry.name, { url: entry.url }));
  };
  const menu = entry.tokenHint && !props.connected ? () => [{ items: [{ label: 'Connect with a token', onSelect: props.onToken }] }] : undefined;
  return (
    <Row label={entry.name} hint={entry.blurb} reserve {...(menu ? { menu } : {})}>
      <span class="account-slot">
        <ActionButton label={props.connected ? 'Connected' : 'Connect'} busy={busy} disabled={props.connected} onClick={connect} />
      </span>
    </Row>
  );
}

type ServerKind = 'url' | 'command';
const SERVER_KINDS: Array<{ value: ServerKind; label: string }> = [{ value: 'url', label: 'Web address' }, { value: 'command', label: 'Command on this PC' }];

function ServerForm(props: { onClose: () => void }) {
  const [kind, setKind] = useState<ServerKind>('url');
  const [address, setAddress] = useState('');
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [rows, setRows] = useState<KvRow[]>(() => [freshRow()]);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const target = address.trim();
  const { values, blocked: rowsBlocked } = namedValues(kind, rows);
  const needsSecret = Boolean(token.trim()) || rows.some((row) => holdsSecret(row.name, row.value, kind === 'url') || hasSecretReference(row.value));
  const blocked = !onPc() && kind === 'command' ? 'Local command servers can only be added on the PC; they execute host processes.'
    : !target ? (kind === 'url' ? 'Enter the MCP address the server names for AI tools' : 'Enter the command that starts the server')
    : kind === 'url' && !/^https?:\/\/\S+$/i.test(target) ? 'Enter an address that starts with https:// (or http:// on your network)' : (kind === 'url' && addressBlock(target)) || rowsBlocked || (needsSecret && !can('secrets.save') ? 'Saving secret values requires Settings › Secrets access' : '');
  const save = () => void run(async () => {
    if (blocked) return;
    setError('');
    try {
      const { command, args } = splitCommand(target);
      const label = name.trim() || (kind === 'url' ? nameFromAddress(target) : nameFromAddress(command, args));
      const headers = { ...values, ...(token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}) };
      const extra = (field: string, map: Record<string, string>) => (Object.keys(map).length ? { [field]: map } : {});
      await addMcp(label, kind === 'url' ? { url: target, ...extra('headers', headers) } : { command, args, ...extra('env', values) });
      props.onClose();
    } catch (failure) { setError(errorText(failure)); }
  });
  return (
    <>
      <Segmented label="How it runs" value={kind} options={onPc() ? SERVER_KINDS : [SERVER_KINDS[0]]} onChange={setKind} />
      <label class="field-label" for="apps-address">{kind === 'url' ? 'Address' : 'Command'}</label>
      <input id="apps-address" class="input" autocomplete="off" spellcheck={false} placeholder={kind === 'url' ? 'https://…' : 'npx -y @modelcontextprotocol/server-filesystem C:/Docs'} value={address} onInput={(event) => setAddress(valueOf(event))} />
      <label class="field-label" for="apps-name">Name (optional)</label>
      <input id="apps-name" class="input" autocomplete="off" maxLength={60} value={name} onInput={(event) => setName(valueOf(event))} />
      <label class="field-label" for="apps-server-token">Token (optional)</label>
      <input id="apps-server-token" class="input" type="password" autocomplete="off" spellcheck={false} disabled={kind !== 'url'} value={token} onInput={(event) => setToken(valueOf(event))} />
      <p class="field-label">{kind === 'url' ? 'Headers (optional)' : 'Environment variables (optional)'}</p>
      <div class="secret-band-body apps-rows">
        <NameValueRows rows={rows} onChange={setRows} onEnter={save} masked={(row) => holdsSecret(row.name, row.value, kind === 'url')} />
      </div>
      <DialogActions message={error || blocked || addLine(kind === 'url' ? target : '', 'Keys and tokens go into Secrets; other values stay in the file')} tone={error ? 'error' : 'muted'}>
        <Button variant="secondary" onClick={props.onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={Boolean(blocked)} onClick={save}>Connect</Button>
      </DialogActions>
    </>
  );
}

function PasteForm(props: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const { servers, error: invalid } = pastedServers(text);
  const localCommandsBlocked = !onPc() && servers.some((server) => typeof server.entry.command === 'string');
  const needsSecrets = servers.some((server) => secretSpots(server.entry).length > 0 || entryUsesSecretReference(server.entry));
  const blocked = localCommandsBlocked ? 'Pasted local commands can only be added on the PC; they execute host processes.'
    : needsSecrets && !can('secrets.save') ? 'Saving pasted keys requires Settings › Secrets access' : pasteBlock(servers);
  const save = () => void run(async () => {
    setError('');
    try {
      await addServers(servers);
      props.onClose();
    } catch (failure) { setError(errorText(failure)); }
  });
  return (
    <>
      <label class="field-label" for="apps-paste">The JSON with "mcpServers", or one server</label>
      <textarea id="apps-paste" class="set-textarea mono apps-paste" spellcheck={false} autocomplete="off"
        placeholder={'{\n  "mcpServers": {\n    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/Docs"] }\n  }\n}'}
        value={text} onInput={(event) => { setText((event.currentTarget as HTMLTextAreaElement).value); setError(''); }} />
      <DialogActions message={error || invalid || blocked || pasteLine(servers)} tone={error || (invalid && text.trim()) || blocked ? 'error' : 'muted'}>
        <Button variant="secondary" onClick={props.onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={Boolean(invalid || blocked)} onClick={save}>Add</Button>
      </DialogActions>
    </>
  );
}

const NO_MAIL: MailFields = { address: '', password: '', imapHost: '', imapPort: '', smtpHost: '', smtpPort: '' };

function MailForm(props: { onClose: () => void }) {
  const [fields, setFields] = useState(NO_MAIL);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const { blocked, entry } = mailEntry(fields);
  const input = (key: keyof MailFields, id: string, label: string, more: { type?: string; placeholder?: string } = {}) => (
    <>
      <label class="field-label" for={id}>{label}</label>
      <input id={id} class="input" autocomplete="off" spellcheck={false} {...more} value={fields[key]} onInput={(event) => setFields({ ...fields, [key]: valueOf(event) })} />
    </>
  );
  const save = () => void run(async () => {
    setError('');
    try {
      const address = fields.address.trim();
      const password = `secret://${await storeKey(address, 'password', fields.password, `Password of the mailbox ${address} (Settings › Apps).`)}`;
      await editConnectors('mail.json', (text) => withEntry('mail.json', text, address, { ...entry, password }));
      props.onClose();
    } catch (failure) { setError(errorText(failure)); }
  });
  // Gmail and Outlook / Microsoft 365: the account sign-in in the browser instead of a password (XOAUTH2).
  const signedIn = mailEntry({ ...fields, password: '-' });
  const signIn = (kind: 'google' | 'microsoft') => void run(async () => {
    setError('');
    try {
      const address = fields.address.trim();
      const { secretId } = await rpc.call('apps.mailSignIn', { kind, address });
      await editConnectors('mail.json', (text) => withEntry('mail.json', text, address, { ...signedIn.entry, signIn: kind, password: `secret://${secretId}` }));
      props.onClose();
    } catch (failure) { setError(errorText(failure)); }
  });
  return (
    <>
      {input('address', 'apps-mail-address', 'Email address', { placeholder: 'name@example.com' })}
      <div class="apps-mail-signin">
        <span class="muted">Gmail or Outlook: sign in with the account –</span>
        <Button variant="secondary" busy={busy} disabled={Boolean(signedIn.blocked)} onClick={() => signIn('google')}>Sign in with Google</Button>
        <Button variant="secondary" busy={busy} disabled={Boolean(signedIn.blocked)} onClick={() => signIn('microsoft')}>Sign in with Microsoft</Button>
      </div>
      {input('password', 'apps-mail-password', 'Or a password (iCloud, Yahoo and Gmail need an app password)', { type: 'password' })}
      <div class="apps-mail-servers">
        <div>{input('imapHost', 'apps-mail-imap', 'IMAP server (optional)', { placeholder: 'found from the address' })}</div>
        <div>{input('imapPort', 'apps-mail-imap-port', 'Port', { placeholder: '993' })}</div>
        <div>{input('smtpHost', 'apps-mail-smtp', 'SMTP server (optional)', { placeholder: 'found from the address' })}</div>
        <div>{input('smtpPort', 'apps-mail-smtp-port', 'Port', { placeholder: '465' })}</div>
      </div>
      <DialogActions message={error || blocked} tone={error ? 'error' : 'muted'}>
        <Button variant="secondary" onClick={props.onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={Boolean(blocked)} onClick={save}>Connect</Button>
      </DialogActions>
    </>
  );
}

const FORM_TITLES = { server: 'Add by address', paste: 'Paste JSON', mail: 'Add email' } as const;

/** "Add an app"; `apps`: the connected ones (a catalog entry of theirs says Connected). */
export function AddApps(props: { apps: readonly ConnectedApp[] }) {
  const [query, setQuery] = useState('');
  const [token, setToken] = useState<TokenTarget | null>(null);
  const [form, setForm] = useState<keyof typeof FORM_TITLES | null>(null);
  const hits = searchCatalog(query);
  const addresses = props.apps.map((app) => app.address);
  return (
    <Group title="Add an app" id="apps-add">
      <input class="input apps-search" type="search" aria-label="Search apps" placeholder="Search apps" autocomplete="off" spellcheck={false} value={query} onInput={(event) => setQuery(valueOf(event))} />
      <div class="apps-list" role="region" aria-label="Apps to add">
        {hits.map((entry) => <CatalogRow key={entry.url} entry={entry} connected={catalogConnected(entry, addresses)} onToken={() => setToken({ kind: 'catalog', entry })} />)}
        {!hits.length && (
          <Row label={`"${query.trim()}" is not in this list`} hint="The AI can look for its MCP server or call its API directly" reserve>
            <span class="account-slot"><ActionButton label="Ask the AI" onClick={() => void setUpWithAi(`Connect an app: ${query.trim()}`)} /></span>
          </Row>
        )}
      </div>
      <Row label="Add by address" hint={isOwner() ? 'Web servers connect remotely; commands and OAuth sign-in run on this PC'
        : onPc() ? "Web servers connect remotely; commands run on your PC, and a sign-in opens in its browser pane here" : 'Add HTTP servers from the phone; local commands and OAuth sign-in run on the PC'}>
        <span class="account-slot"><ActionButton label="Add" onClick={() => setForm('server')} /></span>
      </Row>
      <Row label="Paste JSON" hint="An mcpServers block; commands run on this PC and OAuth sign-in opens there">
        <span class="account-slot"><ActionButton label="Paste" onClick={() => setForm('paste')} /></span>
      </Row>
      {onPc() && can('system.root') && <Row label="Add email" hint="A mailbox agents read, sort, draft and send from; new mail wakes an agent" reserve>
        <span class="account-slot"><ActionButton label="Add" onClick={() => setForm('mail')} /></span>
      </Row>}
      <TokenArea target={token} onClose={() => setToken(null)} />
      <InlineForm open={form !== null} onClose={() => setForm(null)} title={form ? FORM_TITLES[form] : undefined} class="secret-edit">
        {form === 'server' && <ServerForm onClose={() => setForm(null)} />}
        {form === 'paste' && <PasteForm onClose={() => setForm(null)} />}
        {form === 'mail' && <MailForm onClose={() => setForm(null)} />}
      </InlineForm>
    </Group>
  );
}
