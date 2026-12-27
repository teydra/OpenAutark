// 2.1.110: the way back of a plan sign-in the person confirmed in the phone's browser (away-sign-in.ts). The phone app took
// the page's answer ({t:'signin.back', id, query, pc?}, replayed until this page says signin.done) and the PC that runs the
// sign-in gets it (accounts.loginReturn). Coming back from the browser is when a phone's page is least settled: Android may have
// ended it, the link comes up again, and in a company with several PCs it may come up on another one, which knows nothing of
// this sign-in – so the app names the PC the sign-in ran on and moves the page there first, and an answer the
// connection swallowed is handed over again (the runtime takes the same answer twice).
// A page that starts or reconnects asks for the sign-in this phone still has open, so its sheet is there again – first it
// tells the PC what the person cancelled meanwhile (3.1.93).
// Owns: those ways. Never: keeps the answer beyond the hand-over, logs or shows it, or decides whether it worked.

import { atRingingPc } from '../calls/accepted-call.ts';
import { connectionFailure } from '../lib/rpc-error.ts';
import { rpc } from '../lib/rpc.ts';
import { consumeNative, nativeCan, onNative, sendNative } from '../pwa/native-port.ts';
import { awaySignIn, besideAwaySignIn, cancelledSignIn, closedAwaySignIn, openAwaySignIn, signedIn, switchToCode, tellCancelled } from './away-sign-in.ts';

/** How long an answer is tried again; a provider's code lives a few minutes. */
const GIVE_UP_MS = 5 * 60_000;
/** The wait before the next try when the connection says nothing new meanwhile. */
const AGAIN_MS = 5_000;

/** The PC this page rides now, as the app's 'link.state' names it. */
let ridden: string | undefined;
/** The sign-ins whose answer is being handed over. */
const handing = new Set<string>();

/** The connection opened (again), or AGAIN_MS passed. */
function settled(waitMs: number): Promise<void> {
  return new Promise((resolve) => {
    const off = rpc.onOpen(() => finish());
    const timer = setTimeout(() => finish(), waitMs);
    const finish = () => { clearTimeout(timer); off(); resolve(); };
  });
}

/** The page rides the PC that runs the sign-in; an app that cannot move the page has only the one it is on. */
async function there(pc: string | undefined): Promise<boolean> {
  return !pc || pc === ridden || !nativeCan('callPc') || await atRingingPc(pc);
}

/** Hands the answer to the PC, again after a lost connection; false once it was refused or its time is up. */
async function handOver(id: string, query: string, pc: string | undefined, againMs: number): Promise<boolean> {
  for (const until = Date.now() + GIVE_UP_MS; Date.now() < until; await settled(againMs)) {
    if (!await there(pc)) continue;
    try { return (await rpc.call('accounts.loginReturn', { id, query })).ok; } catch (error) { if (!connectionFailure(error)) return false; }
  }
  return false;
}

async function back(id: string, query: string, pc: string | undefined, againMs: number): Promise<void> {
  if (handing.has(id)) return; // the app says it again to a new port
  handing.add(id);
  const sheet = awaySignIn.peek();
  if (sheet?.id === id) awaySignIn.value = { id, url: sheet.url, returns: true, confirming: true, ...(sheet.working ? { working: true as const } : {}) };
  // the page is new (Android ended it behind the browser): its sheet says that the sign-in goes on
  else if (!sheet && !closedAwaySignIn(id)) awaySignIn.value = { id, url: '', returns: true, confirming: true };
  else if (sheet) besideAwaySignIn(id);
  try {
    const ok = await handOver(id, query, pc, againMs);
    sendNative({ t: 'signin.done', id });
    if (ok) return signedIn(id);
    const now = awaySignIn.peek();
    // no sheet returns for a cancelled sign-in whose answer was still on its way here (3.1.93)
    if (now ? now.id === id : !cancelledSignIn(id)) awaySignIn.value = { id, url: now?.url ?? '', returns: true, failed: true };
  } finally { handing.delete(id); }
}

/** The sheet of the sign-in this phone still has open (a page that started or reconnected); the app listens for it again. */
async function resume(): Promise<void> {
  if (awaySignIn.peek() || handing.size) return;
  const running = await rpc.call('accounts.pendingLogin').catch(() => null);
  if (!running || awaySignIn.peek() || handing.size || closedAwaySignIn(running.id)) return;
  openAwaySignIn(running.id, running, false);
}

/** Wires both ways (boot/desktop.ts, the web UI only); returns the stop. */
export function startSignInBack(againMs = AGAIN_MS): () => void {
  const offs = [
    onNative('link.state', (msg) => { ridden = msg.up === true && typeof msg.pc === 'string' ? msg.pc : undefined; }),
    onNative('signin.back', ({ id, query, pc, error }) => {
      consumeNative('signin.back');
      if (typeof id !== 'string') return;
      if (typeof query === 'string' && query) void back(id, query, typeof pc === 'string' ? pc : undefined, againMs);
      else if (typeof error === 'string' && (awaySignIn.peek()?.returns || awaySignIn.peek()?.id !== id)) void switchToCode(id); // the phone could not listen there, or has no browser the app can open (a sheet that waits for no answer just stays)
    }),
    rpc.onOpening(tellCancelled),
    rpc.onOpen(() => { void resume(); }),
  ];
  return () => { for (const off of offs) off(); ridden = undefined; };
}
