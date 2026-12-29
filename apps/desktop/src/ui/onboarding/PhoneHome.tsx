// The first screens of the Android app on a phone without a company (28.12.2026), drawn alone: no router, no company's data, no
// connection to a PC. The terms first, then who uses this phone, then the menu without a company. Which one stands is told
// from what the app and My ID say (home-model.ts), so a start in the middle opens the same screen again.
// Owns: these screens' order, the phone's Back in them, and when the app hears that the page is there. Never: rpc, storage, a
// service worker, what the cards do (HomeCards.tsx, PhoneHomeMenu.tsx).

import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { TERMS_VERSION } from '../../shared/model/terms.ts';
import { Boundary } from '../blocks/Boundary.tsx';
import { backLayerOpen, closeBackLayer } from '../lib/back-layers.ts';
import { ContextMenuHost } from '../lib/context-menu.tsx';
import { ConfirmHost } from '../lib/dialog.tsx';
import { PanelHost } from '../lib/panel.tsx';
import { ANSWER_MS } from '../lib/in-time.ts';
import { setPhoneUsage, usePhoneUsage } from '../lib/phone-usage.ts';
import { dismissToast, toastError, toasts } from '../lib/toasts.ts';
import { Button, IconButton, Spinner } from '../lib/ui.tsx';
import '../pwa/back.ts';
import { RegistrationNote } from '../shell/LocalProfile.tsx';
import { askAgain, cancelPhoneJoin, myId } from '../shell/my-id/state.ts';
import { CompanyOnPc } from './CompanyOnPc.tsx';
import { CreateCard, DeviceCard } from './HomeCards.tsx';
import { homeNow, useHome } from './home.ts';
import { Card, Choice } from './parts.tsx';
import { askCompany, askLook, callHome, followHome, homeLook, phoneLink, phoneStage } from './phone-home.ts';
import { FriendsLayer } from '../shell/friends/FriendsLayer.tsx';
import { PhoneHomeMenu } from './PhoneHomeMenu.tsx';
import { TermsWords } from './TermsCard.tsx';

/** The menu's own step back, while it stands. */
const step: { current: (() => boolean) | undefined } = { current: undefined };

// Navigation belongs to the native page so it survives a process restart. A pending
// action never overrides an actual saved user, a proved join, or a link to a company.
const screen = (stage = homeNow()) => phoneStage(homeLook.value, stage, phoneLink.value);

const done = () => { void callHome('done').catch((error) => toastError(error, 'Could not go back')); };
const navigate = (call: 'pick' | 'menu' | 'setup', creating = false) => {
  void askLook(call, { creating }).catch((error) => toastError(error, 'Could not continue'));
};
const users = (creating = false) => navigate('pick', creating);

let cancelling = false;
/** The phone's Back: one step in here; false: the app goes to the background. */
export function homeBack(): boolean {
  if (backLayerOpen()) { closeBackLayer(); return true; }
  const look = homeLook.value;
  if (!look) return false;
  switch (screen()) {
    case 'who':
      if (look.creating) users();
      else if (look.returnMenu) navigate('menu');
      else if (look.adding) done();
      else return false;
      return true;
    case 'company': navigate('menu'); return true;
    case 'home':
      if (step.current?.()) return true;
      if (!look.adding) return false;
      done();
      return true;
    case 'connect':
      if (!cancelling) {
        cancelling = true;
        cancelPhoneJoin().then((left) => { if (left) users(look.creating); })
          .catch((error) => toastError(error, 'Could not cancel. Try again.'))
          .finally(() => { cancelling = false; });
      }
      return true;
    default:
      if (look.picking) return false;
      users(look.creating);
      return true;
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
  const stage = screen(useHome());
  const link = phoneLink.value;
  useEffect(() => { void askLook('look').catch(() => undefined); }, []); // unanswered: the app shows its own screen
  useEffect(() => {
    if (!look) return undefined;
    const frame = requestAnimationFrame(() => { void callHome('ready').catch(() => undefined); });
    return () => cancelAnimationFrame(frame);
  }, [!look]);
  useEffect(() => {
    if (link && stage === 'home') void askCompany().catch((error) => toastError(error, 'Could not open the company'));
  }, [link, stage]);

  return (
    <div class="mobile-shell" data-phone-home={stage}>
      <Notes />
      <main class="first-run-view">
        <div class="first-run-scroll">
          <div class="first-run-column">
            <Stage stage={stage} />
          </div>
        </div>
      </main>
      <FriendsLayer phone />
      <PanelHost />
      <ConfirmHost />
      <ContextMenuHost />
    </div>
  );
}

const Wait = () => <div class="first-run-hold"><Spinner /></div>;

function Stage({ stage }: { stage: ReturnType<typeof screen> }) {
  const look = homeLook.value;
  const state = myId.value;
  if (!look) return <Wait />;
  if (stage === 'who') return <Users />;
  if (stage === 'terms') return <Terms />;
  if (stage === 'company') return <Company />;
  if (stage === 'create') return <CreateCard onBack={homeBack} note={phoneLink.value ? 'First your name, then the company.' : undefined} />;
  if (stage === 'connect' && state) return <DeviceCard state={state} onBack={homeBack} />;
  if (stage === 'home') return <PhoneHomeMenu look={look} step={step} choose={() => users()} create={() => navigate('setup')} />;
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

function Users() {
  const look = homeLook.value!;
  const [busy, setBusy] = useState(false);
  const choose = (params: { slot: number } | { begin: 'new' | 'connect' }) => {
    if (busy) return;
    setBusy(true);
    askLook('choose', params).catch((error) => {
      toastError(error, 'Could not open this user');
    }).finally(() => setBusy(false));
  };
  return <Card id="phone-users" title={look.creating ? 'Who is the new company for?' : 'Who uses this device?'}
    actions={look.adding || look.creating || look.returnMenu ? <Button variant="secondary" onClick={homeBack}>Back</Button> : null}>
    <div class="first-run-choices">
      {look.users?.map(({ name, slot }) => <Choice key={slot} title={name} text={`User ${slot + 1} on this phone`} onClick={() => choose({ slot })} />)}
      <Choice primary title="Create a new user" text="Start with a name." onClick={() => choose({ begin: 'new' })} />
      <Choice title="Connect with My ID" text="Use the same user as on your other device." onClick={() => choose({ begin: 'connect' })} />
      {!look.creating && !phoneLink.value && (look.creation ?? 'New company') === 'New company' && <Choice title="New company" text="Choose its user first." onClick={() => users(true)} />}
    </div>
  </Card>;
}

function Company() {
  const look = homeLook.value!;
  const [company, setCompany] = useState('');
  const [busy, setBusy] = useState(false);
  const fresh = look.creation === 'New company';
  useEffect(() => {
    if (look.name) return undefined;
    const timer = setInterval(() => { void askLook('look').catch(() => undefined); }, 1500);
    return () => clearInterval(timer);
  }, [look.name]);
  const ask = () => {
    setBusy(true);
    callHome('newCompany', { name: look.name, company: fresh ? company.trim() : '' })
      .catch((error) => toastError(error, 'Could not start'))
      .finally(() => setBusy(false));
  };
  if (!look.creation) return <CompanyOnPc look={look} onBack={homeBack} onUsers={() => users(true)} />;
  return <Card id="phone-company" title={look.creation} actions={<>
    <Button variant="secondary" onClick={homeBack}>Back</Button>
    <Button variant="primary" disabled={busy || !look.name || (fresh && !company.trim())} onClick={ask}>{fresh ? 'Continue' : look.creation}</Button>
  </>}>
    <p class="first-run-lead">{look.name ? `For ${look.name}` : 'Waiting for your name from the other device. You can also set it in your profile.'}</p>
    <Button variant="secondary" onClick={() => users(true)}>Choose another user</Button>
    {fresh && <label class="first-run-field">Company name<input class="input" value={company} maxLength={80}
      onInput={(event) => setCompany(event.currentTarget.value)} /></label>}
    {fresh && <RegistrationNote kind="company" />}
  </Card>;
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
