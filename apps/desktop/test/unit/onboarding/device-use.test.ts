// Start and the first real reply in a throwaway company. Capture the context where an engine
// would read it; stand in only for the model's decision to save the answer. No account or network.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { Onboarding } from '../../../src/runtime/onboarding/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import { fixture, RESOURCES, route } from '../context/fixture.ts';

const note = 'Studio PC: team only. Laptop: shared after 5; leave the family folder alone.';
const companyWords = 'Customer files stay on the office PC. Nobody is called after eight.';

function start(t: TestContext, mode: SecurityMode, deviceUse?: string) {
  const f = fixture();
  t.after(() => f.db.close());
  const settings = new SettingsStore({ db: f.db, bus: f.bus, clock: f.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ security: securityDefaults(mode), profile: { name: 'Alex', ...(deviceUse ? { deviceUse } : {}) } });
  Object.assign(f.services, { settings, prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')) });
  const manager = f.org.add({ ...f.manager, mode: 'manager', template: 'manager' });
  const { conversationId } = new Onboarding({ services: () => f.services }).start();
  const messages = () => f.chats.messages(conversationId);
  assert.equal(f.wakeRows().length, 0);
  assert.equal(messages().length, 2);
  const greeting = messages()[1];
  assert.equal(greeting.authorId, manager.id);

  const prompt = (agent = manager) => f.context.prompt({ agent, ...(agent.id === manager.id ? { conversationId } : {}), mode: GENERAL_MODE, route: route() });
  const reply = (body: string, sinceSeq = 0) => {
    const sent = f.chats.send({ conversationId, authorId: 'human', body });
    if (!sinceSeq) assert.ok(f.wakeRows().some((wake) => wake.agent_id === manager.id && wake.conversation_id === conversationId));
    const delta = f.context.delta({ agent: manager, conversationId, sinceSeq });
    assert.equal(delta.lastSeq, sent.seq);
    assert.ok(delta.text.includes(body));
    return delta;
  };
  return { clock: f.clock, manager, colleague: f.vid, settings, messages, greeting, prompt, reply };
}

test('Trust AI: the first reply reaches the Manager with a private brief; the saved device note replaces the question for the team', (t) => {
  const { clock, manager, colleague, settings, messages, greeting, prompt, reply } = start(t, 'trust');
  assert.match(greeting.body, /set everything up/i);
  assert.match(greeting.body, /private/i);
  assert.ok(!settings.get().profile.deviceUse, 'the question is not a saved answer');
  clock.advance(3 * 86_400_000); // older than the ordinary chat delta window
  const first = reply('Yes. The studio PC is yours. We share the laptop after five. Stay out of the family folder.');
  assert.ok(first.text.includes(greeting.body), 'the actual question goes with a late reply');
  assert.match(first.setupBrief ?? '', /profile\.deviceUse/);
  assert.doesNotMatch(first.text, /profile\.deviceUse|Autark setup,/);
  assert.match(prompt().stable, /## Who uses which devices\nNot settled yet\./);
  assert.equal(messages().length, 3);
  for (const line of messages()) assert.doesNotMatch(line.body, /profile\.deviceUse/);

  settings.update({ profile: { deviceUse: note } });
  const next = reply('Please check the studio schedule.', first.lastSeq);
  assert.equal(next.setupBrief, undefined);
  assert.doesNotMatch(next.text, /profile\.deviceUse/);
  for (const agent of [manager, colleague]) {
    const { stable } = prompt(agent);
    assert.ok(stable.includes('## Who uses which devices\n' + note));
    assert.doesNotMatch(stable, /Not settled yet\./);
  }
});

test('Trust AI: an existing device note is used without asking the same question again', (t) => {
  const { greeting, prompt } = start(t, 'trust', note);
  assert.doesNotMatch(greeting.body, /is this device just for the team/i);
  assert.ok(!greeting.body.includes(note), 'the note is not posted in chat');
  assert.ok(prompt().stable.includes(note));
});

test('Trust AI: the note for the whole company stands beside the personal one for every agent, and nothing stands there without it', (t) => {
  const { manager, colleague, settings, prompt } = start(t, 'trust', note);
  for (const agent of [manager, colleague]) assert.doesNotMatch(prompt(agent).stable, /What holds for the whole company/);
  settings.update({ profile: { companyNote: companyWords } });
  for (const agent of [manager, colleague]) {
    const { stable } = prompt(agent);
    assert.ok(stable.includes('## Who uses which devices\n' + note));
    assert.ok(stable.includes('## What holds for the whole company\n' + companyWords));
    assert.match(stable, /differ, the more careful one holds/);
  }
});

test('Trust AI: the note for the whole company alone also says that the more careful text holds', (t) => {
  const { manager, colleague, settings, prompt } = start(t, 'trust');
  settings.update({ onboarding: { deviceSetup: false }, profile: { companyNote: companyWords } }); // a company from before the question
  for (const agent of [manager, colleague]) {
    const { stable } = prompt(agent);
    assert.doesNotMatch(stable, /## Who uses which devices/);
    assert.match(stable.slice(stable.indexOf('## What holds for the whole company\n' + companyWords)), /^.*\n.*\n\n.*differ, the more careful one holds\./);
  }
});

test('Secure: the first reply brings the tour alone, no Trust setup, and an existing device note stays stored but out of context', (t) => {
  const { settings, greeting, prompt, reply } = start(t, 'secure', note);
  settings.update({ profile: { companyNote: companyWords } });
  assert.doesNotMatch(greeting.body, /set everything up/i);
  assert.ok(!settings.get().onboarding.deviceSetup);
  const first = reply('Please check the studio schedule.');
  const { stable, volatile } = prompt();
  assert.match(first.setupBrief ?? '', /knowledge\.open tour/);
  const seen = [greeting.body, first.text, first.setupBrief, stable, volatile].join('\n');
  assert.doesNotMatch(seen, /profile\.deviceUse|## Who uses which devices/);
  assert.ok(!seen.includes(note));
  assert.ok(!seen.includes(companyWords) && !seen.includes('What holds for the whole company'));
  assert.equal(settings.get().profile.deviceUse, note);
  assert.equal(settings.get().profile.companyNote, companyWords);
});
