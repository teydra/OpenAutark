// The first screens of the Android app on a phone without a company (28.12.2026), drawn alone: no router, no company's data, no
// connection to a PC. The terms first, then who uses this phone, then the menu without a company. Which one stands is told
// from what the app and My ID say (home-model.ts), so a start in the middle opens the same screen again.
// Owns: these screens' order, the phone's Back in them, and when the app hears that the page is there. Never: rpc, storage, a
// service worker, what the cards do (HomeCards.tsx, PhoneHomeMenu.tsx).

import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { TERMS_VERSION } from '../../shared/model/terms.ts';
import { Boundary } from '../blocks/Boundary.tsx';
import { backLayerOpen, closeBackLayer } from '../lib/back-layers.ts';
import { ContextMenuHost } from '../lib/context-menu.tsx';
import { ConfirmHost } from '../lib/dialog.tsx';
import { ANSWER_MS } from '../lib/in-time.ts';
import { setPhoneUsage, usePhoneUsage } from '../lib/phone-usage.ts';
import { dismissToast, toastError, toasts } from '../lib/toasts.ts';
import { Button, IconButton, Spinner } from '../lib/ui.tsx';
import '../pwa/back.ts';
import { askAgain, myId } from '../shell/my-id/state.ts';
import { CreateCard, DeviceCard, WhoCard } from './HomeCards.tsx';
import { backFromConnect, homeNow, pressHome, useHome } from './home.ts';
import { Card } from './parts.tsx';
import { askCompany, askLook, callHome, followHome, homeLook, phoneLink } from './phone-home.ts';
import { PhoneHomeMenu } from './PhoneHomeMenu.tsx';
import { TermsWords } from './TermsCard.tsx';

/** The menu's own step back, while it stands. */
const step: { current: (() => boolean) | undefined } = { current: undefined };

const accepted = (): boolean => (homeLook.value?.accepted ?? 0) >= TERMS_VERSION;

/** The phone's Back: one step in here; false: the app goes to the background. */
export function homeBack(): boolean {
  if (backLayerOpen()) { closeBackLayer(); return true; }
  if (!accepted()) return false;
  switch (homeNow()) {
    case 'create': pressHome('who'); return true;
    case 'connect': backFromConnect(); return true;
    case 'home': return step.current?.() ?? false;
    default: return false;
  }
}

/** Draws once the app said this is its home; the app hears `ready` only from what is really drawn. */
export function startPhoneHome(): void {
  window.autarkBack = homeBack;
  followHome(() => {
    const root = document.getElementById('app');
    if (root) render(<Boundary><PhoneHome /></Boundary>, root);
  }, () => location.replace('/'));
}

function PhoneHome() {
  const look = homeLook.value;
  const stage = useHome();
  const link = phoneLink.value;
  const led = useRef(false); // the link leads to the name once; Back from there stays Back
  useEffect(() => { void askLook('look').catch(() => undefined); }, []); // unanswered: the app shows its own screen
  useEffect(() => {
    if (!look) return undefined;
    const frame = requestAnimationFrame(() => { void callHome('ready').catch(() => undefined); });
    return () => cancelAnimationFrame(frame);
  }, [!look]);
  const on = accepted();
  useEffect(() => {
    if (!on || !link) return;
    if (stage === 'who' && !led.current) { led.current = true; pressHome('create'); }
    if (stage === 'home') void askCompany().catch((error) => toastError(error, 'Could not open the company'));
  }, [on, link, stage]);

  return (
    <div class="mobile-shell" data-phone-home={!look ? 'waiting' : on ? stage : 'terms'}>
      <Notes />
      <main class="first-run-view">
        <div class="first-run-scroll">
          <div class="first-run-column">
            {!look ? <Wait /> : !on ? <Terms /> : <Stage />}
          </div>
        </div>
      </main>
      <ConfirmHost />
      <ContextMenuHost />
    </div>
  );
}

const Wait = () => <div class="first-run-hold"><Spinner /></div>;

function Stage() {
  const stage = homeNow();
  const look = homeLook.value;
  const state = myId.value;
  if (stage === 'who') return <WhoCard />;
  if (stage === 'create') return <CreateCard note={phoneLink.value ? 'First your name, then the company.' : undefined} />;
  if (stage === 'connect' && state) return <DeviceCard state={state} />;
  if (stage === 'home' && look) return <PhoneHomeMenu look={look} step={step} />;
  return <Unknown failed={stage === 'away'} />;
}

/** My ID has not answered yet. A company can be connected all the same: that way needs none. */
function Unknown(props: { failed: boolean }) {
  const [round, setRound] = useState(0);
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    const timer = setTimeout(() => setLate(true), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [round]);
  if (!late && !props.failed) return <Wait />;
  return (
    <Card id="first-run-hold" title="Autark could not start here yet" actions={<>
      <Button variant="secondary" onClick={() => { void askCompany().catch((error) => toastError(error, 'Could not continue')); }}>Enter a Company ID</Button>
      <Button variant="primary" onClick={() => { setRound(round + 1); askAgain(); }}>Try again</Button>
    </>}>
      <p class="first-run-lead" role="alert">This phone did not answer. Nothing was changed.</p>
    </Card>
  );
}

function Terms() {
  const [busy, setBusy] = useState(false);
  const usage = usePhoneUsage();
  const accept = () => {
    setBusy(true);
    askLook('accept', { version: TERMS_VERSION }).catch((error) => toastError(error, 'Could not save')).finally(() => setBusy(false));
  };
  return (
    <TermsWords accept={accept} busy={busy}>
      {usage && <label class={`first-run-access-row${usage.on ? ' chosen' : ''}`}>
        <input type="checkbox" checked={usage.on} onChange={(event) => { setPhoneUsage(event.currentTarget.checked); }} />
        <span><span class="first-run-access-title">{usage.title}</span><br />{usage.text}</span>
      </label>}
    </TermsWords>
  );
}

/** What went wrong or was done: the lines a company's page shows in its status line. */
function Notes() {
  const list = toasts.value;
  return (
    <div class="status-host" role="status" aria-live="polite">
      {list.map((toast) => (
        <div key={toast.id} class={`status-note tone-${toast.tone ?? 'info'}`}>
          <span class="status-text">{toast.body ? `${toast.title}: ${toast.body}` : toast.title}</span>
          {toast.action && <Button class="small" variant="secondary" onClick={() => { dismissToast(toast.id); toast.action?.run(); }}>{toast.action.label}</Button>}
          <IconButton icon="x" label="Dismiss" size="small" iconSize={12} class="status-dismiss" onClick={() => dismissToast(toast.id)} />
        </div>
      ))}
    </div>
  );
}
