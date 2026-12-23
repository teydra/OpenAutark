// "Delete from this device" for the company open here, asked by the line of a device that was removed from it
// (removed-notice.ts): one question, then companies.remove – its folder goes to the recycle bin. The profile menu's
// Delete… asks more (ProfileMenu.tsx): leaving the company everywhere is no choice for a device that is out already.
// Owns: this question and its toast. Never: deletes itself (the runtime does).

import { confirm } from '../lib/dialog.tsx';
import { rpc } from '../lib/rpc.ts';
import { pushToast } from '../lib/toasts.ts';
import { deleteQuestion } from '../settings/company-actions.ts';
import { act } from '../settings/controls.tsx';

export async function deleteCompanyHere(): Promise<void> {
  const list = await act(() => rpc.call('companies.list', { facts: false }), 'Could not read the companies');
  const entry = list?.companies.find((row) => row.current);
  if (!entry) return;
  const { title, body } = deleteQuestion(entry, list!.companies.filter((row) => row !== entry));
  if (!await confirm({ title, body, confirmLabel: 'Delete', danger: true })) return;
  if (await act(() => rpc.call('companies.remove', { id: entry.id }), 'Could not remove the company') === undefined) return;
  pushToast({ title: `${entry.label} is being removed`, body: 'Its folder goes to the recycle bin once it has stopped.' });
}
