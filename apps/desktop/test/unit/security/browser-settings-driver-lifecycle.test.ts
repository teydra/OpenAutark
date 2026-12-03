import { BrowserConsent } from '../../../src/runtime/security/browser-consent.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { runSteps } from '../../../src/runtime/browser/batch.ts';
import { clock, recordingBus } from '../store/helpers.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from '../main/side-driver-fakes.ts';

for (const path of ['own', 'side'] as const) for (const action of ['click', 'press'] as const) {
  test(`${path} ${action}: real settings change revokes pending approval`, async () => {
    const settings = new SettingsStore({ bus: recordingBus().bus, clock: clock() });
    settings.update({ security: { mode: 'trust', message: 'ask' } });
    const security = new Security({ services: () => ({ settings } as never) });
    // Authority is a separate trusted constructor argument, never part of the call payload.
    const authority = { snapshot: () => security.browserPolicySnapshot() };
    const first = authority.snapshot()!;
    let release!: (yes: boolean) => void;
    let ready!: () => void;
    const prompted = new Promise<void>(r => { ready = r; });
    let commits = 0, ordinary = 0;
    const binding = { agent:'a', run:'r', device:'d', profile:'p', tab:'t', frame:'f', document:'doc', kind:'message' as const, target:'recipient', payload:'synthetic' };
    const gate = { prepare: () => ({ binding, expires: 10 }), current: () => ({ binding, now: 1 }), commit: async () => { commits++; } };
    const responder = new BrowserConsent();
    const consent = { request: (b: Readonly<typeof binding>, expires: number, signal?: AbortSignal) => { ready(); return responder.request(b, expires, signal); } };
    const step = action === 'click' ? { action, ref:'s24', target:{ css:'button' } } : { action, key:'Enter' };
    const time = { now: 1000000 };
    const contents = new FakeContents(time);
    pageHandlers(contents.debugger, { tree: checkoutTree() });
    const page = { isClosed:()=>false, waitForLoadState:async()=>{}, locator:()=>({ click:async()=>{ ordinary++; } }), keyboard:{ press:async()=>{ ordinary++; } } };
    const driver = new SideDriver({ browser:()=>fakeBrowser({ 'web-1': contents }), now:()=>time.now, sleep:async ms=>{time.now+=ms;} }, gate, authority, consent);
    driver.tab('web-1', contents as never);
    const pending = path === 'own'
      ? runSteps(page as never, [step, step] as never, { tab:'t', motion:'instant', timeoutMs:1, file:x=>x, stop:()=>undefined, protectedBoundary:gate, policyAuthority:authority, consentAuthority:consent })
      : driver.call({ action:'act', agent:{id:'a',name:'Synthetic'}, motion:'instant', steps:[step, step] } as never);
    await prompted;
    settings.update({ security: { message:'yes' } });
    settings.update({ security: { message:'ask' } });
    assert.notEqual(authority.snapshot()!.revision, first.revision);
    const card=responder.pending()[0]; assert.ok(card); responder.answer(card.id,true);
    const result = await pending;
    assert.equal(result.done, 0);
    assert.equal(commits, 0);
    assert.equal(ordinary, 0);
    assert.equal(contents.debugger.named(action === 'click' ? 'Input.dispatchMouseEvent' : 'Input.dispatchKeyEvent').length, 0);
    settings.close();
  });
}
