// The company's name and logo (profile.company, profile.logoFileId), as rows and as their own panel: the profile menu's ⋯
// beside the open company opens it on the PC and the phone (Stanislaus 27.12.2026: not needed in Settings), and the head of
// Settings only where the profile menu has no company list (a phone's browser). The same rights everywhere: a change needs
// canEditOwnerSettings, a new picture file access too (own-profile.tsx PictureRow).
// Owns: these two rows and their panel. Never: a right or a way of saving of its own.

import { CompanyLogo } from '../lib/avatar.tsx';
import { Panel } from '../lib/panel.tsx';
import { settings, updateSettings } from '../lib/store.ts';
import { act, Row, TextField } from './controls.tsx';
import { PictureRow } from './own-profile.tsx';
import { companyList } from './settings-lists.ts';
import { platform } from '../lib/platform.ts';

function CompanyFields() {
  const company = settings.value?.profile.company?.trim() ?? '';
  const rename = (name: string) => {
    if (!name.trim()) return;
    void act(async () => {
      await updateSettings({ profile: { company: name.trim() } });
      if (platform === 'desktop') companyList.reload(); // the profile menu shows the new name
    }, 'Could not save');
  };
  return (
    <>
      <Row label="Company name"><TextField label="Company name" value={company} onCommit={rename} /></Row>
      <PictureRow label="Company logo" field="logoFileId" face={<CompanyLogo size={36} />} />
    </>
  );
}

export function CompanyPanel(props: { open: boolean; onClose: () => void }) {
  return <Panel open={props.open} onClose={props.onClose} title="Company"><CompanyFields /></Panel>;
}
