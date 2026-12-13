import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backThen, syntheticResolver } from './back-then.mjs';
function fixture() {
  const state = { snapshot:'v1', principal:'alice', destinationAllowed:true, lengths:{1:3,2:3,3:5,4:4,5:4}, ranges:{
    a:{snapshot:'v1',principal:'alice',origin:'conversation',available:true,start:1,end:3,lines:[1,3]},
    b:{snapshot:'v1',principal:'alice',origin:'conversation',available:true,start:4,end:5,lines:[4,5]},
  }};
  const texts = {1:'one',2:'TWO',3:'three',4:'four',5:'five'}, reads=[];
  const options = {hasNewLine:true,candidates:[{id:'a',lineIds:[1,3]},{id:'b',lineIds:[4,5]}],snapshot:'v1',principal:'alice',destination:'conversation',select:()=>[{rangeId:'a',lineIds:[1,3]}],resolve:syntheticResolver(state,n=>{ reads.push(n); return texts[n]; }),timeoutMs:1000};
  return {state,options,reads};
}
test('gaps and source order never read omitted lines',async()=>{ const {options,reads}=fixture(); options.select=()=>[{rangeId:'b',lineIds:[4,5]},{rangeId:'a',lineIds:[1,3]}]; assert.equal(await backThen(options),'one\n[…]\nthree\nfour\nfive'); assert.deepEqual(reads,[1,3,4,5]); });
test('all denial cases read no text, even mixed selections',async()=>{
 const mutations=[
  s=>s.snapshot='v2', s=>delete s.ranges.b, s=>s.ranges.b.revoked=true, s=>s.ranges.b.expired=true,
  s=>s.ranges.b.available=false, s=>s.ranges.b.principal='bob', s=>s.ranges.b.snapshot='v2',
  s=>s.ranges.b.origin='restricted', s=>s.ranges.b.origin='unknown', s=>s.destinationAllowed=false,
  s=>s.ranges.b.lines=[4,6], s=>s.ranges.b.lines=[4,99], s=>delete s.lengths[5],
  s=>s.ranges.b.lines=[4,4], s=>s.lengths[5]=5000,
 ];
 for (const mutate of mutations) { const {state,options,reads}=fixture(); mutate(state); options.select=()=>[{rangeId:'a',lineIds:[1,3]},{rangeId:'b',lineIds:[4,5]}]; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]); }
 for (const [key,value] of [['principal','bob'],['destination','restricted'],['destination','unknown'],['snapshot','old']]) { const {options,reads}=fixture(); options[key]=value; options.select=()=>[{rangeId:'a',lineIds:[1,3]},{rangeId:'b',lineIds:[4,5]}]; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]); }
});
test('invalid manifests and selector answers fail closed',async()=>{
 for (const answer of [['a','a'],['unknown'],['a','b','a','b'],[1],{},null]) { const {options,reads}=fixture(); options.select=()=>answer; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]); }
 for (const candidates of [[{id:'a',lineIds:Array.from({length:21},(_,i)=>i+1)}],Array.from({length:11},(_,i)=>({id:String(i),lineIds:[1]})),[{id:'a',lineIds:[1]},{id:'a',lineIds:[1]}]]) { const {options,reads}=fixture(); options.candidates=candidates; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]); }
 const {options,reads}=fixture(); options.select=()=>{throw Error('failure')}; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]);
});
test('timeout aborts the picker and ignores an otherwise valid late result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => 0);
  const {options, reads} = fixture();
  let signal, finish;
  options.timeoutMs = 30;
  options.select = (_, request) => {
    signal = request.signal;
    return new Promise(r => { finish = r; });
  };
  const pending = backThen(options);
  await Promise.resolve();
  t.mock.timers.tick(30);
  assert.equal(await pending, '');
  assert.equal(signal.aborted, true);
  finish([{rangeId:'a',lineIds:[1,3]}]);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(reads, []);
});

test('manifest binds exact IDs and is immutable and text-free', async()=>{
 const {options,reads}=fixture(); options.candidates[0].text='SECRET';
 options.select=m=>{ assert.deepEqual(m,[{rangeId:'a',lineIds:[1,3]},{rangeId:'b',lineIds:[4,5]}]); assert(Object.isFrozen(m) && Object.isFrozen(m[0]) && Object.isFrozen(m[0].lineIds)); return [{rangeId:'a',lineIds:[3]}]; };
 assert.equal(await backThen(options),'three'); assert.deepEqual(reads,[3]);
});
test('replacement after selection and cross-range selection fail without reads',async()=>{
 { const {state,options,reads}=fixture(); options.select=()=>{state.ranges.a.lines=[2,3]; return [{rangeId:'a',lineIds:[1,3]}]}; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]); }
 { const {options,reads}=fixture(); options.select=()=>[{rangeId:'a',lineIds:[4]}]; assert.equal(await backThen(options),''); assert.deepEqual(reads,[]); }
});
test('sparse and invalid arrays and identifiers fail closed',async()=>{
 for (const candidate of [{id:'a',lineIds:[,3]},{id:'a',lineIds:[1,1]},{id:'x'.repeat(129),lineIds:[1]},{id:'a',lineIds:[0]}]) {const {options,reads}=fixture();options.candidates=[candidate];assert.equal(await backThen(options),'');assert.deepEqual(reads,[])}
 for (const answer of [[,], [{rangeId:'a',lineIds:[,3]}], [{rangeId:'a',lineIds:[1,1]}]]) {const {options,reads}=fixture();options.select=()=>answer;assert.equal(await backThen(options),'');assert.deepEqual(reads,[])}
});

test('quiet wakes, empty shortlists, and disabled budgets call neither picker nor renderer', async () => {
  for (const overrides of [{hasNewLine:false}, {hasNewLine:undefined}, {candidates:[]}, {timeoutMs:0}, {timeoutMs:2001}]) {
    const {options, reads} = fixture();
    let calls = 0;
    options.select = options.resolve = () => { calls++; };
    assert.equal(await backThen({...options, ...overrides}), '');
    assert.equal(calls, 0);
    assert.deepEqual(reads, []);
  }
});

test('a late synchronous answer is denied even before the timer callback runs', async t => {
  const {options, reads} = fixture();
  let signal, now = 0;
  t.mock.method(performance, 'now', () => now);
  options.timeoutMs = 30;
  options.select = (_, request) => {
    signal = request.signal;
    now = 35;
    return [{rangeId:'a',lineIds:[1]}];
  };
  assert.equal(await backThen(options), '');
  assert.equal(signal.aborted, true);
  assert.deepEqual(reads, []);
});

test('non-ID fields, a repeated range, and a picker abstention render nothing', async () => {
  let accessorReads = 0;
  for (const answer of [
    [{rangeId:'a',lineIds:[1],text:'invented picker text'}],
    [{rangeId:'a',lineIds:[1]}, {rangeId:'a',lineIds:[3]}],
    [{rangeId:'a',get lineIds() { accessorReads++; return [1]; }}],
    [],
  ]) {
    const {options, reads} = fixture();
    options.select = () => answer;
    assert.equal(await backThen(options), '');
    assert.deepEqual(reads, []);
  }
  assert.equal(accessorReads, 0);
});
