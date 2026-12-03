import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSteps } from '../../../src/runtime/browser/batch.ts';
import { dispatchSideStep } from '../../../src/main/side-driver/dispatch.ts';
import type { CommitBinding } from '../../../src/shared/model/browser-pending-commit.ts';
const binding = (): CommitBinding => ({agent:'a',run:'r',device:'d',profile:'p',tab:'t',frame:'f',document:'doc',kind:'message',target:'synthetic',payload:'hello'});
for (const path of ['own', 'side'] as const) for (const action of ['click', 'press'] as const) {
  test(`${path} ${action}: no ordinary dispatch, one immutable typed commit after consent`, async () => {
    let release!: (v:boolean) => void; let commits = 0; let ordinary = 0;
    const b = binding();
    const gate = {
        policy: () => ({ ...securityDefaults('trust'), message:'ask' as const, publish:'ask' as const, money:'ask' as const }), prepare: () => ({binding:b,expires:10}), decide: async () => new Promise<boolean>(r => { release=r; }), current: () => ({binding:b,now:1,policyAllows:true}), commit: async (value: Readonly<CommitBinding>) => { assert.ok(Object.isFrozen(value)); commits++; } };
    const step = {action, key:'Enter'};
    const page = {isClosed:()=>false, waitForLoadState:async()=>{}, locator:()=>({click:async()=>{ordinary++;}})};
    const invoke = () => path === 'own' ? runSteps(page as never, [step] as never, { tab:'t', motion:'instant', timeoutMs:1, file:x=>x, stop:()=>undefined, protectedBoundary:gate }) : dispatchSideStep(step, gate, async()=>{ordinary++;});
    const result = invoke(); await Promise.resolve(); assert.equal(commits,0); assert.equal(ordinary,0); release(true); await result; assert.equal(commits,1); assert.equal(ordinary,0);
  });
}
test('unknown and changed actions fail closed on both seams', async () => {
  for (const path of ['own','side']) for (const changed of [false,true]) {
    let commits=0; let ordinary=0; const b=binding();
    const gate={policy: () => ({ ...securityDefaults('trust'), message:'ask' as const }),prepare:()=>changed ? {binding:b,expires:10}:undefined, decide:async()=>true,current:()=>({binding:{...b,payload:'changed'},now:1,policyAllows:true}),commit:async()=>{commits++;}};
    if(path==='side') await assert.rejects(dispatchSideStep({action:'click'},gate,async()=>{ordinary++;}));
    else { const result=await runSteps({isClosed:()=>false} as never,[{action:'click'}] as never,{tab:'t',motion:'instant',timeoutMs:1,file:x=>x,stop:()=>undefined,protectedBoundary:gate}); assert.ok(result.failure); assert.equal(result.done,0); }
    assert.equal(commits,0); assert.equal(ordinary,0);
  }
});
