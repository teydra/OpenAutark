// The agent's Moonwalk entry point with a scripted tab and provider. No real accounts, browser or network.
// Owns: where the job runs, what it may send or return, and when it must not start. Never: retests the page driver.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { MoonView } from '../../../src/shared/model/moon-call.ts';
import type { MoonPermit } from '../../../src/shared/model/moon-permit.ts';
import type { MoonwalkJob } from '../../../src/shared/model/moonwalk.ts';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import { moonTool } from '../../../src/runtime/browser/moon-tool.ts';
import { Places } from '../../../src/runtime/browser/place.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { needsOf } from '../../../src/runtime/security/tool-gate.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, plan, provider } from '../moonwalk/ask-company.ts';
import { cleanupB055, scriptBrowser, textOf, toolCtx } from './b055-fakes.ts';

after(cleanupB055);

const url = 'https://shop.test/orders';
const job = 'How many orders are open?';
const page: MoonView = {
  id: 1, head: 'Orders', lines: ['3 orders are open', 'Private: test-marker'], raw: url, url,
  focus: null, ask: false, dialog: null, pending: false, things: [],
};

test('a browser tool for local agent turns, with the tab gate or the site of its optional start URL', () => {
  const tool = browserTools(scriptBrowser().browser).find((t) => t.name === 'browser.moonwalk')!;
  assert.equal(tool.localAgentOnly, true);
  assert.equal(tool.remote, undefined);
  assert.deepEqual(tool.hideArgs, ['job', 'url', 'send']);
  assert.deepEqual(Object.keys(tool.inputSchema.properties as object).sort(), ['human', 'job', 'send', 'tab', 'url', 'where']);
  assert.equal(tool.inputSchema.additionalProperties, false);
  const { ctx } = toolCtx();
  const gate = (args: Record<string, unknown>) => {
    const action = tool.describe!(args, ctx);
    assert.equal(action.external, true);
    assert.doesNotMatch(action.summary, /orders/i);
    return needsOf(tool, args, action, { agentId: ctx.agent.id });
  };
  assert.deepEqual(gate({ job }), [{ capability: 'web', web: 'tab' }]);
  assert.deepEqual(gate({ job, url }), [{ capability: 'web', site: 'shop.test' }]);
});

test('one job in this chat on the chosen tab; the model and the report get no private value', async () => {
  const t = toolCtx({ side: async ({ moon }) => {
    const op = moon!.call.op;
    return { ok: true, tab: 'web-1', moon: op === 'look' || op === 'go' ? { view: page } : {} };
  } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const spend: number[] = [];
  Object.assign(h.services, {
    host: t.services.host, secrets: { redact: (s: string) => s.replaceAll('test-marker', '[masked]') },
    spend: { record: ({ amount }: { amount: number }) => spend.push(amount) },
  });
  const told: string[] = [];
  const header: Array<string | undefined> = [];
  const ctx = { ...t.ctx, services: h.services, status: (note: string) => { told.push(note); }, doing: (line: string | undefined) => { header.push(line); } };
  const running: MoonwalkJob[][] = [];
  const mock = provider(() => {
    running.push(moonLiveOf(h.services).state().jobs);
    return answered('= "Three orders. test-marker" "3 orders are open"');
  });
  const own = scriptBrowser();
  const places = new Places();
  const tool = moonTool(own.browser, places, { fetch: mock.fetch, pause: noPause });
  const out = await tool.run({ job, url, where: 'chat', tab: 'web-1', human: true }, ctx);
  assert.equal(places.of(ctx, {}), 'chat');
  assert.equal(own.launches.length, 0);
  assert.ok(t.sideCalls.every((c) => c.agent.id === ctx.agent.id && c.space === 'chat:ch_1' && c.tab === 'web-1'));
  assert.equal(new Set(t.sideCalls.map((c) => c.moon!.job)).size, 1);
  const calls = t.sideCalls.map((c) => c.moon!.call);
  assert.deepEqual(calls[0], { op: 'begin', human: true });
  assert.deepEqual(calls.find((c) => c.op === 'go'), { op: 'go', url, passed: true });
  assert.deepEqual(calls.at(-1), { op: 'end' });
  assert.equal(mock.sent.length, 1);
  assert.doesNotMatch(JSON.stringify(mock.sent[0]!.body), /test-marker/);
  assert.match(JSON.stringify(mock.sent[0]!.body), /3 orders are open/);
  assert.match(textOf(out), /Worker said: "Three orders\. \[masked\]"/);
  assert.match(textOf(out), /Cited text: "3 orders are open"/);
  assert.doesNotMatch(JSON.stringify(out), /test-marker|messages|key-of-/);
  const info = out.structured as { end: string; ms: number; dollars: number; calls: number };
  assert.equal(info.end, 'answer');
  assert.equal((out.structured as { finalAction: string }).finalAction, 'unconfirmed');
  assert.equal(out.effect?.status, 'unknown');
  assert.equal(info.calls, 1);
  assert.ok(info.ms >= 0);
  assert.equal(info.dollars, spend[0] ?? 0);
  // The person sees which agent works, where and at what step; the agent's order and answer stay out of that list.
  assert.deepEqual(told, ['opening shop.test', 'reading shop.test']);
  assert.deepEqual(header, ['opening shop.test', 'reading shop.test', undefined], 'the chat header says the same and lets go at the end');
  const [{ startedAt, id, ...seen }] = running[0]!;
  assert.deepEqual(seen, { agentId: 'ag_ada', agent: 'Ada', tab: 'web-1', step: 'reading shop.test' });
  assert.deepEqual(moonLiveOf(h.services).state().jobs, []);
  assert.doesNotMatch(JSON.stringify(h.events), /orders are open|Three orders/);
});

test('the person stops an agent\'s job from the window: nothing more is pressed and the agent hears who it was', async () => {
  const t = toolCtx({ side: async ({ moon }) => ({ ok: true, moon: moon!.call.op === 'look' ? { view: page } : {} }) });
  const h = await company([entered('acc_key', 'anthropic')]);
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => {
    moonLiveOf(h.services).stop();
    return answered('k Tab\n= "Finished."');
  });
  const out = await moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause }).run({ job, where: 'chat' }, ctx);
  assert.match(textOf(out), /STOPPED: The person stopped this job\./);
  assert.ok(t.sideCalls.every((c) => c.moon!.call.op !== 'do'));
  assert.equal(t.sideCalls.at(-1)?.moon!.call.op, 'end');
  assert.deepEqual(moonLiveOf(h.services).state().jobs, []);
});

/** Ask waits for the person's yes, and they press Stop instead. Returns what ended the wait. */
const stoppedWait = (services: Parameters<typeof moonLiveOf>[0], signal: AbortSignal) => new Promise<string>((resolve) => {
  const late = setTimeout(resolve, 1000, 'nobody ended the wait');
  signal.addEventListener('abort', () => { clearTimeout(late); resolve('stop'); }, { once: true });
  moonLiveOf(services).stop();
});

test('the person stops a job that waits for their yes: the wait ends at once and nothing is pressed', async () => {
  const next = { n: 100, i: 0, kind: '', state: '', name: 'Next', what: 'Next', how: '', to: '', enter: null };
  const view: MoonView = { ...page, lines: ['[100 Next]'], things: [next] };
  const t = toolCtx({ side: async ({ moon }) => {
    const { op } = moon!.call;
    if (op === 'aim') return { ok: true, moon: { target: { role: 'button', name: 'Send', url } } };
    return { ok: true, moon: op === 'look' || op === 'settle' ? { view } : {} };
  } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const ended: string[] = [];
  Object.assign(h.services, {
    host: t.services.host, secrets: t.services.secrets,
    security: {
      check: () => 'ask',
      gate: async ({ signal }: { signal: AbortSignal }) => {
        ended.push(await stoppedWait(h.services, signal));
        return { ok: false, text: 'Still waiting for approval.' };
      },
    },
  });
  const mock = provider(({ body }) => answered(JSON.stringify(body.messages).includes('TODAY:') ? '100\n= "Sent."' : 'harmless'));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
  const out = await tool.run({ job, where: 'chat' }, { ...t.ctx, services: h.services });
  assert.deepEqual(ended, ['stop']);
  assert.match(textOf(out), /STOPPED: The person stopped this job\./);
  assert.ok(t.sideCalls.every((c) => c.moon!.call.op !== 'do'));
  assert.equal(t.sideCalls.at(-1)?.moon!.call.op, 'end');
  assert.deepEqual(moonLiveOf(h.services).state().jobs, []);
});

test('a shared tab asks to leave: keep the question open without passing it to a worker', async () => {
  for (const where of ['chat', 'global']) {
    for (const at of ['open', 'go', 'look', 'settle']) {
      const question: MoonView = { ...page, ask: true, dialog: { type: 'beforeunload', text: 'Unsaved test-marker' } };
      let first = true;
      const t = toolCtx({ side: async ({ moon }) => {
        const { op } = moon!.call;
        if (op !== 'look' && op !== 'go' && op !== 'settle') return { ok: true, moon: {} };
        const here = first ? 'open' : op;
        first = false;
        return { ok: true, moon: { view: here === at ? question : page } };
      } });
      const h = await company([entered('acc_key', 'anthropic')]);
      const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
      const mock = provider(({ body }) => answered(JSON.stringify(body.messages).includes('TODAY:') ? 'k Tab\n= "Finished."' : 'harmless'));
      const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
      const run = tool.run({ job, where, ...(at === 'go' ? { url } : {}) }, ctx);
      if (at === 'open') {
        await assert.rejects(run, { code: 'conflict', message: /unsaved work/ });
      } else {
        const out = await run;
        assert.match(textOf(out), /STOPPED: .*unsaved work/, at);
        assert.doesNotMatch(textOf(out), /Finished|test-marker/);
      }
      const calls = t.sideCalls.map((c) => c.moon!.call);
      assert.equal(calls.at(-1)?.op, 'end');
      assert.deepEqual(calls.flatMap((c) => c.op === 'do' ? [c.step.do] : []), at === 'settle' ? ['key'] : [], at);
      assert.doesNotMatch(JSON.stringify(mock.sent), /Unsaved test-marker/);
      if (at !== 'settle') assert.equal(mock.sent.length, 0, at);
    }
  }
});

// A field outside a form with no messaging words: Ask needs the submit marker from s. The checks call every press `verdict`.
async function composer(first: string, refusal?: string, stop?: AbortController, to = '', verdict = 'harmless', send?: MoonPermit, name = 'Next', waits = false) {
  const events: string[] = [];
  const steps: string[] = [];
  const draft = { n: 101, i: 1, kind: 'field', state: 'empty', name: 'Draft', what: 'Draft', how: '', to: '', enter: null };
  const view: MoonView = {
    ...page, head: 'Notes', lines: [`[100 ${name}] [field 101 Draft]`], focus: draft.n,
    things: [{ ...draft, n: 100, i: 0, name, what: name, state: '', kind: '', to }, draft],
  };
  const t = toolCtx({ side: async ({ moon }) => {
    const { call } = moon!;
    if (stop && call.op === 'do' && (!send || call.step.do === 'press')) {
      events.push('moving');
      stop.abort();
      events.push('input returned');
      return { ok: false, error: 'Driver interrupted.' };
    }
    if (stop && call.op === 'end') {
      events.push('ending');
      await new Promise<void>((resolve) => setImmediate(resolve));
      events.push('released');
    }
    if (call.op === 'aim') {
      const target = call.n === draft.n || call.n === undefined
        ? { role: 'textbox', name: draft.name, inputType: 'text', inForm: false, focusEditable: false, url }
        : { role: 'button', name: 'Send', url };
      return { ok: true, moon: { target } };
    }
    if (call.op === 'do' && call.step.do === 'type') draft.state = '"Hello"';
    return { ok: true, moon: call.op === 'look' || call.op === 'settle' ? { view } : {} };
  } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const asked: string[] = [];
  Object.assign(h.services, {
    host: t.services.host, secrets: { redact: (s: string) => s.replaceAll('test-marker', '[masked]') },
    security: {
      check: () => refusal ? 'ask' : 'open',
      gate: async ({ capability, summary, signal }: { capability: string; summary: string; signal: AbortSignal }) => {
        asked.push(capability + ': ' + summary);
        if (waits) events.push(await stoppedWait(h.services, signal));
        return { ok: false, text: refusal };
      },
    },
  });
  const workers: string[] = [];
  const mock = provider(({ body }) => {
    const input = JSON.stringify(body.messages);
    if (!input.includes('TODAY:')) return answered(verdict); // both independent checks agree
    workers.push(input);
    return answered(workers.length === 1 ? first : refusal ? '= "Sent."' : 'x "Stopped."');
  });
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
  const out = await tool.run({ job: 'Send Hello.', where: 'chat', human: !!stop, send }, {
    ...t.ctx, signal: stop?.signal ?? t.ctx.signal, services: h.services, status: (step: string) => { steps.push(step); },
  });
  events.push('tool returned');
  assert.deepEqual(moonLiveOf(h.services).state().jobs, []);
  const calls = t.sideCalls.map((c) => c.moon!.call);
  assert.equal(calls.at(-1)?.op, 'end');
  const inputs = calls.flatMap((c) => c.op === 'do' ? [c.step.do] : []);
  const permits = calls.flatMap((c) => c.op === 'do' && c.step.permit ? [c.step.permit] : []);
  return { asked, workers, inputs, permits, out, events, steps };
}

test('a worker answer is never a delivery receipt, with or without a page quote', async () => {
  for (const line of ['= "Sent."', '= "Gesendet." "Draft"', '= "Envoyé." "Next"']) {
    const { workers, inputs, out } = await composer(line);
    assert.deepEqual(inputs, []);
    assert.equal(workers.length, 1);
    assert.equal(out.effect?.status, 'unknown');
    const info = out.structured as { end: string; finalAction: string };
    assert.equal(info.end, 'answer');
    assert.equal(info.finalAction, 'unconfirmed');
    assert.match(textOf(out), /ANSWER \(no final action confirmed\)/);
    assert.match(textOf(out), /No input steps recorded/);
    assert.doesNotMatch(textOf(out), /DONE:/);
  }
});

test('a gate refusal stops queued commands and later workers, keeping the previous input and redacting the reason', async () => {
  const { asked, workers, inputs, out } = await composer('t 101 "Hello"\n100\nk Enter\n= "Sent."', 'Declined: test-marker');
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /^message: .*click "Send"/);
  assert.equal(workers.length, 1);
  assert.deepEqual(inputs, ['type']);
  assert.equal((out.structured as { end: string }).end, 'stopped');
  assert.match(textOf(out), /STOPPED: Declined: \[masked\]/);
  assert.match(textOf(out), /What was done: wrote "Hello" into "Draft"/);
  assert.doesNotMatch(JSON.stringify(out), /Sent\.|test-marker/);
});

test('s submits even in a custom single-line field: Ask sees the split Enter, the tab only gets the draft', async () => {
  const { asked, workers, inputs, out } = await composer('s 101 "Hello"\n100\n= "Sent."', 'Still waiting for approval.');
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /^message: .*press Enter "Draft".*marks it as submit/);
  assert.deepEqual(inputs, ['type']);
  assert.equal(workers.length, 1);
  assert.match(textOf(out), /STOPPED: Still waiting for approval/);
  assert.match(textOf(out), /What was done: wrote "Hello" into "Draft"/);
});

test('a press that can not be taken back never leaves the preview: the draft stands there and the agent makes it', async () => {
  for (const [last, left] of [
    ['k Enter', /READY: I left "Enter" \(key, pressed in the field "Draft"\) undone/],
    ['k Shift+Return', /READY: I left "[^"]+" \([^)]*\) undone/],
    ['100', /READY: I left "Next" undone/],
  ] as const) {
    const { asked, workers, inputs, out } = await composer('t 101 "Hello"\n' + last + '\n= "Sent."', undefined, undefined, '', 'final yes');
    assert.equal(asked.length, 0, last);
    assert.deepEqual(inputs, ['type'], last);
    assert.equal(workers.length, 1, last);
    assert.equal((out.structured as { end: string }).end, 'ready', last);
    assert.match(textOf(out), left, last);
    assert.doesNotMatch(textOf(out), /Sent\./, last);
  }
});

const HELLO = { button: 'Send', to: 'Ben', fields: [{ text: 'Hello' }] };

test('the one press the agent allows goes to the tab with its permission, and the result claims no delivery', async () => {
  const { inputs, permits, workers, out } = await composer('t 101 "Hello"\n100\n100\n= "Sent."', undefined, undefined, '', 'final yes', HELLO, 'Send');
  assert.deepEqual(inputs, ['type', 'press']);
  assert.deepEqual(permits, [HELLO]);
  assert.equal(workers.length, 1);
  const info = out.structured as { end: string; finalAction: string };
  assert.equal(info.end, 'pressed');
  assert.equal(info.finalAction, 'unconfirmed');
  assert.equal(out.effect?.status, 'unknown');
  assert.match(textOf(out), /PRESSED ONCE: "Send" was pressed once\. Nobody has checked whether it worked/);
  assert.doesNotMatch(textOf(out), /Sent\./);
});

test('a stop while the allowed press is on its way keeps the report of that press', async () => {
  const { inputs, permits, workers, out } = await composer('t 101 "Hello"\n100\n100', undefined, new AbortController(), '', 'final yes', HELLO, 'Send');
  assert.deepEqual(inputs, ['type', 'press']);
  assert.deepEqual(permits, [HELLO]);
  assert.equal(workers.length, 1);
  assert.equal((out.structured as { end: string }).end, 'pressed');
  assert.match(textOf(out), /PRESSED ONCE: "Send" was pressed once, but it is not certain that the page received it/);
});

test('a refused app gate also stops the allowed press', async () => {
  const { asked, inputs, out } = await composer('t 101 "Hello"\n100\n100', 'Declined.', undefined, '', 'final yes', HELLO, 'Send');
  assert.equal(asked.length, 1);
  assert.deepEqual(inputs, ['type']);
  assert.equal((out.structured as { end: string }).end, 'stopped');
  assert.match(textOf(out), /STOPPED: Declined\./);
  assert.match(textOf(out), /"Send" was not pressed: the job ended before it\./);
});

test('the person stops while the allowed press waits for their yes: the wait ends at once and it is told as not pressed', async () => {
  const { asked, inputs, permits, out, events } = await composer('t 101 "Hello"\n100\n100', 'Still waiting for approval.', undefined, '', 'final yes', HELLO, 'Send', true);
  assert.equal(asked.length, 1);
  assert.match(asked[0]!, /^message: .*click "Send"/);
  assert.deepEqual(events, ['stop', 'tool returned']);
  assert.deepEqual(inputs, ['type']);
  assert.deepEqual(permits, []);
  assert.equal((out.structured as { end: string }).end, 'stopped');
  assert.match(textOf(out), /STOPPED: The person stopped this job\./);
  assert.match(textOf(out), /"Send" was not pressed: the job ended before it\./);
  assert.doesNotMatch(textOf(out), /PRESSED ONCE|was pressed once/);
});

test('the steps of an allowed press name its button, never what stands in the letter or who gets it', async () => {
  const { inputs, steps } = await composer('t 101 "Hello"\n100\n100', undefined, undefined, '', 'final yes', HELLO, 'Send');
  assert.deepEqual(inputs, ['type', 'press']);
  assert.deepEqual(steps, ['reading shop.test', 'writing into "Draft"', 'checking "Send" first', 'pressing "Send"']);
});

test('the press an agent allows is named before it runs, and holds no secret', async () => {
  const { ctx } = toolCtx();
  const tool = moonTool(scriptBrowser().browser, new Places());
  const send = { button: 'Send', to: 'ben@example.com', toField: 'To', fields: [{ name: 'Message', text: 'Hi' }] };
  assert.match(tool.describe!({ job, send }, ctx).summary, /It may press "Send" once$/);
  assert.doesNotMatch(tool.describe!({ job, send }, ctx).summary, /ben@example|Hi\b/);
  const secret = 'secret://sec_test';
  for (const wrong of [
    { ...send, button: secret }, { ...send, to: secret }, { ...send, toField: secret },
    { ...send, fields: [{ text: secret }] }, { ...send, fields: [{ name: secret, text: 'Hi' }] }, { ...send, also: [secret] },
  ]) await assert.rejects(tool.run({ job, send: wrong }, ctx), { code: 'bad_request' });
});

test('only a button that does nothing but send can be allowed', async () => {
  const { ctx, sideCalls } = toolCtx();
  const tool = moonTool(scriptBrowser().browser, new Places());
  for (const button of ['Next', 'OK', 'Delete', 'Löschen', 'Pay now', 'Send money', 'Send to all', 'Send and archive', 'Log out', 'Publish']) {
    await assert.rejects(tool.run({ job, send: { button, to: 'Ben', fields: [{ text: 'Hi' }] } }, ctx),
      { code: 'bad_request', message: /presses only a button that does nothing but send/ }, button);
  }
  assert.deepEqual(sideCalls, []);
});

test('the preview leaves the clipboard alone, including copy and cut in the agent tab', async () => {
  for (const keys of ['Control+C', 'Cmd+X', 'Strg+V', 'Ctrl+Ins', 'Shift+Insert', 'Shift+Del']) {
    const { workers, inputs } = await composer('k ' + keys);
    assert.deepEqual(inputs, [], keys);
    assert.equal(workers.length, 2, keys);
    assert.match(workers[1]!, /NOT DONE: No files, logins or clipboard shortcuts/, keys);
  }
});

test('a double-click in the preview never reaches the tab and the worker hears why', async () => {
  const { workers, inputs } = await composer('o 100');
  assert.deepEqual(inputs, []);
  assert.equal(workers.length, 2);
  assert.match(workers[1]!, /NOT DONE: No double-clicks in this preview/);
});

test('what publishes on GOTCHA when it is opened stays closed: no start there, no press on a link to it', async () => {
  const { ctx } = toolCtx();
  const tool = moonTool(scriptBrowser().browser, new Places());
  for (const address of ['https://gotcha.openautark.com/do/x', 'gotcha.openautark.com/do/x', 'http://GOTCHA.openautark.com:8080//%64o.md/x']) {
    assert.throws(() => tool.describe!({ job, url: address }, ctx), /writes on GOTCHA/, address);
    await assert.rejects(tool.run({ job, url: address }, ctx), /writes on GOTCHA/, address);
  }
  assert.equal(tool.describe!({ job, url: 'https://gotcha.openautark.com/find/x' }, ctx).resource, 'gotcha.openautark.com');
  const { workers, inputs } = await composer('100', undefined, undefined, 'https://gotcha.openautark.com/do/x');
  assert.deepEqual(inputs, []);
  assert.equal(workers.length, 2);
  assert.match(workers[1]!, /NOT DONE: This address writes on GOTCHA/);
});

test('a work stand-in alone is not the measured check pair; no page or model call, even for a read', async () => {
  const t = toolCtx({ side: async () => ({ ok: false }) });
  const h = await company([plan('acc_plan', 'codex')]);
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => answered(''));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
  await assert.rejects(tool.run({ job, where: 'chat' }, ctx), /Sonnet/);
  assert.equal(t.sideCalls.length, 0);
  assert.equal(mock.sent.length, 0);
});

test('no secrets, private URLs, local files, empty jobs or cancelled work', async () => {
  const { ctx } = toolCtx();
  const tool = moonTool(scriptBrowser().browser, new Places());
  for (const args of [{ job: ' ' }, { job: 'Use secret://sec_test' }, { job, url: 'https://name:pass@shop.test' }, { job, url: 'file:///local' }]) {
    await assert.rejects(tool.run(args, ctx), { code: 'bad_request' });
  }
  await assert.rejects(tool.run({ job }, { ...ctx, signal: AbortSignal.abort() }), { code: 'cancelled' });
});

test('an unreadable tab is released even when the first look failed', async () => {
  const t = toolCtx({ side: async ({ moon }) => moon!.call.op === 'look'
    ? { ok: false, error: 'The person took over.', personActive: true } : { ok: true, moon: {} } });
  const h = await company([entered('acc_key', 'anthropic')]);
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => answered(''));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch });
  await assert.rejects(tool.run({ job, where: 'global' }, ctx), { code: 'conflict' });
  assert.deepEqual(t.sideCalls.map((c) => c.moon!.call.op), ['begin', 'look', 'end']);
  assert.equal(mock.sent.length, 0);
});

test('Sonnet alone does not start the browser either', async () => {
  const t = toolCtx({ side: async () => ({ ok: false }) });
  const h = await company([entered('acc_key', 'anthropic')]);
  const models = h.services.catalog.list().filter((model) => !model.model.includes('haiku'));
  Object.assign(h.services.catalog, { list: () => models });
  const ctx = { ...t.ctx, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => answered(''));
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch });
  await assert.rejects(tool.run({ job, where: 'chat' }, ctx), /Haiku/);
  assert.equal(t.sideCalls.length, 0);
  assert.equal(mock.sent.length, 0);
});

test('a stop during a model call ends the job without executing its late commands', async () => {
  const t = toolCtx({ side: async ({ moon }) => ({ ok: true, moon: moon!.call.op === 'look' ? { view: page } : {} }) });
  const h = await company([entered('acc_key', 'anthropic')]);
  const stop = new AbortController();
  const ctx = { ...t.ctx, signal: stop.signal, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
  const mock = provider(() => {
    stop.abort();
    return answered('k Tab\n= "Finished."');
  });
  const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch, pause: noPause });
  const out = await tool.run({ job, where: 'chat' }, ctx);
  assert.match(textOf(out), /STOPPED:/);
  assert.equal(mock.sent.length, 1);
  assert.ok(t.sideCalls.every((c) => c.moon!.call.op !== 'do'));
  assert.equal(t.sideCalls.at(-1)?.moon!.call.op, 'end');
});

test('Stop interrupts pointer travel and typing, waits for the driver and leaves later commands alone', async () => {
  for (const [command, kind] of [['100', 'press'], ['t 101 "Hello"', 'type']] as const) {
    const { inputs, events, out } = await composer(command + '\nk Tab\n= "Sent."', undefined, new AbortController());
    assert.deepEqual(inputs, [kind]);
    assert.deepEqual(events, ['moving', 'ending', 'input returned', 'released', 'tool returned']);
    assert.equal((out.structured as { end: string }).end, 'stopped');
    assert.match(textOf(out), /STOPPED: .*Check the tab/);
    assert.doesNotMatch(textOf(out), /Driver interrupted|Sent\./);
  }
});

test('Stop while opening waits for begin but interrupts the first look, without starting a worker', async () => {
  for (const at of ['begin', 'look']) {
    const stop = new AbortController();
    const events: string[] = [];
    const t = toolCtx({ side: async ({ moon }) => {
      const { op } = moon!.call;
      events.push(op);
      if (op === at) {
        stop.abort();
        events.push('returned');
      }
      return { ok: true, moon: op === 'look' ? { view: page } : {} };
    } });
    const h = await company([entered('acc_key', 'anthropic')]);
    const ctx = { ...t.ctx, signal: stop.signal, services: Object.assign(h.services, { host: t.services.host, secrets: t.services.secrets }) };
    const mock = provider(() => answered(''));
    const tool = moonTool(scriptBrowser().browser, new Places(), { fetch: mock.fetch });
    await assert.rejects(tool.run({ job, where: 'chat' }, ctx), { code: 'cancelled' });
    assert.deepEqual(events, at === 'begin' ? ['begin', 'returned', 'end'] : ['begin', 'look', 'end', 'returned']);
    assert.equal(mock.sent.length, 0);
  }
});
