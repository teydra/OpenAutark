// "New company" on a phone that cannot host one itself (28.12.2026): one of this user's own PCs creates it, then it opens here.
// Owns: this card and its words. Never: which PC it is and that it is made once (the app: android person/NewCompany.java).

import { useEffect, useRef, useState } from 'preact/hooks';
import { groupDigits } from '../settings/connect-text.ts';
import { openAdded } from '../settings/company-offers.ts';
import { loadStep } from '../settings/company-load.ts';
import { toastError } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { RegistrationNote } from '../shell/LocalProfile.tsx';
import { makeCompany } from '../shell/my-id/door.ts';
import { myId } from '../shell/my-id/state.ts';
import { Card, StatusLine } from './parts.tsx';
import { askLook, type HomeLook } from './phone-home.ts';

export function CompanyOnPc(props: { look: HomeLook; onBack: () => void; onUsers: () => void }) {
  const { look } = props;
  const [company, setCompany] = useState('');
  const [going, setGoing] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const here = useRef(true);
  useEffect(() => {
    void follow(); // one asked for before this page was here goes on
    return () => { here.current = false; };
  }, []);

  const follow = async (name?: string) => {
    if (name) { setGoing(name); setFailed(undefined); }
    let called = name ?? '';
    try {
      const end = await makeCompany(name, (now) => { called = now; if (here.current) setGoing(now); return here.current; });
      if (!here.current) return;
      if (end && 'ok' in end) {
        await askLook('menu').catch(() => undefined); // the wish for a new one is met
        await openAdded(end.id).catch((error) => toastError(error, 'Could not open the company'));
      } else if (end) {
        const step = loadStep(called, end);
        setCompany(called);
        setFailed(`${called} was created on ${'on' in end ? end.on : 'your PC'}, but it is not on this phone yet. ${'text' in step && step.text ? step.text : ''} Press Create again to go on.`);
      }
    } catch (error) {
      if (!here.current) return;
      if (called) setCompany(called);
      setFailed(error instanceof Error ? error.message : String(error));
    }
    if (here.current) setGoing(undefined);
  };

  const state = myId.value;
  const pcs = state?.devices.filter((device) => !device.here && !device.left && device.kind !== 'phone') ?? [];
  const on = pcs.map((pc) => pc.name ?? 'your PC').join(' or ');
  const back = <Button variant="secondary" onClick={props.onBack}>Back</Button>;
  const who = <>
    <p class="first-run-lead">{look.name ? `For ${look.name}` : 'Waiting for your name from the other device. You can also set it in your profile.'}</p>
    <Button variant="secondary" disabled={!!going} onClick={props.onUsers}>Choose another user</Button>
  </>;
  if (state && !pcs.length && !going) {
    return <Card id="phone-company" title="First connect a PC" actions={back}>
      {who}
      <p class="first-run-note">A company runs on a PC, and this user has none yet. Your user is saved.</p>
      <p class="first-run-note">Install Autark on your PC from openautark.com and connect it with My ID there{state.number ? <>. Its number is <b>{groupDigits(state.number)}</b></> : null}. Then come back here.</p>
    </Card>;
  }
  return <Card id="phone-company" title="New company" busy={!!going} status={<StatusLine text={going ? `Creating ${going}…` : undefined} />} actions={<>
    {back}
    <Button variant="primary" disabled={!!going || !state || !look.name || !company.trim()} onClick={() => { void follow(company.trim()); }}>Create</Button>
  </>}>
    {who}
    <label class="first-run-field">Company name<input class="input" value={going ?? company} maxLength={80} disabled={!!going}
      onInput={(event) => setCompany(event.currentTarget.value)} /></label>
    {failed && <p class="first-run-note" role="alert">{failed}</p>}
    <p class="first-run-note">It is created on {on || 'your PC'} and then opens here. {pcs.some((pc) => pc.online) ? '' : 'Turn that PC on and open Autark there.'}</p>
    <RegistrationNote kind="company" />
  </Card>;
}
