// The terms before the first use on this PC (owner 19.12.2026, #115): the main zone's content until the person accepts, on a
// new install before the first-run cards, once after the update that brought them (0.3.70), and again only for a new
// TERMS_VERSION – never for an app update. Only the computer's own window asks (shell/Shell.tsx).
// Owns: the card, and reading the state on this platform. Never: the words (shared/model/terms.ts), when a window reads
// again (terms-asked.ts) or the stored answer (runtime/root/terms.ts).

import { useState } from 'preact/hooks';
import { TERMS, TERMS_PRIVACY_URL, TERMS_URL, TERMS_VERSION } from '../../shared/model/terms.ts';
import { Header } from '../lib/header.tsx';
import { openExternal, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { Card } from './parts.tsx';
import { termsAsked, watchTerms } from './terms-asked.ts';

export { termsAsked };

let stopWatch: (() => void) | undefined;

/** Read once the window has its data, and again at the front while it asks (another company may have accepted). */
export function readTerms(): void {
  if (platform !== 'desktop') return;
  stopWatch?.();
  stopWatch = watchTerms(() => rpc.call('terms.state', undefined));
}

function Page(props: { url: string; children: string }) {
  return <a href={props.url} onClick={(event) => { event.preventDefault(); openExternal(props.url); }}>{props.children}</a>;
}

export function TermsCard() {
  const [busy, setBusy] = useState(false);
  const accept = () => {
    setBusy(true);
    rpc.call('terms.accept', { version: TERMS_VERSION })
      .then(() => { termsAsked.value = false; stopWatch?.(); }, (error) => toastError(error, 'Could not save'))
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
