// Settings › Apps › GitHub (task 3.1.152): the one GitHub sign-in for the whole app. "Sign in" asks the runtime for a code
// (github.signIn – GitHub's device flow), copies it, opens github.com/login/device and shows the code until GitHub hands
// out the token; then "Signed in as @login". The token is the catalog entry sec_github-signin, which the GitHub app,
// skill installs and every agent use. Sign out removes it.
// Owns: this row. Never: holds or shows the token.

import { useEffect, useState } from 'preact/hooks';
import type { GitHubSignIn } from '../../shared/model/github.ts';
import { openExternal } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import { ActionButton, Group, Row, useBusy } from './controls.tsx';

const POLL_MS = 3000;
const STARTED = 'autark:github-signin';
const ABOUT = 'Sign in once – Autark and your agents can then work with your repositories, issues and pull requests';

const copy = (text: string) => { void navigator.clipboard?.writeText(text).catch(() => undefined); };

/** The sign-in's state, read again every few seconds while a code waits. */
export function useGitHubSignIn(): { view: GitHubSignIn | undefined; set: (view: GitHubSignIn) => void } {
  const [view, set] = useState<GitHubSignIn | undefined>();
  useEffect(() => {
    void rpc.call('github.status').then(set).catch(() => undefined);
    const heard = (event: Event) => set((event as CustomEvent<GitHubSignIn>).detail); // a sign-in started elsewhere on the page (the catalog's Connect)
    window.addEventListener(STARTED, heard);
    return () => window.removeEventListener(STARTED, heard);
  }, []);
  useEffect(() => {
    if (view?.state !== 'waiting') return undefined;
    const timer = setInterval(() => { void rpc.call('github.status').then(set).catch(() => undefined); }, POLL_MS);
    return () => clearInterval(timer);
  }, [view?.state]);
  return { view, set };
}

/** Starts the sign-in: the code goes to the clipboard and GitHub's page opens. */
export async function startGitHubSignIn(set: (view: GitHubSignIn) => void): Promise<void> {
  const view = await rpc.call('github.signIn');
  set(view);
  window.dispatchEvent(new CustomEvent(STARTED, { detail: view }));
  if (view.state === 'waiting') { copy(view.userCode); openExternal(view.verificationUri); }
}

export function GitHubGroup() {
  const { view, set } = useGitHubSignIn();
  const [busy, run] = useBusy();
  const allowed = can('github.signIn');
  const start = () => void run(async () => {
    try { await startGitHubSignIn(set); } catch (failure) { pushToast({ title: 'GitHub sign-in did not start', body: errorText(failure) }); }
  });
  const signOut = () => void run(async () => set(await rpc.call('github.signOut')));
  if (!view) return null;
  if (view.state === 'signed-in') {
    return (
      <Group title="GitHub" id="settings-github">
        <Row label={`Signed in as @${view.login}`} hint="Used by the GitHub app, skill installs and your agents" reserve
          {...(allowed ? { menu: () => [{ items: [{ label: 'Sign out', danger: true, onSelect: signOut }] }] } : {})}>
          <span class="account-slot" />
        </Row>
      </Group>
    );
  }
  if (view.state === 'waiting') {
    return (
      <Group title="GitHub" id="settings-github">
        <Row label={<>Enter <strong class="mono">{view.userCode}</strong> on GitHub</>} hint="The code is copied – waiting for GitHub…" reserve
          {...(allowed ? { menu: () => [{ items: [{ label: 'Cancel', onSelect: signOut }] }] } : {})}>
          <span class="account-slot"><ActionButton label="Open GitHub" onClick={() => { copy(view.userCode); openExternal(view.verificationUri); }} /></span>
        </Row>
      </Group>
    );
  }
  return (
    <Group title="GitHub" id="settings-github">
      <Row label="GitHub" hint={view.error ?? ABOUT} reserve>
        <span class="account-slot">{allowed && <ActionButton label="Sign in" busy={busy} onClick={start} />}</span>
      </Row>
    </Group>
  );
}
