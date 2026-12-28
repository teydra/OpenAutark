// Before this device takes a My ID of its own: another profile on this PC has one already (runtime/person/start.ts), and
// nobody but the person knows whether that profile is theirs too. "Yes" puts this company into that profile, which brings its
// My ID along; "No" holds for the profiles that were asked about, and for no later one.
// Owns: that question with its answers. Never: an answer of its own, or which view stands (menu.tsx).

import { useState } from 'preact/hooks';
import { companyMenuName, UNNAMED_COMPANY } from '../../../shared/model/companies.ts';
import { Button } from '../../lib/ui.tsx';
import { useSubmit } from '../../settings/controls.tsx';
import { companyList } from '../../settings/settings-lists.ts';
import { companiesOf } from '../LocalProfile.tsx';
import { chooseLocalProfile } from './door.ts';
import { loadMyId } from './state.ts';
import { JOINED_PROFILE, WHAT_JOINS, whoseLabel, whoseQuestion } from './words.ts';

export function Whose(props: { others: string[]; onNo: () => void; onConnect: () => void }) {
  const form = useSubmit();
  const [joined, setJoined] = useState(false);
  const entries = companyList.items.value;
  const question = whoseQuestion(props.others.length);
  const yes = (profileId: string) => void form.submit(async () => {
    await chooseLocalProfile(profileId);
    setJoined(true); // the My ID of that profile stands here in a moment, and this question is gone
    companyList.reload();
    await loadMyId();
  });
  if (joined) return <p class="my-id-small" role="status">{JOINED_PROFILE}</p>;
  // Don't ask for a decision on an unnamed button while the company list is still on its way.
  const labels = props.others.map((id) => {
    const rows = entries.filter((entry) => entry.profile?.id === id);
    if (!rows.length) return '';
    const name = rows[0]?.profile?.name;
    if (!name?.trim() && rows.every((row) => companyMenuName(row.label, row.folder) === UNNAMED_COMPANY)) return null;
    return whoseLabel(name, companiesOf(entries, id));
  });
  const missing = companyList.error.value || labels.includes('');
  const unnamed = labels.includes(null);
  const same = new Set(labels.map((label) => label?.trim().replace(/\s+/g, ' '))).size < labels.length;
  if (missing || unnamed || same) return (
    <div class="my-id-choices" role="group" aria-label={question}>
      <p class="my-id-small">{missing ? 'Check the profiles on this PC before choosing a My ID.'
        : unnamed ? 'Open the unnamed company and give it or its profile a name, then try again.'
        : 'Two profiles look the same. Rename one in its company, then try again.'}</p>
      <Button onClick={() => { companyList.reload(); void loadMyId(); }}>Check again</Button>
      {/* A profile that can't be read stays out of the list for good: a number typed by hand needs no answer about it. */}
      {missing && <Button onClick={props.onConnect}>Enter an existing My ID</Button>}
    </div>
  );
  return (
    <div class="my-id-choices" role="group" aria-label={question}>
      <p class="my-id-question">{question}</p>
      {props.others.map((id, index) => (
        <Button key={id} busy={form.busy} onClick={() => yes(id)}>
          {labels[index]}
        </Button>
      ))}
      <p class="my-id-small">{WHAT_JOINS}</p>
      <Button disabled={form.busy} onClick={props.onNo}>No, I am somebody else</Button>
      {form.error && <p class="my-id-error" role="alert">{form.error}</p>}
    </div>
  );
}
