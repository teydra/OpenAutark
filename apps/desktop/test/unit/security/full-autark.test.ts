// Full Autark (runtime/security/full-autark.ts, rpc/handlers/full-autark.ts): only the person signs, with a real drawing and
// in Trust AI mode; the drawing is shown to a person's session alone; who leads; and the line its managers read beside the
// Trust AI one (context/environment.ts aroundSection).
// Owns: these assertions only. Never: the next turn (agents/go-on.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/full-autark.ts';
import { register as registerSystem } from '../../../src/runtime/rpc/handlers/system.ts';
import { fullAutark, inFullAutark, leads, strokesOf } from '../../../src/runtime/security/full-autark.ts';
import { aroundSection } from '../../../src/runtime/context/environment.ts';
import { companyPage } from '../../../src/runtime/context/company-page.ts';
import { cleanTemplate, HOW_FILES } from '../../../src/runtime/context/templates.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { drawnEnough, FULL_AUTARK_WORDS, MAX_POINTS, MAX_STROKES, type FullAutarkState } from '../../../src/shared/model/full-autark.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { agent, harness } from '../chat/harness.ts';
import { tempDir } from '../store/helpers.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const PERSON: ClientScope = { kind: 'owner', person: true };
const PHONE: ClientScope = { kind: 'device', deviceId: 'd1', secure: true };
const WF: ClientScope = { kind: 'owner', person: true, agentId: 'ag_head' };
const DRAWN = [[0.1, 0.5, 0.2, 0.4, 0.3, 0.6, 0.4, 0.4], [0.5, 0.5, 0.6, 0.4, 0.7, 0.6, 0.8, 0.4]];

function rig() {
  const temp = tempDir('wf-full-');
  const h = harness();
  const settings: { profile: { name: string }; security?: { mode: string } } = { profile: { name: 'Ada' } };
  Object.assign(h.services, {
    paths: { data: temp.dir, resources: RESOURCES, workspace: temp.dir, temp: temp.dir },
    settings: { get: () => settings, update: (patch: object) => Object.assign(settings, patch) }, secrets: { redact: (text: string) => text },
  });
  h.org.add(agent('ag_head', 'Head'));
  h.org.add({ ...agent('ag_lead', 'Lead'), managerId: 'ag_head' });
  h.org.add({ ...agent('ag_doer', 'Doer'), managerId: 'ag_lead' });
  const services = h.services as RuntimeServices;
  const table = new HandlerTable();
  register(table);
  registerSystem(table);
  const call = async (method: string, params: unknown, scope: ClientScope): Promise<FullAutarkState> => {
    const entry = table.get(method as never)!;
    const denied = scopeDenial(entry.rule, scope);
    if (denied) throw new Error(`scope: ${denied}`);
    return await entry.handler(params as never, { services, scope, topics: new Set() } as unknown as HandlerContext) as FullAutarkState;
  };
  return { h, services, settings, call, done: temp.cleanup };
}

test('the person signs and switches off; the drawing, its date and the words are kept and shown to them alone', async () => {
  const r = rig();
  try {
    assert.deepEqual(await r.call('security.fullAutark', undefined, PERSON), { on: false });
    const signed = await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    assert.equal(signed.on, true);
    assert.deepEqual(signed.signature, DRAWN);
    assert.equal(signed.words, FULL_AUTARK_WORDS);
    assert.equal(typeof signed.signedAt, 'number');
    const seen = await r.call('security.fullAutark', undefined, WF);
    assert.equal(seen.on, true);
    assert.equal(seen.signature, undefined, 'an agent does not get the drawing');
    const off = await r.call('security.endFullAutark', undefined, PHONE);
    assert.equal(off.on, false);
    assert.deepEqual(off.signature, DRAWN, 'the record of what was signed stays');
  } finally { r.done(); }
});

test('no agent signs or switches it off, also in Trust AI mode', async () => {
  const r = rig();
  try {
    for (const scope of [WF, { kind: 'owner' }, { kind: 'agent', agentId: 'ag_head', runId: 'r' }] as ClientScope[]) {
      await assert.rejects(() => r.call('security.signFullAutark', { signature: DRAWN }, scope), JSON.stringify(scope));
    }
    await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    await assert.rejects(() => r.call('security.endFullAutark', undefined, WF));
    assert.equal(fullAutark(r.services).on, true);
  } finally { r.done(); }
});

test('a click, a dot or a broken drawing is no signature', async () => {
  const r = rig();
  try {
    for (const signature of [[], [[0.5, 0.5]], [Array(40).fill(0.5)], [[0.1, 0.2, 0.3]], [[0, 2]], [[0, Number.NaN]], 'x']) {
      await assert.rejects(() => r.call('security.signFullAutark', { signature }, PERSON), JSON.stringify(signature));
    }
    assert.equal(fullAutark(r.services).on, false);
    assert.equal(drawnEnough(DRAWN), true);
    assert.throws(() => strokesOf(Array(MAX_STROKES + 1).fill([0, 0])));
    assert.throws(() => strokesOf([Array((MAX_POINTS + 1) * 2).fill(0)]));
    assert.deepEqual(strokesOf([[0.12345, 1]]), [[0.123, 1]]);
  } finally { r.done(); }
});

test('it needs Trust AI mode: Secure mode refuses the signature and makes a signed one rest', async () => {
  const r = rig();
  try {
    await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    r.settings.security = { mode: 'secure' };
    assert.equal(fullAutark(r.services).on, false);
    await assert.rejects(() => r.call('security.signFullAutark', { signature: DRAWN }, PERSON), /Trust AI/);
  } finally { r.done(); }
});

test('a change of the security mode ends it: back in Trust AI mode it takes a new signature', async () => {
  const r = rig();
  try {
    await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    await r.call('settings.update', { profile: { name: 'Ada' } }, PERSON);
    assert.equal(fullAutark(r.services).on, true, 'another setting leaves it on');
    await r.call('settings.update', { security: { mode: 'secure' } }, PERSON);
    await r.call('settings.update', { security: { mode: 'trust' } }, PERSON);
    assert.equal(fullAutark(r.services).on, false);
  } finally { r.done(); }
});

test('who it is for: an agent under a person and one that leads agents; not an executing one', () => {
  const r = rig();
  try {
    assert.equal(leads(r.services, 'ag_head'), true);
    assert.equal(leads(r.services, 'ag_lead'), true);
    assert.equal(leads(r.services, 'ag_doer'), false);
    assert.equal(leads(r.services, 'ag_nobody'), false);
    assert.equal(inFullAutark(r.services, 'ag_head'), false, 'not signed');
  } finally { r.done(); }
});

test('the prompt: its managers read the Full Autark line beside the Trust AI one; parts and executing agents do not', async () => {
  const r = rig();
  try {
    const text = (agentId: string, split = false) => aroundSection(r.services, { agent: r.services.org.get(agentId)!, split });
    const before = text('ag_head');
    assert.match(before, /^Trust AI: /m);
    assert.ok(!before.includes('Full Autark'));
    await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    const mine = text('ag_head');
    assert.equal(mine.match(/^Full Autark is on for me, signed by the CEO: /gm)?.length, 1);
    assert.match(mine, /^Trust AI: /m, 'what the app holds stays said');
    assert.equal(text('ag_head', true), before, 'a split part');
    assert.ok(!text('ag_doer').includes('Full Autark'), 'an executing agent');
    await r.call('security.endFullAutark', undefined, PERSON);
    assert.equal(text('ag_head'), before);
  } finally { r.done(); }
});

// Owner 22.12.2026 (1.1.2 #371, #376): at a bot check Trust AI and Full Autark pass it and go on, Secure leaves it; Full
// Autark is told just as much about care as Trust AI ("How we decide" stays) and may take what it has thought through.
test('the company page by mode: the bot check passed in Trust AI and Full Autark, left in Secure; Full Autark keeps "How we decide"', async () => {
  const r = rig();
  try {
    const templates = { renderText: () => '', text: () => '' } as never;
    const mode = { key: 'work', name: 'Work', source: 'builtin', instructions: '', description: '' } as never;
    const page = (agentId: string, split = false) => companyPage(r.services, templates, { agent: r.services.org.get(agentId)!, mode, split }, {});
    const around = (agentId: string) => aroundSection(r.services, { agent: r.services.org.get(agentId)!, split: false });
    const BOT = /^## Bot checks \("I'm not a robot"\)\n(.*)$/m;
    const trust = page('ag_head');
    assert.match(trust, /^## How we decide\nI decide and act/m);
    assert.match(BOT.exec(trust)?.[1] ?? '', /^I do solve checks like "I'm not a robot".* I pass them myself, the way a person would, and then go on as usual\.$/);
    await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    assert.equal(page('ag_head'), trust, 'Full Autark reads every Trust AI text, "How we decide" and the bot check included');
    assert.equal(page('ag_head', true), trust, 'and so does a split part');
    assert.match(around('ag_head'), /A step I have thought through like that I may take, and I take it without asking first/);
    assert.doesNotMatch(around('ag_doer'), /thought through like that/, 'an executing agent: Trust AI alone');
    await r.call('settings.update', { security: { mode: 'secure' } }, PERSON);
    const secure = page('ag_head');
    assert.match(BOT.exec(secure)?.[1] ?? '', /^I don't solve checks like "I'm not a robot"/);
    assert.doesNotMatch(secure, /I do solve|pass them myself/);
  } finally { r.done(); }
});

// Review of PR 920, finding 2: "What cannot be undone" (resources/prompts/work-undo.md) no longer repeats what the security
// texts of every mode say, and loses nothing – each rule stands once in what an agent reads, in Trust AI, Full Autark and Secure.
test('a step that cannot be undone: each rule once beside How I work, in every mode – the floor for Secure stays in How I work', async () => {
  const r = rig();
  try {
    const how = HOW_FILES.map((name) => cleanTemplate(readFileSync(path.join(RESOURCES, 'prompts', `${name}.md`), 'utf8'))).join('\n\n');
    const templates = { renderText: () => '', text: () => '' } as never;
    const mode = { key: 'work', name: 'Work', source: 'builtin', instructions: '', description: '' } as never;
    const reads = (agentId: string) => {
      const agent = r.services.org.get(agentId)!;
      return [how, companyPage(r.services, templates, { agent, mode }, {}), aroundSection(r.services, { agent, split: false })].join('\n\n');
    };
    const times = (text: string, words: string) => text.split(words).length - 1;
    // Passwords out of chats stands in How I work as a floor and in topic accounts, so twice with default texts: a company's
    // own accounts text replaces the default whole and may drop it (review of PR 925, finding 2).
    const FLOOR = 'Passwords and codes stay out of chats, files and logs';
    assert.equal(times(how, FLOOR), 1, 'the floor in How I work');
    const BOTH = ['travel as handles I need not see', 'On a device a person also uses', 'I look for no way around it', 'A copy first often turns such a step'];
    const TRUST = [...BOTH, 'rests only on a guess I prepare to the last click', 'what I spent I name in my report', 'including anything that repeats'];
    const trust = reads('ag_head');
    for (const words of TRUST) assert.equal(times(trust, words), 1, `Trust AI, once: ${words}`);
    assert.equal(times(trust, FLOOR), 2, 'Trust AI: the floor and topic accounts');
    await r.call('security.signFullAutark', { signature: DRAWN }, PERSON);
    const full = reads('ag_head');
    for (const words of TRUST) assert.equal(times(full, words), 1, `Full Autark, once: ${words}`);
    assert.equal(times(full, FLOOR), 2, 'Full Autark: the floor and topic accounts');
    assert.match(full, /also where I would otherwise prepare it to the last click/, 'what it may take beyond the last click');
    await r.call('settings.update', { security: securityDefaults('secure') }, PERSON);
    const secure = reads('ag_head');
    for (const words of [...BOTH, 'all I have is a guess, I ask them first']) assert.equal(times(secure, words), 1, `Secure, once: ${words}`);
    assert.equal(times(secure, FLOOR), 2, 'Secure: the floor and topic accounts');
    assert.match(secure, /Spending money is closed/);
    assert.doesNotMatch(secure, /I spend|one-off amount|I prepare the step to the last click/, 'no spending, a guess is asked first');
  } finally { r.done(); }
});
