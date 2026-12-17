// What a company on this PC offers in the profile menu's ⋯ beside it (20.11.2026 – owner: "ein Drei-Punkte-Menü ... neben
// der Firma ... wie Account-Einstellung"): the line under its name and the menu's rows – for the company open here its
// account pages (Company, Devices, Models & sign-ins: Settings pages that exist), then Export… and, for any (CEO
// 17.12.2026: no Leave or Delete by role), one "Delete from this device": it goes from this device only, others keep it.
// Owns: these rules. Never: calls the runtime, opens a page or asks the person (shell/ProfileMenu.tsx does).

import type { CompanyEntry } from '../../shared/model/companies.ts';

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The line under the name: the folder, "this one" or whether it runs, the role and the linked PCs. */
export function companyLine(entry: CompanyEntry, showFolder = true): string {
  const pcs = entry.linkedPcs?.length ?? 0;
  const state = entry.current ? 'this one' : entry.running === false ? 'not running' : '';
  return [showFolder ? entry.folder : undefined, state, entry.role === 'employee' ? 'employee' : '', pcs ? plural(pcs, 'linked PC') : ''].filter(Boolean).join(' · ');
}

/** One row of a company's ⋯ menu; `action` names what the caller does with it. */
export type CompanyAction = 'profile' | 'devices' | 'models' | 'export' | 'delete';
export interface CompanyRow { action: CompanyAction; label: string; description?: string; disabled?: boolean; danger?: boolean }

/**
 * A company's ⋯ menu: the open one's account pages first (its Settings live in this window), Export… where a folder can be
 * picked (another company exports itself while it runs), then "Delete from this device" – off for the only company on this PC.
 */
export function companyMenu(entry: CompanyEntry, options: { only: boolean; canExport: boolean }): CompanyRow[] {
  const rows: CompanyRow[] = entry.current ? [
    { action: 'profile', label: 'Company', description: 'Company name and settings' },
    { action: 'devices', label: 'Devices', description: 'This PC, linked PCs and phones' },
    { action: 'models', label: 'Models & sign-ins', description: 'The plans and keys the agents use' },
  ] : [];
  if (options.canExport) rows.push({ action: 'export', label: 'Export…', description: 'A copy to open in Autark elsewhere', disabled: !entry.current && entry.running === false });
  rows.push({ action: 'delete', label: 'Delete from this device', description: options.only ? 'The only company on this PC' : 'Other devices keep it', disabled: options.only, danger: true });
  return rows;
}
