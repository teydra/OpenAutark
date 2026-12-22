// What a company on this PC offers in the profile menu's ⋯ beside it (20.11.2026 – owner: "ein Drei-Punkte-Menü ... neben
// der Firma ... wie Account-Einstellung"): the line under its name and the menu's rows – for the company open here its
// account pages (Company, Devices, Models & sign-ins: Settings pages that exist), then Export… and, for any (CEO
// 17.12.2026: no Leave or Delete by role), one "Delete…". Stanislaus 21.12.2026: it asks one question – only this device
// (others keep it) or all my devices (the person leaves: every PC and phone of theirs deletes it, one that is off when it
// next connects; runtime/company/leaving.ts) – and says plainly what each means; the phone's company list asks the same.
// Owns: these rules and texts. Never: calls the runtime, opens a page or asks the person (shell/ProfileMenu.tsx does).

import type { CompanyEntry } from '../../shared/model/companies.ts';

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The line under the name: "this one" or whether it runs, the role and the linked PCs – never the folder (CEO 21.12.2026). */
export function companyLine(entry: CompanyEntry): string {
  const pcs = entry.linkedPcs?.length ?? 0;
  const state = entry.current ? 'this one' : entry.running === false ? 'not running' : '';
  return [state, entry.role === 'employee' ? 'employee' : '', pcs ? plural(pcs, 'linked PC') : ''].filter(Boolean).join(' · ');
}

/** One row of a company's ⋯ menu; `action` names what the caller does with it. */
export type CompanyAction = 'profile' | 'devices' | 'models' | 'export' | 'delete';
export interface CompanyRow { action: CompanyAction; label: string; description?: string; disabled?: boolean; danger?: boolean }

/**
 * A company's ⋯ menu: the open one's account pages first (its Settings live in this window), Export… where a folder can be
 * picked (another company exports itself while it runs), then "Delete…" – off for the only company on this PC.
 */
export function companyMenu(entry: CompanyEntry, options: { only: boolean; canExport: boolean }): CompanyRow[] {
  const rows: CompanyRow[] = entry.current ? [
    { action: 'profile', label: 'Company', description: 'Company name and settings' },
    { action: 'devices', label: 'Devices', description: 'This PC, linked PCs and phones' },
    { action: 'models', label: 'Models & sign-ins', description: 'The plans and keys the agents use' },
  ] : [];
  if (options.canExport) rows.push({ action: 'export', label: 'Export…', description: 'A copy to open in Autark elsewhere', disabled: !entry.current && entry.running === false });
  rows.push({ action: 'delete', label: 'Delete…', description: options.only ? 'The only company on this PC' : 'From this device or all your devices', disabled: options.only, danger: true });
  return rows;
}

/** "Delete…"'s one question: its choices – here (companies.remove) or everywhere (companies.leave) – each with one plain sentence. */
export interface DeleteQuestion {
  title: string;
  body: string;
  choices: Array<{ value: 'here' | 'all'; label: string; hint: string }>;
}

/** The sentences under "All my devices": who goes, who keeps it; `phone` on the phone's list. Always two or more, each
 *  with its period (the hint rule for several sentences). */
function allSentences(employee: boolean | undefined, phone: boolean): string {
  const goes = 'It goes from all your PCs and phones – one that is off now deletes it when it next connects.';
  const who = employee === undefined ? ' In a company of someone else you leave it; in your own, the people who work in it keep their copy.'
    : employee ? ' You leave the company: it takes you off its people.' : ' The people who work in it keep their copy.';
  return goes + who + (phone ? ' If no PC of yours confirms it, it goes from this phone only.' : '');
}

/** What "Delete…" asks on the PC for this company. */
export function deleteQuestion(entry: CompanyEntry): DeleteQuestion {
  const body = 'Its agents, chats, tasks and files on this PC go to the recycle bin.'
    + (entry.id === null ? ' Its workspace folder in your user folder stays.' : '')
    + (entry.current ? ' This window closes and another company opens.' : '');
  const here = 'Your other devices keep it. To keep a copy, use Export… first.'
    + (entry.running === false ? ' It does not run, so linked devices are not told – open it first to leave them cleanly.' : '');
  const all = allSentences(entry.role === undefined ? undefined : entry.role === 'employee', false)
    + (entry.running === false ? ' It does not run: open it first.'
      : entry.linkedPcs?.length === 0 ? ' No other PC has it, so a phone that is offline now keeps a pairing that no longer works.' : '');
  return { title: `Delete ${entry.label}?`, body, choices: [{ value: 'here', label: 'Only this device', hint: here }, { value: 'all', label: 'All my devices', hint: all }] };
}

/** What "Delete…" asks in the phone app's company list (its Forget for this phone, or the leave a PC of it carries out). `pc`: this phone may be a PC of it. */
export function phoneDeleteQuestion(name: string, pc = false): DeleteQuestion {
  return {
    title: `Delete ${name}?`,
    body: `Its pairing, unsent messages and drafts on this phone go.${pc ? ' If this phone is a PC of it, its Linux and every file agents kept there go too.' : ''}`,
    choices: [
      { value: 'here', label: 'Only this phone', hint: 'Your PCs keep it, and this phone is taken off its devices' },
      { value: 'all', label: 'All my devices', hint: allSentences(undefined, true) },
    ],
  };
}
