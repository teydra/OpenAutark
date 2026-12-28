// Review A: read-only test fixtures, no real phone or provider.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { workPhoneMoon, type MoonDriver } from '../../../src/runtime/phone/moon-work.ts';
import { phoneGone } from '../../../src/runtime/phone/late.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider } from '../moonwalk/ask-company.ts';
import { PretendPhone } from './pretend-phone.ts';

function screen() {
  return new PretendPhone([{ cls:'FrameLayout' },{in:0,cls:'Button',clickable:true,text:'Details',bounds:[0,0,500,200]}]);
}
async function run(phone: MoonDriver, app?:string, signal = new AbortController().signal) {
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services,{secrets:{redact:(s:string)=>s},spend:{record:()=>{}}});
  let turn = 0;
  const mock = provider(sent => {
    if (!JSON.stringify(sent.body.system ?? '').includes('You work one Android phone')) return answered('harmless');
    if(turn++) return answered('x "Stopped."');
    const n = /\[(?:\w+ )?(\d{3})[^\]]*Details/.exec(JSON.stringify(sent.body.messages));
    assert.ok(n);
    return answered(n[1]!);
  });
  return workPhoneMoon(h.services,{job:'Open Details', app, phone, signal, payer:'ag_ada',ref:'run_1'},{fetch:mock.fetch,pause:noPause});
}
test('interruption of a gesture is not evidence that nothing happened',async()=>{
  const phone=screen();
  const page=await new MoonTabPage(new MoonPhone({step:async args=>{
    if(!args.act) return phone.step(args);
    const response=await phone.step(args) as object;
    return {...response,done:false,why:'person'};
  }}).run,{apps:true}).open();
  await page.look();
  const n=Number(Object.keys(page.names).find(k=>page.names[Number(k)]==='Details'));
  const why=await page.do({do:'press',n});
  assert.deepEqual(phone.did,['tap Details']);
  assert.doesNotMatch(why??'',/nothing was done/);
  assert.match(why??'',/may have|interrupt/i);
});
test('a disconnect after the tap is not evidence that the tap did not happen',async()=>{
  const phone=screen();
  const {result}=await run({moon:async(_serial,args)=>{
    const reply=await phone.step(args);
    if(args.act) throw new WorkforceError('unavailable',phoneGone(true));
    return reply;
  }});
  assert.deepEqual(phone.did,['tap Details']);
  console.log('offline:',result.answer,result.did);
  assert.match(result.answer,/may have/);
  assert.doesNotMatch(result.answer,/the rest was not/);
});
// The app opens and brings its first screen in one request. A refusal of it ends the job: nothing follows, and no model is asked.
for (const kind of ['pause','ended','abort','no window']) test('first request: '+kind,async()=>{
  const stop=new AbortController();
  const events:unknown[]=[];
  const job=run({
    moon:async(_serial,args)=>{
      events.push(args.act??'look');
      if(kind==='abort') { stop.abort(); throw new WorkforceError('cancelled','Cancelled.'); }
      if(kind==='no window') throw new WorkforceError('unavailable','The screen has no readable window right now');
      throw new WorkforceError('conflict',kind==='pause'?'The person paused my phone use with Pause and has the phone; this step did not run.':'The person ended my phone use for this task with ✕; this step did not run.');
    },
  },'Notes',stop.signal);
  const reason=await job.then(()=>'',(error:Error)=>error.message);
  assert.deepEqual(events,['open']);
  assert.match(reason,{pause:/paused my phone use/,ended:/ended my phone use/,abort:/[Cc]ancel|stopped/,'no window':/no readable window/}[kind]!);
});
test('dialog opens during reading',async()=>{
  const phone=screen();
  const page=await new MoonTabPage(new MoonPhone({step:phone.step}).run,{apps:true}).open();
  await page.look();
  const n=Number(Object.keys(page.names).find(k=>page.names[Number(k)]==='Details'));
  phone.before=()=>{phone.now.window=44;};
  assert.match(await page.do({do:'press',n})??'',/changed/);
  assert.deepEqual(phone.did,[]);
});

