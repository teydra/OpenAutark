// The first questions on a device without a company: "Who uses this device?", then the new user's name and picture, or the
// connection to the other device. The connection itself is the profile menu's own view (shell/my-id/join.tsx).
// Owns: these three cards. Never: which one shows (home-model.ts), the calls (shell/my-id/state.ts).

import { useEffect, useRef, useState } from 'preact/hooks';
import type { MyId } from '../../shared/model/my-id.ts';
import { Button } from '../lib/ui.tsx';
import { Photo } from '../shell/LocalProfile.tsx';
import { ConnectView } from '../shell/my-id/join.tsx';
import { createUser } from '../shell/my-id/state.ts';
import { backFromConnect, pressHome, typedUser } from './home.ts';
import { NAME_MAX, typedName } from './home-model.ts';
import { Card, Choice, StatusLine } from './parts.tsx';

export function WhoCard() {
  return (
    <Card id="first-run-who" title="Who uses this device?" actions={null}>
      <div class="first-run-choices">
        <Choice primary title="Create a new user" text="Your name first. You can add a company later." onClick={() => pressHome('create')} />
        <Choice title="Connect to my other device" text="You already use Autark on another PC or phone." onClick={() => pressHome('connect')} />
      </div>
    </Card>
  );
}

export function CreateCard() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  const { name, photo } = typedUser.value;
  const ready = typedName(name);
  const create = () => {
    if (!ready || busy) return;
    setBusy(true);
    setFailed(false);
    createUser(ready, photo).catch(() => { setFailed(true); }).finally(() => setBusy(false));
  };
  return (
    <Card id="first-run-create" title="Create a new user" busy={busy}
      status={<StatusLine text={failed ? 'Could not save. Try again.' : ''} tone={failed ? 'error' : undefined} />}
      actions={<>
        <Button variant="secondary" disabled={busy} onClick={() => pressHome('who')}>Back</Button>
        <Button variant="primary" busy={busy} disabled={!ready} onClick={create}>Create user</Button>
      </>}>
      <label class="first-run-field">
        <span>Name</span>
        <input ref={field} class="input" autoComplete="name" maxLength={NAME_MAX} value={name} disabled={busy}
          onInput={(event) => { typedUser.value = { ...typedUser.peek(), name: event.currentTarget.value }; setFailed(false); }}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); create(); } }} />
      </label>
      <Photo name={name} photo={photo} change={(value) => { typedUser.value = { name: typedUser.peek().name, ...(value ? { photo: value } : {}) }; }} />
      <p class="first-run-note">Saved on this device. You can add a company later.</p>
    </Card>
  );
}

export function DeviceCard(props: { state: MyId }) {
  const body = useRef<HTMLDivElement>(null);
  const { joining } = props.state;
  const step = joining && `${joining.stop ?? ''}:${joining.digits ?? ''}:${joining.proved ?? ''}`;
  useEffect(() => { body.current?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true }); }, [step]);
  return (
    <Card id="first-run-device" title="Connect to my other device" actions={null}>
      <div ref={body} class="my-id-view home-connect"><ConnectView state={props.state} onBack={backFromConnect} /></div>
    </Card>
  );
}
