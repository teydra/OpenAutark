// The first run's last card, "Bring in your saved passwords?" (owner 09.12.2026: after the safety choice, skippable):
// the same panel as Settings › Secrets › Import from browsers (settings/BrowserImportPanel.tsx) so the agents can sign in
// to sites for the person without asking each time. "Skip for now" is always there; it and Continue (once something came in)
// end the layer the way About you used to: onboarding.start opens the Manager's chat, then the short spotlight tour runs.
// Owns: this card. Never: reads a browser itself (the panel's RPCs do: they count when the panel opens – the rule in runtime/secrets/browser-copy.ts – and read on the person's click) or changes a setting.

import { useState } from 'preact/hooks';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { BrowserImportPanel } from '../settings/BrowserImportPanel.tsx';
import { startSpotlight } from '../tour/Spotlight.tsx';
import { finishFirstRun } from './first-run.ts';
import { Card, StatusLine } from './parts.tsx';

export const BROWSERS_TITLE = 'Bring in your saved passwords?';
export const BROWSERS_TEXT = 'Your agents can then sign in to sites for you without asking each time.';

export function BrowsersCard() {
  const [imported, setImported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const finish = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await finishFirstRun();
      startSpotlight(); // B-085: the short tour over the Manager's chat the first run just opened
    } catch (failure) { toastError(failure, 'Could not start'); setError('Could not start – try again.'); } finally { setBusy(false); }
  };
  return (
    <Card id="first-run-browsers" title={BROWSERS_TITLE} status={<StatusLine text={error} tone="error" />}
      actions={<Button variant={imported ? 'primary' : 'secondary'} busy={busy} onClick={() => void finish()}>{imported ? 'Continue' : 'Skip for now'}</Button>}>
      <p class="first-run-note">{BROWSERS_TEXT}</p>
      <BrowserImportPanel onImported={() => setImported(true)} />
    </Card>
  );
}
