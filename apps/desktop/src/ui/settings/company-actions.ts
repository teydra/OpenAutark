// What a company on this PC offers in the profile menu's ⋯ beside it (20.11.2026 – owner: "ein Drei-Punkte-Menü ... neben
// der Firma ... wie Account-Einstellung"): the line under its name and the menu's rows – for the company open here its
// name and logo (27.12.2026: also on the phone), its account pages (Company, Devices, Models & sign-ins: Settings pages
// that exist), then Export… and, for any (CEO
// 17.12.2026: no Leave or Delete by role), one "Delete…". Stanislaus 21. and 23.12.2026: it asks one question – "Delete from
// this device" (the others keep it and take this one off their list; runtime/devices/gone.ts) or "Remove <person> from
// <company>" (the person leaves: every PC and phone of theirs deletes it, one that is off when it next connects; runtime/
// company/leaving.ts) – each with one plain sentence; the phone's company list asks the same.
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
export type CompanyAction = 'edit' | 'profile' | 'devices' | 'models' | 'export' | 'delete';
export interface CompanyRow { action: CompanyAction; label: string; description?: string; disabled?: boolean; danger?: boolean }

/**
 * A company's ⋯ menu, the same on the PC and the phone: the open one's name and logo and its account pages first (its
 * Settings live in this window), Export… where it can be done (another company exports itself while it runs), then
 * "Delete…", also for the only company on this device. `canEdit`: the right to the company's name and logo;
 * `canDelete`: false in a phone app that cannot leave yet.
 */
export function companyMenu(entry: Pick<CompanyEntry, 'current' | 'running'>, options: { canExport: boolean; canEdit?: boolean; canDelete?: boolean }): CompanyRow[] {
  const rows: CompanyRow[] = entry.current ? [
    ...(options.canEdit ? [{ action: 'edit' as const, label: 'Name and logo…', description: 'Rename it or change its picture' }] : []),
    { action: 'profile', label: 'Company', description: 'The company\'s settings' },
    { action: 'devices', label: 'Devices', description: 'This device, linked PCs and phones' },
    { action: 'models', label: 'Models & sign-ins', description: 'The plans and keys the agents use' },
  ] : [];
  if (options.canExport) rows.push({ action: 'export', label: 'Export…', description: 'A copy to open in Autark elsewhere', disabled: !entry.current && entry.running === false });
  if (options.canDelete !== false) rows.push({ action: 'delete', label: 'Delete…', description: 'From this device or all your devices', danger: true });
  return rows;
}

/** "Delete…"'s one question: its choices – here (companies.remove) or everywhere (companies.leave) – each with one plain sentence. */
export interface DeleteQuestion {
  title: string;
  body: string;
  choices: Array<{ value: 'here' | 'all'; label: string; hint: string }>;
}

/** The second choice, by name: the person leaves the company, on every device they have. */
const leaveChoice = (person: string | undefined, company: string): DeleteQuestion['choices'][number] => ({
  value: 'all', label: `Remove ${person || 'yourself'} from ${company}`,
  hint: 'You leave it on all your PCs and phones; one that is off now deletes it when it next connects',
});

/** The person's own other PCs of a company; another person's PC neither keeps it for them nor offers it to them. */
const ownPcs = (entry: CompanyEntry): string[] => (entry.linkedPcs ?? []).filter((pc) => !pc.others).map((pc) => pc.name);

/** Whether the profile menu can offer it again: a PC of the person that keeps it shares another company with this one. */
function comesBack(entry: CompanyEntry, others: readonly CompanyEntry[]): boolean {
  const keep = new Set(ownPcs(entry));
  return others.some((other) => ownPcs(other).some((name) => keep.has(name)));
}

/** What "Delete…" asks on the PC for this company; `others`: the other companies here. */
export function deleteQuestion(entry: CompanyEntry, others: readonly CompanyEntry[]): DeleteQuestion {
  const body = 'Its agents, chats, tasks and files on this device go to the recycle bin.'
    + (entry.id === null ? ' Its workspace folder in your user folder stays.' : '')
    + (!others.length ? ' This window closes and an empty Autark opens.' : entry.current ? ' This window closes and another company opens.' : '');
  const here = !entry.linkedPcs ? 'Other devices that have it keep it.'
    : !entry.linkedPcs.length ? 'No other PC has its files, so use Export… first to keep a copy.'
    : !ownPcs(entry).length ? 'No other PC of yours has it, so use Export… first to keep a copy.'
    : comesBack(entry, others) ? 'Your other devices keep it. If they run a current Autark, you can add it again in the profile menu.' : 'Your other devices keep it.';
  return { title: `Delete ${entry.label}?`, body, choices: [{ value: 'here', label: 'Delete from this device', hint: here }, leaveChoice(entry.profile?.name, entry.label)] };
}

/** Remove on this very device under "My devices" (shell/AccountView.tsx): the first choice of its "Delete…" alone, asked in the device's row. */
export const removeHereQuestion = (company: string, { body, choices }: DeleteQuestion): { title: string; body: string; yes: string } => ({
  title: `Remove this device from ${company}?`, body: `${choices[0]!.hint} ${body}`, yes: 'Remove',
});

/** What "Delete…" asks in the phone app's company list (the app does it). `pc`: this phone may be a PC of it; `again`: the app can offer it again. */
export function phoneDeleteQuestion(name: string, person: string | undefined, { pc, again }: { pc: boolean; again: boolean }): DeleteQuestion {
  return {
    title: `Delete ${name}?`,
    body: `Its unsent messages and drafts on this device go too.${pc ? ' If agents work on it, its Linux and every file agents kept there go too.' : ''}`,
    choices: [
      { value: 'here', label: 'Delete from this device', hint: `Your other devices keep it.${again ? ' If they run a current Autark, you can add it to this device again.' : ''}` },
      leaveChoice(person, name),
    ],
  };
}
