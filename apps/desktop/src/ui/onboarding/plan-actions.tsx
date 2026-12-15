// The plan sign-in of the model setup's Claude, Codex and Antigravity tiles (settings/ModelSetup.tsx: the first run and
// Settings › Models), each adding an account through plan-setup.ts (install if needed, sign in). The flow
// and its line live in a module signal, not in the component, so a remount (the window crossing the phone layout)
// keeps a sign-in the person is finishing in the browser; a finished flow asks the mounted setup to scan again.
// Owns: wiring the flow to the runtime, the accounts and refused-sign-in signals, timers and the window's focus, and Start again.
// Never: the flow's steps or texts (plan-setup.ts) or settings writes.

import { useEffect, useRef } from 'preact/hooks';
import type { DetectionReport } from '../../shared/model/providers.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts, forgetSignInFailure, signInFailures } from '../lib/store.ts';
import { openExternal } from '../lib/platform.ts';
import { Button } from '../lib/ui.tsx';
import { startPlanSetup, type PlanEnv, type PlanFlow, type PlanProvider } from './plan-setup.ts';
import { planFlow } from './plan-status.ts';

const PLAN_RPC: PlanEnv['rpc'] = {
  install: (provider) => rpc.call('accounts.install', { provider }),
  add: (provider) => rpc.call('accounts.add', { provider }),
  recheck: () => rpc.call('accounts.detect'),
  login: (id) => rpc.call('accounts.login', { id }),
};
const deadline: PlanEnv['deadline'] = (ms, fire) => { const id = setTimeout(fire, ms); return () => clearTimeout(id); };
const focus: PlanEnv['focus'] = (fire) => {
  const onFocus = () => fire();
  window.addEventListener('focus', onFocus);
  return () => window.removeEventListener('focus', onFocus);
};

let flow: PlanFlow | null = null;
/** The mounted setup's forced scan, called when a flow finished. */
let rescan: (() => void) | null = null;
/** The scan the last flow read, for "Start again". */
let lastReport: () => DetectionReport | null = () => null;
/** The mounted setup's latest scan, shared by row sign-in. */
let setupReport: () => DetectionReport | null = () => null;

/**
 * The person opened the sign-in page again (Vera 08.12.2026): the runtime starts the sign-in's wait over and hands back
 * its page, which opens; `shown` (the page the card holds) only when none came back.
 */
export function reopenPlan(shown: string): void {
  void (flow?.again() ?? Promise.resolve(undefined)).then((page) => openExternal(page ?? shown));
}

/** Starts the flow for `provider` (a running one is replaced). */
function startPlan(provider: PlanProvider, report: () => DetectionReport | null): void {
  flow?.cancel();
  lastReport = report;
  planFlow.value = { running: provider };
  const handle = startPlanSetup(provider, { rpc: PLAN_RPC, accounts, failures: signInFailures, forget: forgetSignInFailure, report, deadline, focus, show: (view) => { planFlow.value = { ...planFlow.value, view }; } });
  flow = handle;
  void handle.done.then((result) => {
    if (flow !== handle) return; // replaced by a newer flow
    flow = null;
    planFlow.value = { ...planFlow.value, running: null };
    if (result.ok || result.reason !== 'cancelled') rescan?.();
  });
}

export function signInPlan(provider: PlanProvider): void {
  startPlan(provider, setupReport);
}

/** Registers the mounted setup's scan and report for plan flows. */
export function usePlanRescan(onFinished: () => void, report: () => DetectionReport | null): void {
  const latest = useRef(onFinished);
  latest.current = onFinished;
  const latestReport = useRef(report);
  latestReport.current = report;
  useEffect(() => {
    const own = () => latest.current();
    const ownReport = () => latestReport.current();
    rescan = own;
    setupReport = ownReport;
    return () => { if (rescan === own) rescan = null; if (setupReport === ownReport) setupReport = () => null; };
  }, []);
}

/** "Start again" under a sign-in whose wait ran out: the same plan's flow once more. */
export function PlanAgain() {
  const { view, running } = planFlow.value;
  if (!view?.retry || running) return null;
  return <Button variant="secondary" class="small model-setup-again" onClick={() => startPlan(view.provider, lastReport)}>Start again</Button>;
}
