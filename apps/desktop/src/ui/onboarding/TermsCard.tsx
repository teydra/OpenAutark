// The terms before the first use on this PC (owner 19.12.2026, #115): the main zone's content until the person accepts, on a
// new install before the first-run cards, once after the update that brought them (0.3.70), and again only for a new
// TERMS_VERSION – never for an app update. Only the computer's own window asks (shell/Shell.tsx).
// Owns: whether it asks, and the card. Never: the words (shared/model/terms.ts) or the stored answer (runtime/root/terms.ts).

import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { TERMS, TERMS_PRIVACY_URL, TERMS_URL, TERMS_VERSION } from '../../shared/model/terms.ts';
import { Header } from '../lib/header.tsx';
import { openExternal, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { Card } from './parts.tsx';

/** The runtime said they are not accepted yet. */
export const termsAsked = signal(false);

/** Read once the window has its data; a runtime that cannot say does not lock the person out. */
export function readTerms(): void {
  if (platform !== 'desktop') return;
  rpc.call('terms.state', undefined).then((state) => { termsAsked.value = !state.accepted; }, () => undefined);
}

function Page(props: { url: string; children: string }) {
  return <a href={props.url} onClick={(event) => { event.preventDefault(); openExternal(props.url); }}>{props.children}</a>;
}

export function TermsCard() {
  const [busy, setBusy] = useState(false);
  const accept = () => {
    setBusy(true);
    rpc.call('terms.accept', { version: TERMS_VERSION })
      .then(() => { termsAsked.value = false; }, (error) => toastError(error, 'Could not save'))
      .finally(() => setBusy(false));
  };
  return (
    <div class="first-run-view">
      <Header zone="main" class="first-run-header" title="Terms of use" />
      <div class="first-run-scroll">
        <div class="first-run-column">
          <Card id="terms" title="Before you use Autark" busy={busy} actions={<Button variant="primary" busy={busy} onClick={accept}>Accept and continue</Button>}>
            {TERMS.map((part) => (
              <div key={part.title}>
                <h3 class="terms-part">{part.title}</h3>
                <p class="first-run-lead">{part.text}</p>
              </div>
            ))}
            <p class="first-run-note">In full: <Page url={TERMS_URL}>Terms</Page> and <Page url={TERMS_PRIVACY_URL}>Privacy</Page></p>
          </Card>
        </div>
      </div>
    </div>
  );
}
