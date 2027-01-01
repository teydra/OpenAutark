// Several plans picked at once (feedback 30.12.2026, "direct selection of multiple AIs"): they connect one after another.
// Before, a second pick cancelled the first one's sign-in without a word. Now a plan picked while another installs or starts
// its sign-in waits its turn. Once the running one only waits for its browser, a pick starts at once and that sign-in
// goes on beside it: the person may finish either page. A second press on the same plan starts nothing while it installs;
// while it waits for the browser it opens a fresh sign-in (Stanislaus 20.12.2026). A sign-in that finished beside another one is
// silent when it works; a plan that cannot run the agents is said all the same.
// Owns: the order and which flow writes the shared line. Never: a flow's steps (plan-setup.ts), rendering, the runtime.

import type { PlanFlow, PlanProvider, PlanResult, PlanView } from './plan-setup.ts';
import type { PlanFlowState } from './plan-status.ts';

export interface PlanQueueEnv {
  /** The shared line (plan-status.ts planFlow). */
  state: { value: PlanFlowState };
  start(provider: PlanProvider, show: (view: PlanView) => void): PlanFlow;
  /** A flow ended by itself (not cancelled): the mounted setup scans again. */
  finished(): void;
}

export interface PlanQueue {
  /** A press on a plan's tile, or Start again. */
  pick(provider: PlanProvider): void;
  /** The running flow's page once more (PlanFlow.again). */
  again(): Promise<string | null | undefined>;
}

type Current = { provider: PlanProvider; handle?: PlanFlow; view?: PlanView };

export function planQueue(env: PlanQueueEnv): PlanQueue {
  let current: Current | null = null;
  /** Sign-ins that still wait for their browser while another plan was picked. */
  const aside = new Map<PlanProvider, PlanFlow>();
  /** The first refusal of this round: the plans after it still get their turn, then the line shows it. */
  let failed: PlanView | undefined;

  const begin = (provider: PlanProvider): void => {
    const own: Current = { provider };
    current = own; // before the start: a flow shows its first step at once
    if (failed?.provider === provider) failed = undefined;
    aside.get(provider)?.cancel();
    aside.delete(provider);
    env.state.value = { running: provider, queued: (env.state.value.queued ?? []).filter((one) => one !== provider) };
    const handle = env.start(provider, (view) => { own.view = view; if (current === own) env.state.value = { ...env.state.value, view }; });
    own.handle = handle;
    void handle.done.then((result) => ended(own, handle, result));
  };

  const ended = (own: Current, handle: PlanFlow, result: PlanResult): void => {
    const byItself = result.ok || result.reason !== 'cancelled';
    if (aside.get(own.provider) === handle) {
      aside.delete(own.provider);
      if (byItself) env.finished();
      if (result.ok || result.reason !== 'plan' || !own.view) return;
      if (current) failed ??= own.view; else env.state.value = { ...env.state.value, view: own.view };
      return;
    }
    if (current !== own) return; // started anew meanwhile
    current = null;
    const { view, queued = [] } = env.state.value;
    if (!result.ok && view?.tone === 'error') failed ??= view;
    if (byItself) env.finished();
    if (queued[0]) { begin(queued[0]); return; }
    const last = failed ?? view;
    failed = undefined;
    env.state.value = { ...(last ? { view: last } : {}), running: null };
  };

  return {
    pick(provider) {
      const { view, queued = [] } = env.state.value;
      if (!current?.handle) { begin(provider); return; }
      const { provider: running, handle } = current;
      if (!(view?.provider === running && view.browser)) {
        if (provider !== running && !queued.includes(provider)) env.state.value = { ...env.state.value, queued: [...queued, provider] };
        return;
      }
      if (provider === running) handle.cancel(); else aside.set(running, handle);
      begin(provider);
    },
    again: () => current?.handle?.again() ?? Promise.resolve(undefined),
  };
}
