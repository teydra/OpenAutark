// The company at the very top of Settings (CEO 17.12.2026: the logo with the name beside it, not a row of its own): a click
// on the logo shows it larger, the pencil edits the name and the logo (profile.company, profile.logoFileId) in a panel.
// SettingsNav shows it above the three groups – in the PC's sidebar and on the phone's settings list.
// Owns: this header and its two panels. Never: the upload itself (ProfilePage.tsx PictureRow).

import { useState } from 'preact/hooks';
import { CompanyLogo } from '../lib/avatar.tsx';
import { Panel } from '../lib/panel.tsx';
import { canEditOwnerSettings } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { IconButton } from '../lib/ui.tsx';
import { act, Row, TextField } from './controls.tsx';
import { PictureRow } from './ProfilePage.tsx';

export function CompanyHead() {
  const [open, setOpen] = useState<'logo' | 'edit' | null>(null);
  const company = settings.value?.profile.company?.trim() ?? '';
  const close = () => setOpen(null);
  const rename = (name: string) => { if (name.trim()) void act(() => updateSettings({ profile: { company: name.trim() } }), 'Could not save'); };
  return (
    <div class="settings-company">
      <button type="button" class="settings-company-logo" aria-label="Show the company logo" onClick={() => setOpen('logo')}><CompanyLogo size={32} /></button>
      <span class="settings-company-name">{company || 'Company'}</span>
      {canEditOwnerSettings() && <IconButton icon="pencil-simple" label="Edit the company name and logo" size="small" onClick={() => setOpen('edit')} />}
      <Panel open={open === 'logo'} onClose={close} title={company || 'Company'}>
        <div class="settings-company-large"><CompanyLogo size={192} /></div>
      </Panel>
      <Panel open={open === 'edit'} onClose={close} title="Company">
        <Row label="Company name"><TextField label="Company name" value={company} onCommit={rename} /></Row>
        <PictureRow label="Company logo" field="logoFileId" face={<CompanyLogo size={36} />} />
      </Panel>
    </div>
  );
}
