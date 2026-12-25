// Settings skills and memory. A skill row opens its SKILL.md in the file tab where the session reads files (the PC), else
// that copy's text read-only (SkillView, skills.open by id – the phone); memory folders and deletion stay on the PC's
// capabilities. What it reads comes again after every reconnect (useAsync, lib/use-load.ts). Last, the company's
// "Share in the public library" switch (17.12.2026, moved from Security: the library is per company).
// Owns: rows and the viewed copy. Never: resolves a skill by name for viewing.

import { useEffect, useState } from 'preact/hooks';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import { rpc } from '../lib/rpc.ts';
import { can, canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { agentName, agents, settings, updateSettings } from '../lib/store.ts';
import { Spinner } from '../lib/ui.tsx';
import { skillTitle } from '../team/agent-core-model.ts';
import { openFileTab, openWithSystem, pathMenu } from '../workspace/file-tabs.ts';
import { useLoad } from '../lib/use-load.ts';
import { act, Group, InlineForm, Note, Row, Toggle, useAsync, useInline } from './controls.tsx';
import { MemoryTree } from './MemoryTree.tsx';
import { joined, openInTab } from './open-file.ts';
import { skillRoute, skillRows } from './skill-route.ts';
import { ModesGroup, NewSkillForm } from './skills-extra.tsx';
import { SkillView } from './SkillView.tsx';

const isManager = (agentId: string): boolean => agents.value.some((agent) => agent.managerId === agentId);

/** One skill; where the session may read files a click opens its SKILL.md in the file tab. */
function SkillRow(props: { skill: SkillInfo; open: boolean; onView?: () => void; deletable: boolean; onDeleted: () => void }) {
  const { skill, open } = props;
  const inline = useInline();
  const file = joined(skill.path, 'SKILL.md');
  const hint = `${skillRoute(skill, agentName, isManager)} · ${skill.description}`;
  const remove = () => inline.ask({
    title: `Delete ${skillTitle(skill.name)}?`, body: 'Its folder is deleted.', yes: 'Delete',
    run: async () => { await rpc.call('skills.delete', { name: skill.name }); props.onDeleted(); },
  });
  const menu = () => [...pathMenu(file), { items: [{ label: 'Open folder', onSelect: () => openWithSystem(skill.path) }] }, ...(props.deletable ? [{ items: [{ label: 'Delete', danger: true, onSelect: remove }] }] : [])];
  const opens = open || props.onView ? () => props.onView ? props.onView() : openFileTab(file) : undefined;
  return <Row label={skillTitle(skill.name)} hint={hint} reserve={2} title={file} inline={inline} {...(open ? { menu } : {})} {...(opens ? { onOpen: opens } : {})} />;
}

/** Sharing in the public library (settings.library.publish, on by default – owner 06.11.2026), the same choice as the first run's tick; off ends only the sharing, the agents still search and read the library. */
function LibraryGroup(props: { share: boolean; locked: boolean; lockNote: string }) {
  const [pending, setPending] = useState<boolean | null>(null);
  const shown = pending ?? props.share;
  const change = (to: boolean) => {
    if (pending !== null || to === props.share) return;
    setPending(to);
    void act(() => updateSettings({ library: { publish: to } }), 'Could not change the sharing').finally(() => setPending(null));
  };
  return (
    <Group title="Public library" hint="Skills and notes your agents find worth sharing go to the public library on GitHub for everyone (public, CC0)">
      <Row label="Share in the public library" hint={props.locked ? props.lockNote : 'Each text is checked for secrets, paths, e-mail addresses and internal names first; what fails a check stays here. Off: nothing is shared, the agents still read the library.'}>
        {props.locked ? <Note>{props.share ? 'On' : 'Off'}</Note> : <Toggle label="Share in the public library" checked={shown} onChange={change} />}
      </Row>
    </Group>
  );
}

export function SkillsPage() {
  const open = can('files.readPath');
  // Without the file tab (the phone) a row shows that copy's text read-only.
  const viewer = !open && can('skills.open');
  const [selected, setSelected] = useState<SkillInfo>();
  const [adding, setAdding] = useState(false);
  const list = useAsync(() => rpc.call('skills.list', { every: open || viewer }), [open, viewer]);
  const [memory, setMemory] = useState('');
  useLoad(() => { if (open) void rpc.call('system.root').then((root) => setMemory(joined(root.path, 'memory'))).catch(() => undefined); }, [open]);
  useEffect(() => rpc.on('skills.changed', () => void list.reload()), [list.reload]);
  const skills = skillRows(list.data ?? []);
  // skills.delete goes by name: offered only where the name means this one copy; ~/.claude and ~/.codex skills are read-only here (skills/service.ts)
  const deletable = (skill: SkillInfo) => open && skill.source !== 'builtin' && !/[\\/]\.(?:claude|codex)[\\/]skills[\\/]/.test(skill.path) && can('skills.delete') && skills.filter((entry) => entry.name === skill.name).length === 1;
  return (
    <>
      {open && (
        <Group title="Memory" id="settings-memory" hint="What the company, its branches and each agent know, one Markdown file per entry"
          actions={<button type="button" class="button ghost small" onClick={() => void openInTab('memory')}>Open folder</button>}>
          {memory && <MemoryTree root={memory} />}
        </Group>
      )}
      <Group title="Skills" id="settings-skills" hint={skills.length ? `${skills.length} skills` : undefined}
        actions={<>{can('skills.save') && !adding && <button type="button" class="button ghost small" onClick={() => setAdding(true)}>New skill</button>}{open && <button type="button" class="button ghost small" onClick={() => void openInTab('skills', 'workspace')}>Open folder</button>}</>}>
        {selected && <SkillView key={selected.id} skill={selected} onClose={() => setSelected(undefined)} />}
        <InlineForm open={adding} onClose={() => setAdding(false)} title="New skill"><NewSkillForm onClose={() => setAdding(false)} onCreated={() => void list.reload()} /></InlineForm>
        {list.error && <Row label="Unavailable" hint={list.error} reserve />}
        {list.loading && !list.data && !list.error && <Row label={<Note><Spinner inline /></Note>} reserve />}
        {skills.map((skill) => <SkillRow key={skill.path} skill={skill} open={open} onView={viewer && skill.id ? () => setSelected(skill) : undefined} deletable={deletable(skill)} onDeleted={() => void list.reload()} />)}
      </Group>
      {can('modes.list') && <ModesGroup />}
      <LibraryGroup share={settings.value?.library?.publish !== false} locked={!canEditOwnerSettings()} lockNote={settingsLockNote()} />
    </>
  );
}
