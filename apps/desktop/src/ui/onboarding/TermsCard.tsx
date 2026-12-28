// The terms before a person uses Autark (owner 19.12.2026, #115; once per person 2.1.118): the main zone's content until they
// accept – on a new install once the setup's first card is answered, on a phone (its whole page) as soon as its PC says that
// they have not accepted anywhere yet –, and again only for a new TERMS_VERSION, never for an app update.
// Owns: the card, and reading the state in a computer's window. Never: the words (shared/model/terms.ts), when a window
// reads again (terms-asked.ts), when a phone asks (pwa/phone-terms.ts) or the stored answer (runtime/people/terms.ts).

import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { userHomes } from '../../shared/model/my-id.ts';
import { TERMS, TERMS_PRIVACY_URL, TERMS_URL, TERMS_VERSION } from '../../shared/model/terms.ts';
import { Header } from '../lib/header.tsx';
import { ANSWER_MS } from '../lib/in-time.ts';
import { isMobile, openExternal, platform } from '../lib/platform.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { acceptOnPhone } from '../pwa/phone-terms.ts';
import { choosing } from './first-run.ts';
import { HoldCard } from './HomeCards.tsx';
import { inHome } from './home.ts';
import { Card } from './parts.tsx';
import { termsAsked, termsReading, termsUnread, WINDOW_FRONT, watchTerms } from './terms-asked.ts';

export { termsAsked };

let stopWatch: (() => void) | undefined;

/** Read once the window has its data, and again at the front while it asks (another company may have accepted). */
export function readTerms(): void {
  if (platform !== 'desktop') return;
  stopWatch?.();
  termsUnread.value = false;
  stopWatch = watchTerms(() => rpc.call('terms.state', undefined), WINDOW_FRONT, choosing, userHomes.on ? ANSWER_MS : undefined);
}

function Page(props: { url: string; children: string }) {
  return <a href={props.url} onClick={(event) => { event.preventDefault(); openExternal(props.url); }}>{props.children}</a>;
}

/** The words and the button, the same wherever they are asked. `children`: what else stands above the button. */
export function TermsWords(props: { accept: () => void; busy: boolean; children?: ComponentChildren }) {
  return (
    <Card id="terms" title="Before you use Autark" busy={props.busy} actions={<Button variant="primary" busy={props.busy} onClick={props.accept}>Accept and continue</Button>}>
      {TERMS.map((part) => (
        <div key={part.title}>
          <h3 class="terms-part">{part.title}</h3>
          <p class="first-run-lead">{part.text}</p>
        </div>
      ))}
      <p class="first-run-note">In full: <Page url={TERMS_URL}>Terms</Page> and <Page url={TERMS_PRIVACY_URL}>Privacy</Page></p>
      {props.children}
    </Card>
  );
}

export function TermsCard() {
  const [busy, setBusy] = useState(false);
  if (termsReading.value) return inHome() ? <HoldCard failed={false} again={readTerms} /> : <div class="first-run-view" />;
  const accept = () => {
    if (platform !== 'desktop') { acceptOnPhone(); return; }
    setBusy(true);
    rpc.call('terms.accept', { version: TERMS_VERSION })
      .then(() => { termsAsked.value = false; stopWatch?.(); }, (error) => toastError(error, 'Could not save'))
      .finally(() => setBusy(false));
  };
  return (
    <div class="first-run-view">
      {(platform === 'desktop' || !isMobile.value) && <Header zone="main" class="first-run-header" title="Terms of use" />}
      <div class="first-run-scroll">
        <div class="first-run-column">
          <TermsWords accept={accept} busy={busy} />
        </div>
      </div>
    </div>
  );
}
