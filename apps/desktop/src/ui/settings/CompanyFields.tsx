// The company's name and logo (profile.company, profile.logoFileId), as rows and as their own panel: the profile menu's ⋯
// beside the open company opens it on the PC and the phone (Stanislaus 27.12.2026: not needed in Settings), and the head of
// Settings only where the profile menu has no company list (a phone's browser). The same rights everywhere: a change needs
// canEditOwnerSettings, a new picture file access too (own-profile.tsx PictureRow).
// Owns: these two rows, whether agents make their own portrait, entry for new meetings and their panel. Never: a right or a way of saving of its own.

import { effect, signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import type { MeetingAccess } from '../../shared/model/meeting.ts';
import type { RoomEntry } from '../../shared/model/room-topics.ts';
import { roomDefaults } from '../../shared/model/room-defaults.ts';
import { CompanyLogo } from '../lib/avatar.tsx';
import { Panel } from '../lib/panel.tsx';
import { rpc } from '../lib/rpc.ts';
import { canEditOwnerSettings, session } from '../lib/session.ts';
import { loadSystemInfo, settings, systemInfo, updateSettings } from '../lib/store.ts';
import { useLoad } from '../lib/use-load.ts';
import { act, Group, Row, Select, TextField, Toggle } from './controls.tsx';
import { PictureRow } from './own-profile.tsx';
import { companyList } from './settings-lists.ts';
import { platform } from '../lib/platform.ts';

/** A join or removal need not change the name or logo. A burst of list changes asks once more after the current read. */
export function useCompanyEditor(active = true) {
  const owner = active && canEditOwnerSettings(), here = session.value;
  const [checked, setChecked] = useState<typeof here | undefined>(undefined);
  useLoad(() => {
    if (!owner) { setChecked(undefined); return; }
    let live = true, asking = false, again = false;
    const read = async () => {
      if (asking) { again = true; return; }
      asking = true;
      do {
        again = false;
        await loadSystemInfo(() => {
          if (!live || again || session.peek() !== here) return false;
          setChecked(here); // a cached answer from before opening Settings need not know about the join
          return true;
        });
      } while (live && again);
      asking = false;
    };
    const list = rpc.on('numbers.changed', read);
    const device = rpc.on('device.upserted', read);
    void read();
    return () => { live = false; list(); device(); };
  }, [owner, here]);
  return owner && checked === here ? editing.value : null;
}

// A blur or upload can outlive Settings. Keep each choice for this stay on this PC, not for one mount
// of the header. Joining a company ends that stay even if the same person later leaves it again.
export interface Editor { here: typeof session.value; deviceId: string; dataDir: string; name: number; picture: number; company: number; restricted: number; portraits: number }
const editing = signal<Editor | null>(null);
effect(() => {
  const here = session.value, info = systemInfo.value;
  if (!canEditOwnerSettings() || !info || info.seat) { editing.value = null; return; }
  const before = editing.peek();
  if (before && before.here === here && before.deviceId === info.deviceId && before.dataDir === info.dataDir) return;
  editing.value = { here, deviceId: info.deviceId, dataDir: info.dataDir, name: 0, picture: 0, company: 0, restricted: 0, portraits: 0 };
});

/** The PC can know of a join before its event reaches the window. Ask again before uploading and before saving. */
function begin(editor: Editor, field: 'name' | 'picture' | 'portraits' | MeetingAccess) {
  const choice = ++editor[field];
  const current = () => editing.peek() === editor && editor[field] === choice;
  return async () => {
    if (!current()) return false;
    const now = await rpc.call('system.info');
    return current() && !now.seat && now.deviceId === editor.deviceId && now.dataDir === editor.dataDir;
  };
}

function MeetingEntry({ editor }: { editor: Editor }) {
  const entry = roomDefaults(settings.value?.calls?.roomDefaults);
  const save = (access: MeetingAccess, value: RoomEntry) => {
    const maySave = begin(editor, access);
    void act(async () => {
      if (await maySave()) await updateSettings({ calls: { roomDefaults: { [access]: value } } });
    }, 'Could not save');
  };
  const choice = (access: MeetingAccess, label: string) => (
    <Row label={label}>
      <Select<RoomEntry> label={label} value={entry[access]} options={[{ value: 'ask', label: 'Ask to enter' }, { value: 'open', label: 'Join directly' }]}
        onChange={(value) => save(access, value)} />
    </Row>
  );
  return (
    <Group title="Entry for new meetings" hint="Applies to everyone in this company. Moving a private meeting to Company also uses the company setting unless someone chose Entry for that meeting.">
      {choice('restricted', 'Private meetings')}
      {choice('company', 'Company meetings')}
    </Group>
  );
}

function Portraits({ editor }: { editor: Editor }) {
  const save = (on: boolean) => {
    const maySave = begin(editor, 'portraits');
    void act(async () => {
      if (await maySave()) await updateSettings({ profile: { agentPortraits: on } });
    }, 'Could not save');
  };
  return (
    <Row label="Agents make their own portrait" hint="Off: agents keep their initials, new ones too. Pictures they have stay.">
      <Toggle label="Agents make their own portrait" checked={settings.value?.profile.agentPortraits !== false} onChange={save} />
    </Row>
  );
}

function CompanyFields({ editor }: { editor: Editor }) {
  const company = settings.value?.profile.company?.trim() ?? '';
  const rename = (name: string) => {
    if (!name.trim()) return;
    const maySave = begin(editor, 'name');
    void act(async () => {
      if (!await maySave()) return;
      await updateSettings({ profile: { company: name.trim() } });
      if (platform === 'desktop') companyList.reload(); // the profile menu shows the new name
    }, 'Could not save');
  };
  return (
    <>
      <Row label="Company name"><TextField label="Company name" value={company} onCommit={rename} /></Row>
      <PictureRow label="Company logo" field="logoFileId" face={<CompanyLogo size={36} />} begin={() => begin(editor, 'picture')} />
      <Portraits editor={editor} />
      <MeetingEntry editor={editor} />
    </>
  );
}

export function CompanyPanel(props: { editor: Editor; open: boolean; onClose: () => void }) {
  return <Panel open={props.open} onClose={props.onClose} title="Company"><CompanyFields editor={props.editor} /></Panel>;
}
