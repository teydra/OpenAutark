// 22.12.2026 (3.1.44): paid use (routing.allowPaidFallback) off is the person's no to spending, so while it is off only their own
// click switches it on – in Secure and in Trust AI mode, by every route an agent has to the setting (its `wf`, settings.change,
// an agent of a linked PC or of another company). The call becomes a request with "Allow paid use" and "No";
// the click itself writes the setting, and no mode, switch or start answers it. Real registry, RPC server, settings and security.
// Owns: these assertions only. Never: a real account, a paid call, another PC.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, settle } from '../rpc/s1-helpers.ts';
import type { ApprovalRequest } from '../../../src/shared/api/methods-security-mode.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { securityOf } from '../../../src/shared/model/system.ts';
import { PAID_WORDS } from '../../../src/shared/text/permission-words.ts';
import { answerOptions } from '../../../src/ui/settings/security-model.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { adbTouch } from '../../../src/runtime/phone/adb-touch.ts';
import { withCaller } from '../../../src/runtime/rpc/caller.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { answerAs } from '../../../src/runtime/security/rpc-guard.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { settingsTools } from '../../../src/runtime/settings/pages-tool.ts';
import { runCompanyTool } from '../../../src/runtime/tools/builtin/companies.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { localAgentTurn, type ToolContext, type ToolOutput } from '../../../src/runtime/tools/types.ts';

const TOM: ClientScope = { kind: 'owner', agentId: 'ag_tom' };
const SCRIPT: ClientScope = { kind: 'owner' };
const PHONE: ClientScope = { kind: 'device', deviceId: 'dev_1', secure: true };
const ASIDE: ClientScope = { ...PHONE, aside: true };
const AFTER_AGENT: ClientScope = { ...PHONE, agentTap: true };
const COLLEAGUE: ClientScope = { kind: 'person', personId: 'per_2', deviceId: 'dev_2', tokenId: 'tok_2', secure: true };
const GENERAL = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'chat', instructions: '' } as unknown as ModeInfo;
const PAID = { routing: { allowPaidFallback: true } };
const MODES = ['secure', 'trust'] as const;

const textOf = (output: ToolOutput) => output.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

function rig(t: TestContext, mode: (typeof MODES)[number], waitMs = 5_000) {
  const h = rpcFixture({ table: createHandlerTable() });
  t.after(() => h.cleanup());
  const services = h.services as RuntimeServices;
  services.settings.update({ profile: { name: 'Mia' }, security: securityDefaults(mode) } as never);
  const sec = new Security({ services: () => services, waitMs });
  t.after(sec.follow());
  Object.assign(services, {
    security: sec, modes: { get: () => GENERAL }, secrets: { redact: (text: string) => text },
    devices: { self: () => ({ id: 'dev_desk', n: 1, name: 'Desk', kind: 'pc', status: 'online', self: true }), list: () => [], online: () => true },
  });
  const tom = h.org.add(agent('ag_tom', 'Tom'));
  const registry = new Registry({ services: () => services });
  services.tools = registry;
  for (const tool of settingsTools(h.server)) registry.register(tool);
  services.runs.start({ id: 'run_1', agentId: 'ag_tom', trigger: 'message' });
  let calls = 0;
  const as = (scope: ClientScope) => new TestClient(h.server, scope);
  return {
    ...h, services, sec, as,
    /** The agent's own `wf settings.update`. */
    wf: (params: object, scope = TOM) => as(scope).call('settings.update', params),
    tool: (args: Record<string, unknown>) => registry.call('settings.change', args, {
      ...localAgentTurn(services, tom, 'run_1'), mode: 'general', signal: new AbortController().signal, status: () => {},
    } as Omit<ToolContext, 'services'>, `c${++calls}`),
    paid: () => services.settings.get().routing.allowPaidFallback,
    /** Once the call has put its question: the one request that waits. */
    asked: async (): Promise<ApprovalRequest> => {
      for (let round = 0; round < 50 && !sec.requests().length; round += 1) await settle();
      const all = sec.requests();
      assert.equal(all.length, 1);
      return all[0]!;
    },
    todos: () => h.tasks.todos(50),
  };
}

/** One frame of that client asking for paid use, with the marks a phone's app puts on it: whether paid use was on after it, and what the client heard. */
async function frame(h: ReturnType<typeof rig>, scope: ClientScope, marks: object): Promise<[paid: boolean, said: string]> {
  const { raw } = h.as(scope);
  const reply = () => (raw.received as Array<{ id?: number; error?: { message: string } }>).find((one) => one?.id === 7);
  raw.send({ id: 7, method: 'settings.update', params: PAID, ...marks });
  for (let round = 0; round < 50 && !reply(); round += 1) await settle();
  const paid = h.paid();
  h.services.settings.update({ routing: { allowPaidFallback: false } });
  return [paid, reply()?.error?.message ?? ''];
}

for (const mode of MODES) {
  test(`${mode}: an agent's call puts paid use to the person as one click; the click switches it on and the call goes on`, async (t) => {
    const h = rig(t, mode);
    const call = h.wf(PAID);
    const request = await h.asked();
    assert.deepEqual([request.click, request.agentName, h.paid()], ['paid', 'Tom', false]);
    const [todo] = h.todos();
    assert.equal(todo!.title, 'Tom: I want to switch on paid use, so agents may also work where it costs money beyond your plans.');
    assert.equal(todo!.notes, PAID_WORDS, 'what the click means, whatever the mode');
    const options = (todo!.widget as unknown as { options: Array<{ value: string; label: string; more?: boolean }> }).options;
    assert.deepEqual(options, [{ value: 'once', label: 'Allow paid use' }, { value: 'decline', label: 'No' }], 'nothing lasting behind More');
    assert.deepEqual(answerOptions(request).map((option) => [option.answer, option.label]), [['once', 'Allow paid use'], ['decline', 'No']], 'Settings › Security offers the same two');
    await h.as(OWNER).call('security.answer', { id: request.id, answer: 'once' });
    await call;
    assert.equal(h.paid(), true);
    assert.deepEqual([h.sec.requests().length, h.tasks.get(todo!.id)?.status, h.wakeRows().length], [0, 'done', 0], 'answered, closed, nobody woken: the call was still there');
    assert.equal(securityOf(h.services.settings.get()).setup, securityDefaults(mode).setup, 'the setup switch is as it was');
  });

  test(`${mode}: "No" leaves paid use off and the agent hears it`, async (t) => {
    const h = rig(t, mode);
    const call = h.wf(PAID);
    const request = await h.asked();
    const refused = assert.rejects(call, /Mia declined "Switch on paid use"/);
    await h.as(OWNER).call('security.answer', { id: request.id, answer: 'decline' });
    await refused;
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 0]);
  });

  test(`${mode}: the click after the call gave up still does it; the agent is woken, and its same call asks nothing any more`, async (t) => {
    const h = rig(t, mode, 5);
    await assert.rejects(h.wf(PAID), /Paid use is off and only Mia switches it on, so the app asked Mia/);
    const request = await h.asked();
    assert.equal(h.paid(), false);
    await h.as(PHONE).call('security.answer', { id: request.id, answer: 'once' });
    assert.equal(h.paid(), true, 'the click on the phone is the change');
    assert.match(h.wakeRows().at(-1)!.note ?? '', /Mia answered my request "Switch on paid use": Allow paid use\. Paid use is on now\. I do not send the setting again/);
    if (mode === 'trust') await h.wf(PAID);
    assert.equal(h.sec.requests().length, 0);
  });

  test(`${mode}: settings.change asks the same; so does an agent of a linked PC or of another company`, async (t) => {
    const h = rig(t, mode, 5);
    const said = await h.tool({ set: { 'routing.allowPaidFallback': true } }).then(textOf, (error: Error) => error.message);
    assert.match(said, /only Mia switches it on, so the app asked Mia/);
    const own = await h.asked();
    assert.deepEqual([own.click, h.paid()], ['paid', false]);
    h.sec.answer(own.id, 'decline');
    const command = await h.tool({ call: { method: 'settings.update', params: PAID } }).then(textOf, (error: Error) => error.message);
    assert.match(command, /No Settings page has the command "settings\.update"/, 'the keys are set with set; as a command it is no way in');
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 0]);
    const guest = { name: 'settings.change', args: { set: { 'routing.allowPaidFallback': true } }, agentId: 'ag_far', agentName: 'Lena', runId: 'run_far', mode: 'general' };
    for (const [who, run] of [
      ['Lena (a linked PC)', () => runRemoteTool(h.services, { ...guest, callId: 'c_pc' } as never, 'dev_note', new AbortController().signal)],
      ['Lena (Side Shop)', () => runCompanyTool(h.services, { ...guest, callId: 'c_co', from: 'Side Shop' } as never, new AbortController().signal)],
    ] as const) {
      assert.match(await run().then(textOf, (error: Error) => error.message), /only Mia switches it on, so the app asked Mia/);
      const theirs = await h.asked();
      assert.deepEqual([theirs.click, theirs.agentName, h.paid()], ['paid', who, false], 'the person reads who asks, not an id');
      h.sec.answer(theirs.id, 'decline');
    }
  });

  test(`${mode}: a call that holds more is refused with how to split it, one that names no agent with who can ask`, async (t) => {
    const h = rig(t, mode);
    const before = JSON.stringify(h.services.settings.get());
    for (const params of [{ routing: { allowPaidFallback: true, costMode: 'best' } }, { ...PAID, preferences: { theme: 'dark' } }]) {
      await assert.rejects(h.wf(params), /only Mia switches it on, by a question of its own: I send settings\.update \{"routing":\{"allowPaidFallback":true\}\} with nothing else in it.* This call changed nothing\./, JSON.stringify(params));
    }
    assert.match(await h.tool({ set: { 'routing.allowPaidFallback': true, 'routing.costMode': 'best' } }).then(textOf, (error: Error) => error.message), /by a question of its own/);
    await assert.rejects(h.wf(PAID, SCRIPT), /This call names no agent, so there is nobody the app could ask Mia for\. .*"Allow paid use"/);
    assert.deepEqual([JSON.stringify(h.services.settings.get()), h.sec.requests().length], [before, 0]);
  });

  test(`${mode}: the person switches it on themselves, in the window and on the phone; with paid use on an agent's call is what it was`, async (t) => {
    const h = rig(t, mode, 5);
    for (const scope of [OWNER, PHONE]) {
      await h.wf(PAID, scope);
      assert.deepEqual([h.paid(), h.sec.requests().length], [true, 0]);
      h.services.settings.update({ routing: { allowPaidFallback: false } });
    }
    h.services.settings.update(PAID);
    const again = h.wf({ routing: { allowPaidFallback: true, costMode: 'best' } });
    if (mode === 'trust') {
      await again;
      assert.deepEqual([h.services.settings.get().routing.costMode, h.sec.requests().length], ['best', 0]);
    } else {
      await assert.rejects(again, /Change settings is closed|setup|Secure mode/i);
      assert.equal((await h.asked()).click, undefined, 'Secure mode asks as for any setting');
    }
  });
}

test('from the phone\'s app on another display than its own no yes to paid use counts, by any way; everything else does', async (t) => {
  for (const mode of MODES) {
    const h = rig(t, mode, 5);
    for (const params of [PAID, { routing: { allowPaidFallback: true, costMode: 'best' } }, { ...PAID, security: securityDefaults(mode) }]) {
      await assert.rejects(h.wf(params, ASIDE), /the person's own tap: in Autark on the phone's own screen, or on a PC\. Nothing was changed\./, JSON.stringify(params));
    }
    assert.deepEqual([h.paid(), h.services.settings.get().routing.costMode === 'best'], [false, false], 'nothing beside it either');
    await assert.rejects(h.wf(PAID));
    const { id, todoId } = await h.asked();
    await assert.rejects(h.as(ASIDE).call('security.answer', { id, answer: 'once' }), /the phone's own screen/);
    await assert.rejects(h.as(ASIDE).call('tasks.finish', { id: todoId, status: 'done', answer: { choice: 'once' } }), /the phone's own screen/, 'the to-do on the Tasks page');
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 1], 'the question still waits for the person');
    await h.as(ASIDE).call('security.answer', { id, answer: 'decline' });
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 0], '"No" spends nothing');
    await h.wf({ routing: { costMode: 'economy' } }, ASIDE);
    h.services.settings.update(PAID);
    await h.wf({ routing: { allowPaidFallback: true, costMode: 'best' } }, ASIDE);
    assert.equal(h.services.settings.get().routing.costMode, 'best', 'with paid use on nothing is asked');
    await h.wf({ routing: { allowPaidFallback: false } }, ASIDE);
    assert.equal(h.paid(), false);
  }
});

test('right after an agent\'s step on the phone\'s own screen a yes to paid use asks for one more tap, by any way; everything else counts as ever', async (t) => {
  for (const mode of MODES) {
    const h = rig(t, mode, 5);
    for (const params of [PAID, { routing: { allowPaidFallback: true, costMode: 'best' } }, { ...PAID, security: securityDefaults(mode) }]) {
      await assert.rejects(h.wf(params, AFTER_AGENT), /Nothing was changed\. Try again 10 seconds after the agent stops, or use your PC\.$/, JSON.stringify(params));
    }
    assert.deepEqual([h.paid(), h.services.settings.get().routing.costMode === 'best'], [false, false], 'nothing beside it either');
    await assert.rejects(h.wf(PAID));
    const { id, todoId } = await h.asked();
    await assert.rejects(h.as(AFTER_AGENT).call('security.answer', { id, answer: 'once' }), /Try again 10 seconds after the agent stops/);
    await assert.rejects(h.as(AFTER_AGENT).call('tasks.finish', { id: todoId, status: 'done', answer: { choice: 'once' } }), /Try again 10 seconds after the agent stops/, 'the to-do on the Tasks page');
    assert.deepEqual([h.paid(), h.sec.requests().length, h.tasks.get(todoId!)?.status], [false, 1, 'open'], 'the question stays there for that tap');
    await h.as(PHONE).call('security.answer', { id, answer: 'once' });
    assert.deepEqual([h.paid(), h.sec.requests().length], [true, 0], 'and that tap is the yes');
    await h.wf({ routing: { allowPaidFallback: true, costMode: 'best' } }, AFTER_AGENT);
    assert.equal(h.services.settings.get().routing.costMode, 'best', 'with paid use on nothing is asked');
    await h.wf({ routing: { allowPaidFallback: false } }, AFTER_AGENT);
    await h.wf({ routing: { costMode: 'economy' } }, AFTER_AGENT);
    assert.deepEqual([h.paid(), h.services.settings.get().routing.costMode], [false, 'economy']);
    await assert.rejects(h.wf(PAID));
    await h.as(AFTER_AGENT).call('security.answer', { id: (await h.asked()).id, answer: 'decline' });
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 0], '"No" spends nothing');
  }
});

test('a paid question that another PC holds gets no yes from there either: it is refused before it travels', async (t) => {
  const h = rig(t, 'trust', 5);
  await assert.rejects(h.wf(PAID));
  const { id, todoId } = await h.asked();
  const calls: unknown[] = [];
  Object.assign(h.services.security, { answer: () => { calls.push('held elsewhere'); throw new WorkforceError('not_found', 'This request is no longer waiting.', { details: { id } }); } });
  await assert.rejects(h.as(ASIDE).call('tasks.finish', { id: todoId, status: 'done', answer: { choice: 'once' } }), /the phone's own screen/);
  await assert.rejects(h.as(AFTER_AGENT).call('tasks.finish', { id: todoId, status: 'done', answer: { choice: 'once' } }), /Try again 10 seconds after the agent stops/);
  assert.deepEqual([calls, h.tasks.get(todoId!)?.status], [[], 'open']);
});

test('the mark comes with one call of a phone and takes only this away; no other session is touched by it', async (t) => {
  const h = rig(t, 'trust', 5);
  const sent = async (scope: ClientScope, aside: unknown): Promise<unknown> => {
    const [paid, said] = await frame(h, scope, aside === undefined ? {} : { aside });
    return [paid, /the phone's own screen/.test(said)];
  };
  assert.deepEqual(await sent(PHONE, true), [false, true]);
  assert.deepEqual(await sent(PHONE, undefined), [true, false], 'the same phone on its own screen');
  assert.deepEqual(await sent(PHONE, 'yes'), [true, false]);
  assert.deepEqual(await sent(OWNER, true), [true, false], 'the window on a PC has no such display');
});

test('what the phone\'s app says about the last tap holds for that one call; a tap sent over ADB is an agent\'s only when this PC sent it', async (t) => {
  const h = rig(t, 'trust', 5);
  const sent = async (scope: ClientScope, marks: object): Promise<unknown> => {
    const [paid, said] = await frame(h, scope, marks);
    return [paid, /Try again 10 seconds after the agent stops/.test(said)];
  };
  assert.deepEqual(await sent(PHONE, { tap: 'agent' }), [false, true]);
  assert.deepEqual(await sent(PHONE, {}), [true, false], 'the next tap, and every app that knows no such mark');
  for (const tap of ['person', true, null]) assert.deepEqual(await sent(PHONE, { tap }), [true, false], `a word this PC does not know: ${tap}`);
  assert.deepEqual(await sent(OWNER, { tap: 'agent' }), [true, false], 'the window on a PC has no such mark');
  assert.match((await frame(h, PHONE, { aside: true, tap: 'agent' }))[1], /the phone's own screen/, 'on another display one more tap would not help');
  assert.deepEqual(await sent(PHONE, { tap: 'sent' }), [true, false], 'this PC pressed nothing: the person\'s own mirrored phone');
  await adbTouch(async () => {});
  assert.deepEqual(await sent(PHONE, { tap: 'sent' }), [false, true], 'this PC has just pressed');
  assert.deepEqual(await sent(PHONE, {}), [true, false], 'and a finger after it is the person\'s');
});

test('switching paid use off, or back to its default, is every agent\'s in Trust AI mode', async (t) => {
  const h = rig(t, 'trust');
  for (const off of [false, null]) {
    h.services.settings.update(PAID);
    await h.wf({ routing: { allowPaidFallback: off, costMode: 'economy' } });
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 0], String(off));
  }
});

test('no mode, switch or start answers it; paid use switched on another way does, in Secure mode too', async (t) => {
  const h = rig(t, 'secure', 5);
  await assert.rejects(h.wf(PAID));
  const request = await h.asked();
  const security = (patch: object) => h.services.settings.update({ security: { ...securityOf(h.services.settings.get()), ...patch } } as never);
  for (const patch of [{ setup: 'yes' }, { mode: 'trust' }, { mode: 'secure' }]) {
    security(patch);
    await settle();
    assert.deepEqual([h.sec.requests().map((one) => one.id), h.paid()], [[request.id], false], JSON.stringify(patch));
  }
  security({ mode: 'trust' });
  h.sec.reconcile();
  assert.deepEqual([h.sec.requests().map((one) => one.id), h.paid()], [[request.id], false], 'a start in Trust AI mode neither');
  security({ mode: 'secure' });
  await h.wf(PAID, OWNER);
  await settle();
  assert.equal(h.sec.requests().length, 0);
  const closed = h.tasks.get(request.todoId!)!;
  assert.equal(closed.status, 'done');
  assert.match(JSON.stringify(closed), /Paid use is on now/);
  assert.match(h.wakeRows().at(-1)!.note ?? '', /^Paid use is on now, so "Switch on paid use" needs no answer any more\. I do not send the setting again/);
});

test('one click answers every agent that asked for it', async (t) => {
  const h = rig(t, 'trust', 5);
  h.org.add(agent('ag_eva', 'Eva'));
  await assert.rejects(h.wf(PAID));
  await assert.rejects(h.wf(PAID, { kind: 'owner', agentId: 'ag_eva' }));
  const [first] = h.sec.requests();
  assert.equal(h.sec.requests().length, 2);
  await h.as(OWNER).call('security.answer', { id: first!.id, answer: 'once' });
  await settle();
  assert.deepEqual([h.paid(), h.sec.requests().length], [true, 0]);
});

test('only the person says yes: no agent, script or colleague, and there is no "Always"', async (t) => {
  for (const mode of MODES) {
    const h = rig(t, mode, 5);
    await assert.rejects(h.wf(PAID));
    const { id, todoId } = await h.asked();
    for (const scope of [TOM, SCRIPT]) await assert.rejects(h.as(scope).call('security.answer', { id, answer: 'once' }), /person themselves|own step/, `${mode}: ${JSON.stringify(scope)}`);
    for (const method of ['tasks.save', 'todos.done']) await h.as(TOM).call(method, { id: todoId, status: 'done' }).catch(() => undefined);
    for (const answer of ['once', 'setting'] as const) {
      assert.throws(() => withCaller({ scope: COLLEAGUE } as never, () => h.sec.answer(id, answerAs(COLLEAGUE, answer))), /the person whose Autark this is/, `a colleague's ${answer}`);
    }
    await assert.rejects(h.as(OWNER).call('security.answer', { id, answer: 'setting' }), /no "Always"/);
    await assert.rejects(h.as(OWNER).call('security.answer', { id, answer: 'place' }));
    assert.deepEqual([h.paid(), h.sec.requests().length], [false, 1], mode);
    h.sec.answer(id, 'once'); // as another PC of the person hands their click over (answer-relay.ts serveAnswer): no session here
    assert.equal(h.paid(), true);
  }
});
