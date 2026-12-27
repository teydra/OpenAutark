// Settings › Apps: the connected apps, read from <data>/connectors/mcp.json and mail.json (apps.list), each with its address and
// status in one reserved line, one action in a fixed cell and its on/off switch; the menu offers tools, a token, the file
// view (mcp.json / mail.json in the pane) and Remove; 3.1.215: Remove is a quiet button on the row too (the menu keeps it). Structured apps.* calls mutate named entries. The list is the one the
// settings search reads (settings-lists.ts appList): apps.changed and every reconnect read it again.
// Sign-in and stdio commands run on the PC: on the desktop the sign-in page opens in the system browser; 16.11.2026 on the
// owner's phone (it manages the PC's files, files.writePath) it opens in the PC's pane, which the phone's sheet shows
// (side.open), and a mailbox is removed from there too; a device without that keeps the line "Sign in in the PC browser".
// 16.12.2026: one inline way (controls.tsx useInline) – Remove asks in the row, a test result or error stays in its line; the
// tools list and the token form open in the Connected group's own place, no panel.
// Owns: these rows and the tools list. Never: holds a token, header value or vault id.

import { useState } from 'preact/hooks';
import type { ConnectedApp } from '../../shared/model/apps.ts';
import { DialogActions } from '../lib/dialog.tsx';
import type { MenuItem } from '../lib/popover.tsx';
import { openExternal } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { can, isOwner } from '../lib/session.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { setUpWithAi } from '../team/set-up-with-ai.ts';
import { openInPcPane, opensInPcPane } from '../workspace/phone-tabs.ts';
import { ActionButton, Group, InlineForm, Note, Row, Toggle, useInline, useLive } from './controls.tsx';
import { appList } from './settings-lists.ts';
import { AddApps, TokenArea } from './apps-add.tsx';
import { GitHubGroup } from './apps-github.tsx';
import { appAction, appLine, toolCount } from './apps-files.ts';
import { openInTab } from './open-file.ts';

function AppRow(props: { app: ConnectedApp; onChanged: () => void; onTools: () => void; onToken: () => void }) {
  const { app } = props;
  const inline = useInline();
  const canToggle = can('apps.setEnabled');
  const canRemove = can('apps.remove') && (app.transport !== 'mail' || can('files.writePath'));
  const canToken = can('apps.setToken') && app.transport === 'http' && can('secrets.save');
  const inPane = !isOwner() && opensInPcPane(); // the phone: the sign-in page opens in the PC's pane, shown in its sheet
  const hostSignInNeeded = !isOwner() && !inPane && app.status === 'waiting';
  const action = hostSignInNeeded ? undefined : appAction(app);
  const press = () => {
    if (action?.kind === 'page') { if (isOwner()) openExternal(app.signInUrl!); else if (inPane) void openInPcPane(app.signInUrl!); return; }
    void inline.run(async () => {
      const tested = await rpc.call('apps.reconnect', { id: app.id, name: app.name, transport: app.transport });
      props.onChanged();
      if (action?.kind === 'test' && tested.status !== 'ok') throw new Error(appLine(tested));
    }, action?.kind === 'test' ? `Works · ${appLine(app)}` : undefined);
  };
  const setOn = (enabled: boolean) => void inline.run(() => rpc.call('apps.setEnabled', { id: app.id, name: app.name, transport: app.transport, enabled }));
  const remove = () => inline.ask({
    title: `Remove ${app.name}?`, body: 'Its tools leave every agent and its sign-in ends. A key it uses stays in Settings › Secrets.', yes: 'Remove',
    run: () => rpc.call('apps.remove', { id: app.id, name: app.name, transport: app.transport }),
  });
  const menu = () => {
    const items: MenuItem[] = [{ label: 'Show tools', onSelect: props.onTools }];
    if (canToken) items.push({ label: 'Add a token', onSelect: props.onToken });
    if (can('files.writePath') && can('system.root')) { const file = app.transport === 'mail' ? 'mail.json' : 'mcp.json'; items.push({ label: `Open ${file}`, onSelect: () => void openInTab(`connectors/${file}`) }); }
    return [{ items }, ...(canRemove ? [{ items: [{ label: 'Remove', danger: true, onSelect: remove }] }] : [])];
  };
  return (
    <Row class="apps-row" label={app.name} hint={hostSignInNeeded ? `${app.address} · Sign in in the PC browser` : appLine(app)} reserve menu={menu} inline={inline}>
      <span class="account-slot">
        {action && (action.kind === 'page' || can('apps.reconnect')) && <ActionButton label={action.label} busy={inline.busy || action.wait} onClick={press} />}
      </span>
      {canRemove && <button type="button" class="button ghost small danger" aria-label={`Remove ${app.name}`} onClick={remove}>Remove</button>}
      {canToggle && <Toggle label={`${app.name} on`} checked={app.status !== 'off'} onChange={setOn} />}
    </Row>
  );
}

function ToolsList(props: { app: ConnectedApp | undefined; onClose: () => void }) {
  const { app } = props;
  return (
    <InlineForm open={app !== undefined} onClose={props.onClose} title={app ? `${app.name}: ${toolCount(app.tools)}` : undefined}>
      {app && (
        <>
          <ul class="apps-tools" aria-label="Tools">
            {app.toolNames.map((tool) => <li key={tool} title={tool}>{tool}</li>)}
            {app.tools > app.toolNames.length && <li class="apps-tools-more">and {app.tools - app.toolNames.length} more</li>}
            {!app.toolNames.length && <li class="apps-tools-more">The app lists its tools once it is connected</li>}
          </ul>
          <DialogActions><Button variant="primary" onClick={props.onClose}>Done</Button></DialogActions>
        </>
      )}
    </InlineForm>
  );
}

export function AppsPage() {
  const list = useLive(appList); // the list the settings search reads too (settings-lists.ts): read again on 'apps.changed' and after a reconnect
  const [toolsOf, setToolsOf] = useState<string | undefined>();
  const [tokenFor, setTokenFor] = useState<ConnectedApp | null>(null);
  const apps = list.data ?? [];
  return (
    <>
      <Group title="Connected" id="settings-apps"
        actions={<button type="button" class="button ghost small" onClick={() => void setUpWithAi('Connect an app: ')}>Set up with AI</button>}>
        {list.error && <Row label="Unavailable" hint={list.error} reserve />}
        {list.loading && !list.data && !list.error && <Row label={<Note><Spinner inline /></Note>} reserve />}
        {list.data && !apps.length && <Row label="No apps connected yet" reserve />}
        {apps.map((app) => <AppRow key={app.id} app={app} onChanged={() => void list.reload()} onTools={() => setToolsOf(app.id)} onToken={() => setTokenFor(app)} />)}
        <ToolsList app={apps.find((app) => app.id === toolsOf)} onClose={() => setToolsOf(undefined)} />
        <TokenArea target={tokenFor ? { kind: 'app', app: tokenFor } : null} onClose={() => setTokenFor(null)} />
      </Group>
      <GitHubGroup />
      {can('apps.add') && list.data && <AddApps apps={apps} />}
    </>
  );
}
