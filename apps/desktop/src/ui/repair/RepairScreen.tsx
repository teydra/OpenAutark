// The start notice (23.10.2026; without buttons since 20.12.2026, D2 "repair mode out"): replaces the whole app
// while the runtime could not open the company – a password store that is missing or locked, a device key it cannot
// read, too little disk space for the copy before an update, or a crash loop at start. It says in plain words what
// waits on this PC; the technical line sits behind Technical details. Data an update could not carry never shows
// here: it is kept aside in the data folder and the Manager gets a task to handle it.
// Owns: the notice. Never: changes data, offers restore/export/download, or shows a secret (the runtime redacts
// the detail).

import { needsKeyring, type RepairState } from '../../shared/model/repair.ts';
import { os } from '../lib/platform.ts';
import { Icon } from '../lib/ui.tsx';
import { KEYRING_HELP_URL, problemText } from './repair-text.ts';

export function RepairScreen(props: { state: RepairState }) {
  const problem = props.state.problem;
  if (!problem) return null;
  const text = problemText(problem, os === 'linux');
  return (
    <div class="repair-view">
      <section class="repair-card" role="alert" aria-labelledby="repair-title">
        <Icon name="warning-circle" size={28} />
        <h1 id="repair-title">{text.title}</h1>
        {text.body.map((line) => <p key={line}>{line}</p>)}
        {needsKeyring(problem.code) && (
          <div class="repair-links"><a href={KEYRING_HELP_URL} target="_blank" rel="noreferrer">Help</a></div>
        )}
        {problem.detail && (
          <details class="repair-technical">
            <summary>Technical details</summary>
            <p class="repair-detail">{problem.detail}</p>
          </details>
        )}
      </section>
    </div>
  );
}
