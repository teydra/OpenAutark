// Root component: the shell, plus the few states the browser/phone build needs instead of it – a page without access
// (no token, or one the company removed: 4403) and the runtime's repair mode. identity-sync P5 (30.11.2026, owner answer
// 3): the browser pairing a device served itself is gone (no 6-digit code, no invite link) – phones join in the Android
// app or the iPhone web app with a code, like every device; such a page says so in one calm screen, and inside the iPhone
// web app (pwa/hosted.ts) "Connect again" forgets the pairing, so the shell's own code screen comes back. A removed
// person of the organisation (pwa/person-access.ts) gets their own words.
// Sicher-Runde 19.11.2026 (D1, D4, D5, D7): a device that is out of reach, does not know this phone yet (4404) or no longer
// accepts it (4401) never replaces the shell – the frame keeps its destination tabs and the last data
// (pwa/device-copy.ts), and it is said in one calm line; the page reconnects by itself (shell/connection-line.ts); Forget
// this phone stays in Settings › Devices. Inside the Android app a refusal first goes to the app, which tries the
// company's next device (pwa/native.ts reportRefusals).
// Owns: those screens and the top-level error boundary. Never: data loading itself (main.tsx starts it) or any write
// while offline (feedback written then waits in the page's outbox).

import { useEffect } from 'preact/hooks';
import { Boundary } from './blocks/Boundary.tsx';
import { platform } from './lib/platform.ts';
import { rpc } from './lib/rpc.ts';
import { loaded } from './lib/store.ts';
import { ContextMenuHost } from './lib/context-menu.tsx';
import { Button } from './lib/ui.tsx';
import { forgetThisPhone, isAndroidApp, isPhoneApp, reportRefusals } from './pwa/native.ts';
import { phoneCompanies, switchCompany } from './pwa/phone-companies.ts';
import { hostedShell } from './pwa/hosted.ts';
import { hasDeviceToken } from './pwa/install.ts';
import { readPersonMark, removedPersonText } from './pwa/person-access.ts';
import { Shell } from './shell/Shell.tsx';
import { RepairScreen } from './repair/RepairScreen.tsx';
import { repairState } from './repair/repair-state.ts';

function hashToken(): boolean {
  return /(?:^#|&)token=/.test(location.hash);
}

/** How a phone joins now: the apps, with a code from a device of the company. */
const JOIN_WAY = 'Phones join in the Autark app on Android, or in the iPhone web app from openautark.com added to the Home Screen: enter the Company ID or your My ID from Settings › Devices on a device of the company, then accept there.';

/**
 * A page without access: removed (4403) or never paired; a removed person reads their own words. Inside the Android app a
 * removed phone switches to another company it is paired with, or forgets this one (main e03a0eb7, the native port).
 */
function NoAccess(props: { removed: boolean }) {
  const hosted = hostedShell();
  const person = props.removed && !hosted ? readPersonMark() : null;
  const text = person ? removedPersonText(person)
    : hosted ? { title: 'This phone was removed.', detail: 'The company no longer knows this iPhone. Connect it again with a code from Settings › Devices on a device of the company.' }
      : { title: props.removed ? 'This phone was removed.' : 'This browser is not connected.', detail: JOIN_WAY };
  const recover = props.removed && !person && isAndroidApp();
  const others = recover ? phoneCompanies.value.filter((company) => !company.current) : [];
  return (
    <div class={`boot boot-note access-request${recover ? ' recover-company' : ''}`} role="alert">
      <p>{text.title}</p>
      {others.length > 0 && (
        <>
          <p class="muted" id="switch-company-label">Switch to another company</p>
          <div class="scan-actions" role="group" aria-labelledby="switch-company-label">
            {others.map((company) => <Button key={company.id} onClick={() => switchCompany(company.id)}>{company.name}</Button>)}
          </div>
        </>
      )}
      {recover && <Button variant="ghost" onClick={forgetThisPhone}>Forget this company</Button>}
      <p class="muted">{text.detail}</p>
      {hosted && (
        <div class="scan-actions">
          <Button variant="primary" onClick={() => void hosted.forget()}>Connect again</Button>
        </div>
      )}
    </div>
  );
}

/**
 * A browser page with no way in – no device token (a browser paired before identity-sync P5 keeps one) and not inside a
 * phone app, whose link names the phone (P8: no token) – was refused or found nobody once: it shows the screen without
 * access from then on (the client retries with backoff and flips between 'connecting' and 'closed'; a sticky flag keeps it
 * from flickering).
 */
let unpairedAway = false;

function Root() {
  // 23.10.: the runtime runs in repair mode (broken upgrade, crash loop) – the repair screen replaces the app.
  const repair = repairState.value;
  if (repair?.active) return <RepairScreen state={repair} />;
  if (platform === 'desktop') return <Shell />;
  const refused = rpc.refused.value;
  if (refused === 4403) return <NoAccess removed />; // removed in the company: nothing in the shell would work any more
  if (!loaded.value && !hasDeviceToken() && !hashToken() && !isPhoneApp()) {
    if (refused !== null || rpc.status.value === 'closed') unpairedAway = true;
    if (unpairedAway) return <NoAccess removed={false} />;
  }
  return <Shell />;
}

export function App() {
  useEffect(() => reportRefusals(rpc), []); // the Android app tries the company's next device on a refusal (F15)
  return (
    <Boundary fallback={(reset) => (
      <div class="boot boot-note" role="alert">
        <p>Something went wrong.</p>
        <button type="button" class="button secondary" onClick={reset}>Reload view</button>
      </div>
    )}>
      <Root />
      <ContextMenuHost />
    </Boundary>
  );
}
