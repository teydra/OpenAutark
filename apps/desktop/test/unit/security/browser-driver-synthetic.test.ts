import { BrowserConsent } from '../../../src/runtime/security/browser-consent.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { runSteps } from '../../../src/runtime/browser/batch.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from '../main/side-driver-fakes.ts';
import type { CommitBinding, CommitKind } from '../../../src/shared/model/browser-pending-commit.ts';

const binding = (kind: CommitKind): CommitBinding => ({ agent:'a', run:'r', device:'d', profile:'p', tab:'t', frame:'f', document:'doc', kind, target:'recipient', payload:'synthetic' });
const agent = { id:'a', name:'Synthetic' };
function trustedResponder(answer: boolean, onPrompt: () => void) {
  const broker = new BrowserConsent();
  return { request(binding: Readonly<CommitBinding>, expiresAt: number, signal?: AbortSignal) {
    onPrompt();
    const pending = broker.request(binding, expiresAt, signal);
    const card = broker.pending()[0];
    assert.ok(card);
    assert.equal(broker.answer(card.id, answer), true);
    return pending;
  } };
}

for (const path of ['side', 'own'] as const) for (const action of ['click', 'press'] as const) {
  test(`${path} ${action}: actual dispatch, synthetic approvals and fail-closed cases`, async () => {
    let ordinary = 0;
    const clock = { now: 1000000 };
    const contents = new FakeContents(clock);
    pageHandlers(contents.debugger, { tree: checkoutTree() });
    const browser = fakeBrowser({ 'web-1': contents });
    const step = action === 'click' ? { action, ref:'s24', target:{ css:'button' } } : { action, key:'Enter' };
    const page = { isClosed:()=>false, waitForLoadState:async()=>{}, locator:()=>({ click:async()=>{ ordinary++; } }), keyboard:{ press:async()=>{ ordinary++; } } };
    async function execute(gate?: any, submit?: boolean, authority?: any, consent?: ReturnType<typeof trustedResponder>) {
      const actualStep = submit === undefined ? step : { ...step, submit };
      if (path === 'own') return runSteps(page as never, [actualStep, actualStep] as never, { tab:'t', motion:'instant', timeoutMs:1, file:x=>x, stop:()=>undefined, protectedBoundary:gate, policyAuthority:authority, consentAuthority:consent });
      const driver = new SideDriver({ browser:()=>browser, now:()=>clock.now, sleep:async ms=>{clock.now+=ms;} }, gate, authority, consent);
      driver.tab('web-1', contents as never);
      return driver.call({ action:'act', agent, motion:'instant', steps:[actualStep, actualStep] } as never);
    }
    // Prove both ordinary spies can actually fire before relying on zero assertions.
    const baseline = await execute();
    assert.equal(baseline.done, 2);
    if (path === 'side') ordinary = contents.debugger.named(action === 'click' ? 'Input.dispatchMouseEvent' : 'Input.dispatchKeyEvent').length;
    assert.ok(ordinary > 0);
    for (const kind of ['message', 'publish', 'money'] as const) for (const scenario of ['allow', 'secure-money', 'missing-submit', 'wrong-submit', 'ambiguous-enter', 'target-change', 'payload-change', 'deny'] as const) {
      if (scenario === 'secure-money' && kind !== 'money') continue;
      if (scenario === 'ambiguous-enter' && action !== 'press') continue;
      let prompts=0, commits=0, prepared=0, spoof=0;
      const b=binding(kind);
      const gate = {
        prepare: () => { prepared++; return ['ambiguous-enter'].includes(scenario) ? undefined : { binding:b }; },
        decide: async () => { spoof++; return true; },
        current: () => ({ binding:{...b, ...(scenario === 'target-change' ? {target:'other'} : {}), ...(scenario === 'payload-change' ? {payload:'other'} : {})}, now:1, policyAllows:true }),
        commit: async () => { commits++; },
      };
      const before = path === 'side' ? contents.debugger.named(action === 'click' ? 'Input.dispatchMouseEvent' : 'Input.dispatchKeyEvent').length : ordinary;
      const authority = { snapshot: () => ({ settings: { ...securityDefaults(scenario === 'secure-money' ? 'secure' : 'trust'), message:'ask' as const, publish:'ask' as const, money:'ask' as const }, revision: 1 }) };
      const consent = trustedResponder(scenario !== 'deny', () => { prompts++; });
      const out = await execute(gate, scenario === 'wrong-submit' ? true : undefined, authority, consent);
      assert.equal(spoof, 0);
      const after = path === 'side' ? contents.debugger.named(action === 'click' ? 'Input.dispatchMouseEvent' : 'Input.dispatchKeyEvent').length : ordinary;
      assert.equal(after, before, `${scenario}: ordinary dispatch`);
      assert.equal(out.done, ['allow','missing-submit','wrong-submit'].includes(scenario) ? 2 : 0, `${scenario}: batch stops`);
      assert.equal(prepared, ['allow','missing-submit','wrong-submit'].includes(scenario) ? 2 : 1, `${scenario}: no successor`);
      assert.equal(commits, ['allow','missing-submit','wrong-submit'].includes(scenario) ? 2 : 0);
      assert.equal(prompts, ['secure-money','ambiguous-enter'].includes(scenario) ? 0 : prepared);
    }
  });
}
