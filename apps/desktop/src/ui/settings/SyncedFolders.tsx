// "Synced folders" on Settings › Devices (CEO 19.12.2026), there once the AI has set one up (the folders.sync tool): one row
// per folder with its devices, their paths and state, under it one row per file that changed on two devices while they were
// apart – the person keeps one version or both – and Stop syncing, which leaves the files on every device.
// Owns: this group. Never: sets a folder up, or decides anything by itself.

import { useEffect } from 'preact/hooks';
import type { FolderConflict, FolderView } from '../../shared/model/folders.ts';
import { fileSize, listTime } from '../lib/format.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { folderHint, keepWords, moreConflicts, versionsHint } from './connect-text.ts';
import { Group, Row, useAsync, useInline } from './controls.tsx';

/** How often the open page looks again: files arrive and conflicts are settled on other devices too. */
const LOOK_MS = 5000;

function ConflictRow(props: { folder: string; conflict: FolderConflict; reload: () => Promise<void> }) {
  const { folder, conflict: { path, shown, versions } } = props;
  const inline = useInline();
  const keep = (version: string) => void inline.run(() => rpc.call('folders.settle', { folder, path, shown, keep: version })).then(props.reload);
  return (
    <Row label={path} hint={versionsHint(versions, listTime, fileSize)} stack inline={inline}>
      {can('folders.settle') && keepWords(versions).map(({ keep: version, label }) => (
        <button key={version} type="button" class="button ghost small" disabled={inline.busy} onClick={() => keep(version)}>{label}</button>
      ))}
    </Row>
  );
}

function FolderRows(props: { view: FolderView; reload: () => Promise<void> }) {
  const { view, reload } = props;
  const inline = useInline();
  const end = () => inline.ask({
    title: `Stop syncing ${view.name}?`, body: 'The files stay on every device.', yes: 'Stop syncing',
    run: () => rpc.call('folders.end', { folder: view.id }).then(reload),
  });
  return (<>
    <Row label={view.name} hint={folderHint(view)} reserve={2} inline={inline}>
      {can('folders.end') && <button type="button" class="button ghost small" onClick={end}>Stop syncing</button>}
    </Row>
    {view.conflicts.map((conflict) => <ConflictRow key={conflict.path} folder={view.id} conflict={conflict} reload={reload} />)}
    {view.conflictCount > view.conflicts.length && <Row label={moreConflicts(view.conflictCount - view.conflicts.length)} />}
  </>);
}

export function SyncedFolders() {
  const folders = useAsync(() => rpc.call('folders.list'));
  useEffect(() => {
    const timer = setInterval(() => { void rpc.call('folders.list').then(folders.set).catch(() => undefined); }, LOOK_MS);
    return () => clearInterval(timer);
  }, []);
  if (!folders.data?.length) return null;
  return (
    <Group title="Synced folders" id="settings-folders">
      {folders.data.map((view) => <FolderRows key={view.id} view={view} reload={folders.reload} />)}
    </Group>
  );
}
