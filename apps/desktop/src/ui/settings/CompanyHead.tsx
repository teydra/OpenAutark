// The company at the very top of Settings (CEO 17.12.2026: the logo with the name beside it, not a row of its own): a click
// on the logo shows it larger, the pencil edits the name and the logo (profile.company, profile.logoFileId) in a panel.
// SettingsNav shows it above the three groups – in the PC's sidebar and on the phone's settings list.
// A PC that takes the company's card (devices/company-card.ts) shows it without the pencil, also on its owner's phone.
// Owns: this header and its two panels. Never: the upload itself (ProfilePage.tsx PictureRow).

import { useLayoutEffect, useMemo, useState } from 'preact/hooks';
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

/** A draft belongs to this one stay on this PC. Leaving a company later does not bring it or a pending upload back. */
interface Editor { active: boolean; picture: number }

export function CompanyHead() {
  const [open, setOpen] = useState<'logo' | Editor | null>(null);
  const company = settings.value?.profile.company?.trim() ?? '';
  const close = () => setOpen(null);
  const owner = useCompanyEdit();
  const here = session.value, info = systemInfo.value;
  const editable = owner && !!info && !info.seat;
  const editor = useMemo<Editor | null>(() => editable ? { active: true, picture: 0 } : null, [editable, here, info?.deviceId, info?.dataDir]);
  useLayoutEffect(() => () => { if (editor) editor.active = false; }, [editor]);

  // A blur or upload can beat the event's answer. Ask the PC now, and keep only the latest picture choice.
  const maySave = async (picture?: number) => {
    if (!editor?.active || !info) return false;
    const now = await rpc.call('system.info');
    const shown = systemInfo.peek();
    return editor.active && session.peek() === here && canEditOwnerSettings()
      && !now.seat && now.deviceId === info.deviceId && now.dataDir === info.dataDir
      && !!shown && shown.deviceId === info.deviceId && shown.dataDir === info.dataDir && !shown.seat
      && (picture === undefined || picture === editor.picture);
  };
  const rename = (name: string) => {
    if (name.trim()) void act(async () => { if (await maySave()) await updateSettings({ profile: { company: name.trim() } }); }, 'Could not save');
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
          begin={() => { const choice = ++editor.picture; return () => maySave(choice); }} />
      </Panel>}
    </div>
  );
}
