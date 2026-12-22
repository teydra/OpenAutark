// B-091: the one sheet of a plan sign-in started from the phone (away-sign-in.ts). A page that asks for a code (Codex,
// Copilot CLI): the code, large, and one button "Copy code and sign in" (copies the code and opens the page in the same tap,
// so the phone's browser opens it). A page that shows one (Claude Code, Google's plans): "Open sign-in" and the field for it,
// with Done; a code that did not work shows in the footer's reserved message line. 2.1.110: a page that holds its code already
// (Kimi Code, Grok Build) or a phone app that takes the page's answer itself leave nothing to type – one line and "Open
// sign-in", for the app also a quiet "Use a code instead". Mounted once by the shell (shell/Shell.tsx), so it stands wherever
// the person is when they come back from the browser; the PC never opens it.
// Owns: this sheet's markup. Never: keeps or logs a code.

import { useState } from 'preact/hooks';
import { Dialog, DialogActions } from '../lib/dialog.tsx';
import { openExternal } from '../lib/platform.ts';
import { accounts } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { awaySignIn, closeAwaySignIn, CODE_FAILED, openReturnPage, RETURN_FAILED, submitCode, switchToCode } from './away-sign-in.ts';

export function SignInSheet() {
  const sheet = awaySignIn.value;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'open' | 'code' | null>(null);
  const account = sheet && accounts.value.find((entry) => entry.id === sheet.id);
  const label = account?.label;
  const close = () => { closeAwaySignIn(); setText(''); };
  const run = async (what: 'open' | 'code', work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    try { await work(); } finally { setBusy(null); }
  };
  const copyAndOpen = () => {
    if (!sheet?.code) return;
    void navigator.clipboard?.writeText(sheet.code).catch(() => undefined);
    openExternal(sheet.url);
  };
  const submit = (event?: Event) => {
    event?.preventDefault();
    if (text.trim() && !busy) void run('code', () => submitCode(text.trim())).then(() => setText(''));
  };
  return (
    <Dialog open={!!sheet} onClose={close} title={label ? `Sign in to ${label}` : 'Sign in'} width={400} class="sign-in-sheet">
      {sheet?.returns ? (
        <>
          <p class="sign-in-hint" role="status">{sheet.confirming ? 'Confirmed – signing in…' : 'Confirm in the browser. Autark then signs in by itself.'}</p>
          <Button variant="primary" class="sign-in-open" busy={sheet.confirming || busy === 'open'} disabled={busy === 'code'} onClick={() => void run('open', openReturnPage)}>Open sign-in</Button>
          <DialogActions message={sheet.failed ? RETURN_FAILED : ''}>
            <Button variant="ghost" class="small" busy={busy === 'code'} disabled={sheet.confirming || busy === 'open'} onClick={() => void run('code', () => switchToCode(sheet.id))}>Use a code instead</Button>
          </DialogActions>
        </>
      ) : sheet?.confirm ? (
        <>
          <p class="sign-in-hint">Confirm in the browser. Autark then signs in by itself.</p>
          <DialogActions><Button variant="primary" class="small" onClick={() => openExternal(sheet.url)}>Open sign-in</Button></DialogActions>
        </>
      ) : sheet?.code ? (
        <>
          <p class="sign-in-code">{sheet.code}</p>
          <p class="sign-in-hint">{account?.provider === 'codex' ? 'Device sign-in off? Turn it on once in ChatGPT › Settings › Security.' : 'Enter this code on the page that opens.'}</p>
          <DialogActions><Button variant="primary" class="small" onClick={copyAndOpen}>Copy code and sign in</Button></DialogActions>
        </>
      ) : (
        <form onSubmit={submit}>
          <Button variant="secondary" class="sign-in-open" onClick={() => sheet && openExternal(sheet.url)}>Open sign-in</Button>
          <input class="input dialog-field" value={text} aria-label="Code from the page" placeholder="Code from the page" maxLength={4096}
            autoComplete="off" autoCapitalize="off" spellcheck={false} onInput={(event) => setText((event.currentTarget as HTMLInputElement).value)} />
          <DialogActions message={sheet?.failed ? CODE_FAILED : ''}>
            <Button variant="primary" class="small" busy={busy === 'code'} disabled={!text.trim()} onClick={() => submit()}>Done</Button>
          </DialogActions>
        </form>
      )}
    </Dialog>
  );
}
