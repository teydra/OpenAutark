// The company at the very top of Settings (CEO 17.12.2026: the logo with the name beside it, not a row of its own): a click
// on the logo shows it larger, the pencil edits the name and the logo (profile.company, profile.logoFileId) in a panel.
// SettingsNav shows it above the three groups – in the PC's sidebar and on the phone's settings list.
// A PC that takes the company's card (devices/company-card.ts) shows it without the pencil, also on its owner's phone.
// Owns: this header and its two panels. Never: the upload itself (ProfilePage.tsx PictureRow).

import { effect, signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { CompanyLogo } from '../lib/avatar.tsx';
import { Panel } from '../lib/panel.tsx';
import { rpc } from '../lib/rpc.ts';
import { canEditOwnerSettings, session } from '../lib/session.ts';
import { loadSystemInfo, settings, systemInfo, updateSettings } from '../lib/store.ts';
import { IconButton } from '../lib/ui.tsx';
import { useLoad } from '../lib/use-load.ts';
import { act, Row, TextField } from './controls.tsx';
import { PictureRow } from './ProfilePage.tsx';

/** A join or removal need not change the name or logo. A burst of list changes asks once more after the current read. */
function useCompanyEdit() {
  const owner = canEditOwnerSettings(), here = session.value;
  const [checked, setChecked] = useState<typeof here | undefined>(undefined);
  useLoad(() => {
    if (!owner) return;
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
  return owner && checked === here;
}

// A blur or upload can outlive Settings. Keep the two choices for this stay on this PC, not for one mount
// of the header. Joining a company ends that stay even if the same person later leaves it again.
interface Editor { here: typeof session.value; deviceId: string; dataDir: string; name: number; picture: number }
const editing = signal<Editor | null>(null);
effect(() => {
  const here = session.value, info = systemInfo.value;
  if (!canEditOwnerSettings() || !info || info.seat) { editing.value = null; return; }
  const before = editing.peek();
  if (before && before.here === here && before.deviceId === info.deviceId && before.dataDir === info.dataDir) return;
  editing.value = { here, deviceId: info.deviceId, dataDir: info.dataDir, name: 0, picture: 0 };
});

/** The PC can know of a join before its event reaches the window. Ask again before uploading and before saving. */
function begin(editor: Editor, field: 'name' | 'picture') {
  const choice = ++editor[field];
  const current = () => editing.peek() === editor && editor[field] === choice;
  return async () => {
    if (!current()) return false;
    const now = await rpc.call('system.info');
    return current() && !now.seat && now.deviceId === editor.deviceId && now.dataDir === editor.dataDir;
  };
}

export function CompanyHead() {
  const [open, setOpen] = useState<'logo' | Editor | null>(null);
  const company = settings.value?.profile.company?.trim() ?? '';
  const close = () => setOpen(null);
  const editor = useCompanyEdit() ? editing.value : null;
  const rename = (name: string) => {
    if (!editor || !name.trim()) return;
    const maySave = begin(editor, 'name');
    void act(async () => { if (await maySave()) await updateSettings({ profile: { company: name.trim() } }); }, 'Could not save');
  };
  return (
    <div class="settings-company">
      <button type="button" class="settings-company-logo" aria-label="Show the company logo" onClick={() => setOpen('logo')}><CompanyLogo size={32} /></button>
      <span class="settings-company-name">{company || 'Company'}</span>
      {editor && <IconButton icon="pencil-simple" label="Edit the company name and logo" size="small" onClick={() => setOpen(editor)} />}
      <Panel open={open === 'logo'} onClose={close} title={company || 'Company'}>
        <div class="settings-company-large"><CompanyLogo size={192} /></div>
      </Panel>
      {editor && <Panel open={open === editor} onClose={close} title="Company">
        <Row label="Company name"><TextField label="Company name" value={company} onCommit={rename} /></Row>
        <PictureRow label="Company logo" field="logoFileId" face={<CompanyLogo size={36} />}
          begin={() => begin(editor, 'picture')} />
      </Panel>}
    </div>
  );
}
