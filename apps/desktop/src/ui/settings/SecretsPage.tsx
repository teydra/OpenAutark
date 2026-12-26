// Settings › Secrets: the catalog like a skill list (owner 29.10.2026): every stored secret, login and card grouped by route
// with its name, purpose and kind – the same entries as the route files <data>/secrets/<route>.md – plus an entry of a file
// without a stored value ("Value missing"). Owner 04.11.2026 (no pop-up): above the list one fixed slot (SecretRows.tsx) –
// Name | Value rows, a pasted .env split into rows, a chosen or dropped file (a browser's or password manager's export, a
// .env, a JSON) – where 'Login, card or fields…' and a row's Edit open SecretForm in place of the rows; the route follows
// from the entry, and the AI and the files can name another. Delete asks first, in its row (16.12.2026: no dialog). Agents add their own (secrets.save) and
// the chat's Plus › Secret too. A secret the app keeps for itself (createdBy SYSTEM_ID) is not listed. Secure owner devices may also edit/remove; export is separate.
// Owner 04.11.2026 (select, export, see the email): on the PC a box in each row's label selects it – all are selected
// until deselected (secret-catalog.ts) – and the group's head holds All, None, the count, Export (one CSV file, its path
// in one row above the list) and Delete (asks once, in that row); a login shows its username where a value would be, a card its last digits.
// Owns: the list UI. Never: displays or logs a value.

import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { SecretInfo } from '../../shared/model/security.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Button } from '../lib/ui.tsx';
import { Group, Row, useAsync, useInline, useLive } from './controls.tsx';
import { secretGroupList, secretList } from './settings-lists.ts';
import type { SecretTarget } from './SecretForm.tsx';
import {
  catalogEntries, deleteEntries, deleteQuestion, entryLine, exportIds, exportNote, isSelected, noneSelected, routeLabel, selectedEntries, shownHint, toggled,
  usedByApp, type CatalogEntry,
} from './secret-catalog.ts';
import { deleteGroupText, fieldsOf } from './secret-groups.ts';
import { SecretBand } from './SecretRows.tsx';

const MASK = '••••••••';

/** What the form works on for one entry. */
function targetOf(entry: CatalogEntry, secrets: readonly SecretInfo[]): SecretTarget {
  if (entry.type === 'single') return { type: 'single', info: entry.info };
  if (entry.type === 'group') return { type: 'group', group: entry.group, fields: fieldsOf(entry.group, secrets) };
  return { type: 'missing', file: entry.file };
}

/** One entry: its masked value, Edit, and Delete, which asks in the row (useInline). */
function EntryRow(props: {
  entry: CatalogEntry; label: ComponentChildren; hint: string | undefined; secrets: readonly SecretInfo[]; canDelete: boolean; onEdit: () => void; onDeleted: () => void;
}) {
  const { entry, hint } = props;
  const inline = useInline();
  const remove = () => inline.ask({
    title: `Delete ${entry.name}?`, yes: 'Delete',
    body: entry.type === 'single' && entry.info.kind === 'app-key' ? 'The agent it belongs to gets a new key the next time it needs one, and starts there anew.'
      : usedByApp(entry) ? 'The app itself works with it (an account, a bridge or a calendar) – that stops until a new one is saved.'
      : entry.type === 'missing' ? 'Its file is deleted.' : entry.type === 'group' ? deleteGroupText(fieldsOf(entry.group, props.secrets).length) : 'Agents using it lose access.',
    run: async () => { await rpc.call(entry.type === 'group' ? 'secrets.deleteGroup' : 'secrets.delete', { id: entry.id }); props.onDeleted(); },
  });
  return (
    <Row class="secret-entry" label={props.label} hint={entryLine(entry)} reserve inline={inline}>
      <div class="set-inline">
        {entry.type !== 'missing' && <span class="masked" title={hint} aria-label={hint ? undefined : 'Hidden value'}>{hint ?? MASK}</span>}
        {props.canDelete && can(entry.type === 'group' ? 'secrets.saveGroup' : 'secrets.save') && <button type="button" class="button ghost small" aria-label={`Edit ${entry.name}`} onClick={props.onEdit}>Edit</button>}
        {props.canDelete && <button type="button" class="button ghost small danger" aria-label={`Delete ${entry.name}`} onClick={remove}>Delete</button>}
      </div>
    </Row>
  );
}

export function SecretsPage() {
  const list = useLive(secretList); // the lists the settings search reads too (settings-lists.ts): read again on 'secrets.changed'
  const groups = useLive(secretGroupList);
  const folder = useAsync(async () => (can('secrets.folder') ? rpc.call('secrets.folder') : { missing: [], notices: [] }), []);
  const [editing, setEditing] = useState<CatalogEntry | 'new' | undefined>(undefined);
  const [deselected, setDeselected] = useState<ReadonlySet<string>>(() => new Set());
  const bulk = useInline(); // Export and Delete of the selection: their question, error or result in one row above the list
  const reload = () => { void list.reload(); void groups.reload(); void folder.reload(); };
  useEffect(() => rpc.on('secrets.changed', () => void folder.reload()), [folder.reload]);
  const secrets = list.data ?? [];
  const entries = catalogEntries(secrets, groups.data ?? [], folder.data?.missing ?? []);
  const notices = new Map((folder.data?.notices ?? []).map((notice) => [notice.id, notice.text]));
  // shown once all three have answered: rows arriving later would be inserted between the others
  const ready = [list, groups, folder].every((state) => state.data !== undefined || state.error !== null);
  const canDelete = can('secrets.delete') && can('secrets.deleteGroup');
  const canExport = can('secrets.export');
  const selectable = canDelete || canExport;
  const selected = selectedEntries(entries, deselected);
  const exportable = exportIds(selected);
  const exportSelected = () => {
    if (bulk.busy || !exportable.length) return;
    void bulk.run(async () => {
      const note = exportNote(await rpc.call('secrets.export', { ids: exportable }));
      bulk.say(`${note.title}: ${note.body}`);
    });
  };
  const removeSelected = () => {
    if (bulk.busy || !selected.length) return;
    bulk.ask({
      ...deleteQuestion(selected.length), yes: 'Delete',
      run: async () => {
        const { deleted, failure } = await deleteEntries(selected, (method, id) => rpc.call(method, { id }), errorText);
        reload();
        if (failure) throw new Error(`${deleted} deleted – the others could not be deleted: ${failure}`);
      },
    });
  };
  const actions = selectable && (
    <>
      <button type="button" class="button ghost small" disabled={!entries.length} onClick={() => setDeselected(new Set())}>All</button>
      <button type="button" class="button ghost small" disabled={!entries.length} onClick={() => setDeselected(noneSelected(entries))}>None</button>
      <span class="secret-selected">{selected.length} selected</span>
      {canExport && <Button variant="ghost" class="small" disabled={!exportable.length || bulk.busy} onClick={exportSelected}>Export</Button>}
      {canDelete && <Button variant="ghost" class="small danger" disabled={!selected.length || bulk.busy} onClick={removeSelected}>Delete</Button>}
    </>
  );
  const catalog = (
    <>
      {(bulk.asking || bulk.error || bulk.done || bulk.busy) && <Row label={`${selected.length} selected`} inline={bulk} reserve={2} />}
      {list.error && <Row label="Unavailable" hint={list.error} />}
      {!ready && <Row class="secret-entry" label="" reserve />}
      {ready && !entries.length && !list.error && <Row label="No secrets stored" reserve />}
      {ready && entries.map((entry, index) => {
        const hint = shownHint(entry, secrets);
        const label = selectable
          ? (
            <label class="secret-pick">
              <input type="checkbox" checked={isSelected(entry, deselected)} aria-label={`Select ${entry.name}`} onChange={() => setDeselected((now) => toggled(now, entry.id))} />
              <span>{entry.name}</span>
            </label>
          )
          : entry.name;
        return [
          index === 0 || entries[index - 1].route !== entry.route
            ? <div key={`route:${entry.route}`} class="secret-route" role="heading" aria-level={4}>
              <span>{routeLabel(entry.route)}</span>
              {notices.has(entry.route) && <span class="secret-route-notice">{notices.get(entry.route)}</span>}
            </div>
            : null,
          <EntryRow key={entry.id} entry={entry} label={label} hint={hint} secrets={secrets} canDelete={canDelete} onEdit={() => setEditing(entry)} onDeleted={reload} />,
        ];
      })}
    </>
  );
  const form = editing === undefined ? undefined : editing === 'new' ? { key: 'new' } : { key: editing.id, target: targetOf(editing, secrets) };
  return (
    <Group title="Secrets" actions={actions || undefined} hint="Grouped by route. Agents add their own and use each by its handle; values stay encrypted and are never shown.">
      {can('secrets.save')
        ? <SecretBand form={form} onForm={(open) => setEditing(open ? 'new' : undefined)} onSaved={reload}>{catalog}</SecretBand>
        : catalog}
    </Group>
  );
}
