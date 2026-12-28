// The company at the very top of Settings (CEO 17.12.2026: the logo with the name beside it, not a row of its own): a click
// on the logo shows it larger. Its name and logo are changed in the profile menu's ⋯ (Stanislaus 27.12.2026); where that
// menu has no company list (a phone's browser), a pencil here opens the same panel (CompanyFields.tsx).
// SettingsNav shows it above the three groups – in the PC's sidebar and on the phone's settings list.
// Owns: this header and the large logo. Never: the rows that change the company.

import { useState } from 'preact/hooks';
import { CompanyLogo } from '../lib/avatar.tsx';
import { Panel } from '../lib/panel.tsx';
import { platform } from '../lib/platform.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { IconButton } from '../lib/ui.tsx';
import { inNativeApp } from '../pwa/native.ts';
import { phoneCompanies } from '../pwa/phone-companies.ts';
import { CompanyPanel, useCompanyEditor, type Editor } from './CompanyFields.tsx';
import { companyList } from './settings-lists.ts';

export function CompanyHead() {
  const [open, setOpen] = useState<'logo' | Editor | null>(null);
  const company = settings.value?.profile.company?.trim() ?? '';
  const close = () => setOpen(null);
  companyList.use(platform === 'desktop');
  const inMenu = (inNativeApp() ? phoneCompanies.value : companyList.items.value).some((row) => row.current);
  const waiting = platform === 'desktop' && can('companies.list') && !companyList.loaded.value && !companyList.error.value;
  const editor = useCompanyEditor(!inMenu && !waiting);
  return (
    <div class="settings-company">
      <button type="button" class="settings-company-logo" aria-label="Show the company logo" onClick={() => setOpen('logo')}><CompanyLogo size={32} /></button>
      <span class="settings-company-name">{company || 'Company'}</span>
      {editor && <IconButton icon="pencil-simple" label="Edit the company name and logo" size="small" onClick={() => setOpen(editor)} />}
      <Panel open={open === 'logo'} onClose={close} title={company || 'Company'}>
        <div class="settings-company-large"><CompanyLogo size={192} /></div>
      </Panel>
      {editor && <CompanyPanel editor={editor} open={open === editor} onClose={close} />}
    </div>
  );
}
