import { BrowserConsent } from '../../../src/runtime/security/browser-consent.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps } from '../../../src/runtime/browser/batch.ts';
import { dispatchSideStep } from '../../../src/main/side-driver/dispatch.ts';
import type { CommitBinding } from '../../../src/shared/model/browser-pending-commit.ts';
const authority = { snapshot: () => ({ settings: { ...securityDefaults('trust'), message:'ask' as const, publish:'ask' as const, money:'ask' as const }, revision: 1 }) };
const binding = (): CommitBinding => ({agent:'a',run:'r',device:'d',profile:'p',tab:'t',frame:'f',document:'doc',kind:'message',target:'synthetic',payload:'hello'});
function trustedResponder() { const broker = new BrowserConsent(); return { broker, authority: { request: (b: Readonly<CommitBinding>, e: number, s?: AbortSignal) => broker.request(b,e,s) }, approve() { const card=broker.pending()[0]; assert.ok(card); assert.equal(broker.answer(card.id,true),true); } }; }
for (const path of ['own', 'side'] as const) for (const action of ['click', 'press'] as const) {
  test(`${path} ${action}: no ordinary dispatch, one immutable typed commit after consent`, async () => {
    let commits = 0; let ordinary = 0;
    const b = binding();
    const gate = {
        prepare: () => ({binding:b}), current: () => ({binding:b}), commit: async (value: Readonly<CommitBinding>) => { assert.ok(Object.isFrozen(value)); commits++; } };
    const step = {action, key:'Enter'};
    const page = {isClosed:()=>false, waitForLoadState:async()=>{}, locator:()=>({click:async()=>{ordinary++;}})};
    const responder=trustedResponder();
    const invoke = () => path === 'own' ? runSteps(page as never, [step] as never, { tab:'t', motion:'instant', timeoutMs:1, file:x=>x, stop:()=>undefined, protectedBoundary:gate, policyAuthority:authority, consentAuthority:responder.authority }) : dispatchSideStep(step, gate, authority, responder.authority, undefined, () => performance.now(), async()=>{ordinary++;});
    const result = invoke(); await Promise.resolve(); assert.equal(commits,0); assert.equal(ordinary,0); responder.approve(); await result; assert.equal(commits,1); assert.equal(ordinary,0);
  });
}
test('unknown and changed actions fail closed on both seams', async () => {
  for (const path of ['own','side']) for (const changed of [false,true]) {
    let commits=0; let ordinary=0; const b=binding();
    const gate={prepare:()=>changed ? {binding:b}:undefined,current:()=>({binding:{...b,payload:'changed'}}),commit:async()=>{commits++;}};
    const responder=trustedResponder();
    const result = path === 'side'
      ? dispatchSideStep({action:'click'},gate,authority,responder.authority,undefined,()=>performance.now(),async()=>{ordinary++;})
          .then(() => ({failure:false,done:1}), () => ({failure:true,done:0}))
      : runSteps({isClosed:()=>false} as never,[{action:'click'}] as never,{tab:'t',motion:'instant',timeoutMs:1,file:x=>x,stop:()=>undefined,protectedBoundary:gate,policyAuthority:authority, consentAuthority:responder.authority});
    if (changed) responder.approve();
    const out = await result;
    assert.ok(out.failure); assert.equal(out.done,0);
    assert.equal(commits,0); assert.equal(ordinary,0);
  }
});

for (const path of ['own', 'side'] as const) test(`${path}: policy revision change invalidates Yes; adapter cannot supply authority`, async () => {
  let revision = 1, commits = 0;
  const b = binding();
  const gate = { policy: () => securityDefaults('trust'), prepare: () => ({binding:b}), current: () => ({binding:b}), commit: async () => { commits++; } };
  const trusted = { snapshot: () => ({ settings: {...securityDefaults('trust'), message:'ask' as const}, revision }) };
  const page = {isClosed:()=>false, waitForLoadState:async()=>{}};
  const responder=trustedResponder();
  const invoke = (source?: typeof trusted) => path === 'own' ? runSteps(page as never, [{action:'click'}] as never, {tab:'t', motion:'instant', timeoutMs:1, file:x=>x, stop:()=>undefined, protectedBoundary:gate, policyAuthority:source, consentAuthority:responder.authority}) : dispatchSideStep({action:'click'},gate,source,responder.authority,undefined,()=>performance.now(),async()=>{}).then(()=>({failure:undefined}),()=>({failure:'denied'}));
  const missing = await invoke(); assert.ok(missing.failure); assert.equal(commits,0);
  const pending = invoke(trusted); await Promise.resolve(); revision++; responder.approve();
  const result = await pending; assert.ok(result.failure); assert.equal(commits,0);
});

for (const path of ['own', 'side'] as const) test(`${path}: adapter cannot spoof consent`, async () => {
 let spoof = 0, commits = 0, ordinary = 0;
 const b = binding();
 const gate = { prepare: () => ({binding:b,expires:10}), decide: async () => { spoof++; return true; }, current: () => ({binding:b,now:1}), commit: async () => { commits++; } };
 if (path === 'own') {
  const result = await runSteps({isClosed:()=>false} as never, [{action:'click'}] as never, {tab:'t',motion:'instant',timeoutMs:1,file:x=>x,stop:()=>undefined,protectedBoundary:gate,policyAuthority:authority});
  assert.ok(result.failure);
 } else await assert.rejects(dispatchSideStep({action:'click'},gate,authority,undefined,undefined,()=>performance.now(),async()=>{ordinary++;}));
 assert.equal(spoof,0); assert.equal(commits,0); assert.equal(ordinary,0);
});

for (const path of ['own', 'side'] as const) test(`${path}: trusted clock rechecks expiry after approval`, async () => {
 let time = 0, commits = 0; const b = binding();
 const gate = { prepare: () => ({binding:b,expires:999999999}), current: () => ({binding:b,now:0}), commit: async () => { commits++; } };
 const consent = { request: async () => { time = 120000; return true; } };
 if (path === 'own') {
  const result = await runSteps({isClosed:()=>false} as never, [{action:'click'}] as never, {tab:'t',motion:'instant',timeoutMs:1,file:x=>x,stop:()=>undefined,protectedBoundary:gate,policyAuthority:authority,consentAuthority:consent,consentClock:()=>time});
  assert.ok(result.failure);
 } else await assert.rejects(dispatchSideStep({action:'click'},gate,authority,consent,undefined,()=>time,async()=>{}));
 assert.equal(commits,0);
});
