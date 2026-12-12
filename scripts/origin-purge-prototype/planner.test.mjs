import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planPurge} from './planner.mjs';
const base = () => ({now:100, disconnected:[], sources:[], derivatives:[], notes:[]});
test('second exact connection invalidates, independent survives, null holds', () => {
 const i=base(); i.disconnected=['connection:2']; i.derivatives=[{id:'d1',origins:['connection:1','connection:2'],deadline:null},{id:'d2',origins:['connection:20'],deadline:null},{id:'d3',origins:null,deadline:null}];
 assert.deepEqual(planPurge(i),[{action:'hold-derivative',id:'d3'},{action:'invalidate-derivative',id:'d1'}]);
});
test('earliest immutable source deadline, own derivative deadline and boundary', () => {
 const i=base(); i.sources=[{origin:'a',deadline:100},{origin:'a',deadline:999}]; i.derivatives=[{id:'a',origins:['a'],deadline:999},{id:'b',origins:['b'],deadline:100},{id:'c',origins:['c'],deadline:101}];
 assert.deepEqual(planPurge(i),[{action:'invalidate-derivative',id:'a'},{action:'invalidate-derivative',id:'b'}]);
});
test('confirmed clauses and historical versions strip, independent clauses survive', () => {
 const i=base(); i.disconnected=['a']; const rev=id=>({id,origins:['a','b'],clauses:[{id:`${id}-a`,origins:['a'],confirmed:true},{id:`${id}-b`,origins:['b'],confirmed:true}]}); i.notes=[{id:'n',current:rev('v2'),history:[rev('v1')]}];
 const r=planPurge(i); assert.equal(r.filter(x=>x.action==='strip-clause').length,2); assert.ok(!JSON.stringify(r).includes('-b')); assert.equal(r.filter(x=>x.action==='invalidate-revision-derivatives').length,2);
});
test('unknown, unconfirmed and unsplittable mixed material holds', () => {
 const i=base(); i.disconnected=['a']; i.notes=[{id:'n',current:{id:'v',origins:['a','b'],clauses:null},history:[{id:'v0',origins:null,clauses:null},{id:'v1',origins:['a'],clauses:[{id:'c',origins:['a'],confirmed:false}]}]}];
 assert.deepEqual(planPurge(i).map(x=>x.action),['hold-revision','hold-revision','hold-revision']);
});
test('deterministic and no content passed into plan', () => {
 const i=base(); i.derivatives=[{id:'d',origins:null,deadline:null,content:'SECRET'}]; const before=JSON.stringify(i); assert.equal(JSON.stringify(planPurge(i)).includes('SECRET'),false); assert.deepEqual(planPurge(i),planPurge(i)); assert.equal(JSON.stringify(i),before);
});
