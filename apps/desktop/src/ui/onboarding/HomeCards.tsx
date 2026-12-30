// The first questions on a device without a company: "Who uses this device?", then the new user's name and picture, or the
// connection to the other device. The connection itself is the profile menu's own view (shell/my-id/join.tsx).
// Before them the window may have to wait: HoldCard, with "Try again" where a question got no answer.
// Owns: these cards. Never: which one shows (home-model.ts), the calls (shell/my-id/state.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { MyId } from '../../shared/model/my-id.ts';
import { Header } from '../lib/header.tsx';
import { ANSWER_MS } from '../lib/in-time.ts';
import { isMobile, platform } from '../lib/platform.ts';
import { loadAll, loadError } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { Photo, RegistrationNote } from '../shell/LocalProfile.tsx';
import { openUser, userGroups, userName } from '../shell/user-groups.ts';
import { companyList, pcUsers } from '../settings/settings-lists.ts';
import { ConnectView } from '../shell/my-id/join.tsx';
import { askAgain, createUser, leaveRequest, requestLeft } from '../shell/my-id/state.ts';
import { backFromConnect, homeNow, photoReading, pressHome, typedUser } from './home.ts';
import { NAME_MAX, typedName } from './home-model.ts';
import { Card, Choice, StatusLine } from './parts.tsx';

/** Nothing can be asked yet. `failed`: the answer did not come. */
export function HoldCard(props: { failed: boolean; again: () => void }) {
  return (
    <div class="first-run-view">
      {!isMobile.value && <Header zone="main" class="first-run-header" title="Autark" />}
      <div class="first-run-scroll">
        <div class="first-run-column">
          {props.failed
            ? <Card id="first-run-hold" title="Autark could not start here yet" actions={<Button variant="primary" onClick={props.again}>Try again</Button>}>
              <p class="first-run-lead" role="alert">This device did not answer. Nothing was changed.</p>
            </Card>
            : <div class="first-run-hold"><Spinner /></div>}
        </div>
      </div>
    </div>
  );
}

/** A first start whose settings are not here yet: its user may not be known, so nothing of a company is drawn. */
export function StartHold() {
  const [round, setRound] = useState(0);
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    const timer = setTimeout(() => setLate(true), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [round]);
  return <HoldCard failed={late || !!loadError.value || homeNow() === 'away'} again={() => { setRound(round + 1); void loadAll(); askAgain(); }} />;
}

/** Going back could not end the request to the other device. */
export function LeftNotice() {
  const left = requestLeft();
  return left ? <div class="home-stop" role="alert"><span>Could not cancel. Your request to connect may still be open.</span><Button class="small" variant="secondary" busy={left === 'again'} onClick={leaveRequest}>Try again</Button></div> : null;
}

export function WhoCard() {
  companyList.use(platform === 'desktop');
  const others = userGroups(companyList.items.value, pcUsers.value).filter((user) => !user.current);
  return (
    <Card id="first-run-who" title="Who uses this device?" actions={null}>
      <div class="first-run-choices">
        {others.map((user) => <Choice key={user.id} title={userName(user)} text="Already on this PC." onClick={() => openUser({ profileId: user.id })} />)}
        <Choice primary title="Create a new user" text="Your name first. You can add a company later." onClick={() => pressHome('create')} />
        <Choice title="Connect to my other device" text="You already use Autark on another PC or phone." onClick={() => pressHome('connect')} />
      </div>
      <LeftNotice />
    </Card>
  );
}

/** `note`: what comes after it, where that is not the menu. */
export function CreateCard(props: { note?: string; linked?: boolean; onBack?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const reading = photoReading.value; // a user saved now would go without the picture
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  const { name, photo } = typedUser.value;
  const ready = typedName(name);
  const create = () => {
    if (!ready || busy || reading) return;
    setBusy(true);
    setFailed(false);
    createUser(ready, photo).then((next) => { if (next) typedUser.value = { name: '' }; }).catch(() => { setFailed(true); }).finally(() => setBusy(false));
  };
  return (
    <Card id="first-run-create" title={props.linked ? 'What is your name?' : 'Create a new user'} busy={busy}
      status={<StatusLine text={failed ? 'Could not save. Try again.' : ''} tone={failed ? 'error' : undefined} />}
      actions={<>
        {!props.linked && <Button variant="secondary" disabled={busy} onClick={props.onBack ?? (() => pressHome('who'))}>Back</Button>}
        <Button variant="primary" busy={busy} disabled={!ready || reading} onClick={create}>{props.linked ? 'Save name' : 'Create user'}</Button>
      </>}>
      <label class="first-run-field">
        <span>Name</span>
        <input ref={field} class="input" autoComplete="name" maxLength={NAME_MAX} value={name} disabled={busy}
          onInput={(event) => { typedUser.value = { ...typedUser.peek(), name: event.currentTarget.value }; setFailed(false); }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); create(); } }} />
      </label>
      <Photo name={name} photo={photo} disabled={busy || reading} reading={(on) => { photoReading.value = on; }} change={(value) => { typedUser.value = { name: typedUser.peek().name, ...(value ? { photo: value } : {}) }; }} />
      <p class="first-run-note">{props.note ?? 'Saved on this device. You can add a company later.'}</p>
      {platform === 'desktop' && !props.linked && <RegistrationNote kind="user" />}
      <LeftNotice />
    </Card>
  );
}

export function DeviceCard(props: { state: MyId; onBack?: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  const { joining } = props.state;
  const step = joining && `${joining.stop ?? ''}:${joining.digits ?? ''}:${joining.proved ?? ''}`;
  useEffect(() => { body.current?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true }); }, [step]);
  return (
    <Card id="first-run-device" title="Connect to my other device" actions={null}>
      <div ref={body} class="my-id-view home-connect"><ConnectView state={props.state} onBack={props.onBack ?? backFromConnect} /></div>
    </Card>
  );
}
