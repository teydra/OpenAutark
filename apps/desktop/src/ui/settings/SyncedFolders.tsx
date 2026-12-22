// "Synced folders" on Settings › Devices (CEO 19.12.2026), there once the AI has set one up (the folders.sync tool). A folder is
// its name with one line on whether all is up to date, then a row per device: where it lies there and how it stands. Under them a
// row per file that changed on two devices while they were apart – the person keeps one version or both – and per file that
// cannot travel from here or cannot come, with its reason. Stop syncing leaves the files on every device.
// Owns: this group. Never: sets a folder up, or decides anything by itself.

import { useEffect } from 'preact/hooks';
import type { FolderConflict, FolderMember, FolderView } from '../../shared/model/folders.ts';
import { fileSize, listTime } from '../lib/format.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { folderHint, keepWords, memberNote, memberState, moreConflicts, versionsHint } from './connect-text.ts';
import { Group, Row, useAsync, useInline } from './controls.tsx';

/** How often the open page looks again: files arrive and conflicts are settled on other devices too. */
const LOOK_MS = 5000;
/** Files that cannot travel, named one by one. */
const NAMED = 5;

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

/** One device's copy: its name with the dot, its path, and on the right how it stands. */
function MemberRow(props: { member: FolderMember; named: FolderView['problems'] }) {
  const { member, named } = props;
  const { dot, text } = memberState(member);
  const note = memberNote(member, named);
  return (
    <Row class="folder-device" label={<><span class={`dot ${dot}`} aria-hidden="true" /> {member.name}</>}
      hint={<><span class="folder-path">{member.path}</span>{note && <span class="folder-note">{note}</span>}</>}>
      <span class="folder-state">{text}</span>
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
  return (
    <div class="folder-block">
      <Row class="folder-head" label={view.name} hint={folderHint(view)} inline={inline}>
        {can('folders.end') && <button type="button" class="button ghost small" onClick={end}>Stop syncing</button>}
      </Row>
      {view.members.map((member) => <MemberRow key={member.id} member={member} named={view.problems.slice(0, NAMED)} />)}
      {view.conflicts.map((conflict) => <ConflictRow key={conflict.path} folder={view.id} conflict={conflict} reload={reload} />)}
      {view.conflictCount > view.conflicts.length && <Row label={moreConflicts(view.conflictCount - view.conflicts.length)} />}
      {view.problems.slice(0, NAMED).map(({ path, why }) => <Row key={path} label={path} hint={`Not synced: ${why}`} />)}
      {view.problems.length > NAMED && <Row label={`${view.problems.length - NAMED} more are not synced from here`} />}
    </div>
  );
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
