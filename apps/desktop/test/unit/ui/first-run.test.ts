// First-run layer, pure rules (src/ui/onboarding/first-run-model.ts): when the layer shows, the card order
// (B-085: the choice card first, then AI, About you – no voice, team or permission card; the AI card goes back to the
// choice), whether any model can answer and the About card's profile write (name, company; the security mode's write is
// security-model.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { ORIGIN } from '../../../src/runtime/old-data/consent.ts';
import {
  CARDS, TOUR_STEP, asksNames, asksPaidUse, firstRunShown, libraryPatch, madeForKnownUser, nextStep, noUsableModel, continueWithoutAi, oldDataChoices, previousStep, profilePatch, stepText,
} from '../../../src/ui/onboarding/first-run-model.ts';

const account = (extra: Partial<Account> = {}): Account => ({ id: 'acc', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', ...extra }) as Account;
const model = (extra: Partial<ModelInfo> = {}): ModelInfo => ({ id: 'codex:m', provider: 'codex', model: 'm', name: 'M', available: true, strengths: {}, accounts: [], tier: 'small', ...extra }) as ModelInfo;
const onboarding = (step: Settings['onboarding']['step']) => ({ onboarding: { completed: false, step } });

test('the layer shows on the owner\'s window until its step is done, never in a preview', () => {
  assert.equal(firstRunShown(onboarding('ai'), true, false), true);
  assert.equal(firstRunShown(onboarding('about'), true, false), true);
  assert.equal(firstRunShown(onboarding('done'), true, false), false);
  assert.equal(firstRunShown(onboarding('ai'), false, false), false, 'a phone or a person never sees it');
  assert.equal(firstRunShown(onboarding('ai'), true, true), false, 'a hidden preview page draws Home');
  assert.equal(firstRunShown(null, true, false), false, 'settings not loaded yet');
});

test('B-085 / 15.12.2026: the choice, then two cards in order – AI, About you; AI goes back to the choice, the last leads to done', () => {
  assert.deepEqual(CARDS, ['ai', 'about']);
  assert.equal(TOUR_STEP, 'tour', 'the choice card keeps the stored step id: no migration');
  assert.deepEqual([nextStep(TOUR_STEP), nextStep('ai'), nextStep('about'), nextStep('done')], ['ai', 'about', 'done', 'done']);
  assert.deepEqual([previousStep('about'), previousStep('ai'), previousStep(TOUR_STEP)], ['ai', TOUR_STEP, TOUR_STEP]);
  assert.deepEqual([stepText(TOUR_STEP), stepText('ai'), stepText('about')], ['', 'Step 1 of 2', 'Step 2 of 2'], 'no step text on the choice card');
});

const aboutCard = () => readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding', 'AboutCard.tsx'), 'utf8');

test('About you: name and company must both be present', () => {
  const about = aboutCard();
  assert.ok(about.includes('const canStart = busy === null && !!name.trim() && !!company.trim();'));
  assert.ok(about.includes('id="first-run-company" required'));
});

test('About you: no language field – the app is English only (CEO 14.12.2026)', () => {
  const about = aboutCard();
  assert.doesNotMatch(about, /LANGUAGE_LABEL|first-run-language|<select/);
});

test('About you writes the trimmed name and company, only what changed', () => {
  assert.deepEqual(profilePatch({ name: '', company: '' }, '  Ada ', ' Lovelace GmbH '), { name: 'Ada', company: 'Lovelace GmbH' });
  assert.deepEqual(profilePatch({ name: 'Ada', company: 'X' }, 'Ada', 'Y'), { company: 'Y' });
  assert.equal(profilePatch({ name: 'Ada', company: '' }, ' Ada', ''), undefined, 'nothing changed: no write');
  assert.equal(profilePatch(undefined, 'a'.repeat(300), '')?.name?.length, 120, 'within the setting\'s limit');
});

test('the public-library tick writes only a change: left ticked nothing, unticked publish false', () => {
  assert.equal(libraryPatch(undefined, true), undefined, 'a new PC, left ticked: absent counts as on, no write');
  assert.deepEqual(libraryPatch(undefined, false), { publish: false }, 'unticked on the first run');
  assert.deepEqual(libraryPatch({ publish: true }, false), { publish: false });
  assert.equal(libraryPatch({ publish: false }, false), undefined, 'set up again with sharing already off: kept');
  assert.deepEqual(libraryPatch({ publish: false }, true), { publish: true }, 'ticked again');
});

test('no usable model: a loaded list decides, else a connected account that can serve', () => {
  assert.equal(noUsableModel([model()], []), false);
  assert.equal(noUsableModel([model({ available: false })], [account()]), true, 'a loaded list decides');
  assert.equal(noUsableModel([model({ functions: ['stt'] })], [account()]), true, 'a speech specialist cannot answer');
  assert.equal(noUsableModel([model({ strengths: { chat: -1 } })], [account()]), true, 'nor a model never used for chat');
  assert.equal(noUsableModel([], []), true, 'nothing connected');
  assert.equal(noUsableModel([], [account({ state: 'cooling' })]), false, 'list not loaded yet: a connected account may serve');
  assert.equal(noUsableModel([], [
    account({ state: 'needs_login' }), account({ state: 'error' }), account({ enabled: false }),
  ]), true, 'signed out, broken and off serve no chat');
  assert.equal(noUsableModel([], [account({ provider: 'kimi-cli' })]), false, 'a plan CLI on the ACP engine runs turns like any other');
});

test('08.12.2026: a key billed per use asks for paid use while it is off; the AI card\'s Yes switches it on', () => {
  const routing = (allowPaidFallback: boolean) => ({ routing: { allowPaidFallback } }) as Pick<Settings, 'routing'>;
  const key = account({ provider: 'anthropic', auth: 'api_key' });
  assert.equal(asksPaidUse([key], routing(false)), true, 'an API key');
  assert.equal(asksPaidUse([account({ provider: 'openai', auth: 'env' })], routing(false)), true, 'a key from the environment');
  assert.equal(asksPaidUse([account({ plan: 'api' })], routing(false)), true, 'a CLI signed in with an API key');
  assert.equal(asksPaidUse([account(), key], routing(false)), false, 'a key beside a plan: the plan answers, and Yes would let paid use in over it');
  assert.equal(asksPaidUse([account({ provider: 'ollama', auth: 'local' }), key], routing(false)), false, 'a key beside a local server: the server answers');
  assert.equal(asksPaidUse([], routing(false)), false, 'no account yet');
  assert.equal(asksPaidUse([key], routing(true)), false, 'allowed already');
  assert.equal(asksPaidUse([account(), account({ provider: 'ollama', auth: 'local' })], routing(false)), false, 'a plan and a local server cost nothing per use');
  assert.equal(asksPaidUse([account({ provider: 'anthropic', auth: 'api_key', enabled: false })], routing(false)), false, 'switched off');
  assert.equal(asksPaidUse([key], null), false, 'settings not loaded yet');
  assert.equal(asksPaidUse([account({ provider: 'elevenlabs', auth: 'api_key' })], routing(false)), false, 'a lone voice/image key runs no turn: allowing would not start the team');
  assert.equal(asksPaidUse([account({ provider: 'fal', auth: 'api_key' }), key], routing(false)), true, 'a media key beside the paid chat key changes nothing');
  const ai = readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding', 'AiCard.tsx'), 'utf8');
  assert.match(ai, /PAID_KEY_QUESTION = 'This key is billed per use\. Allow Autark to use it\?'/);
  assert.match(ai, /asksPaidUse\(accounts\.value, settings\.value\) && \(\s*<Row label=\{PAID_KEY_QUESTION\}>\s*<ActionButton [^>]*label="Yes"[\s\S]*?updateSettings\(\{ routing: \{ allowPaidFallback: true \} \}\)/);
});

test('the first run has only the AI and About cards: the voice, team, key-dialog and setup-notice files are gone', () => {
  const root = path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding');
  for (const gone of ['TeamCard.tsx', 'KeyDialog.tsx', 'ModelRows.tsx', 'VoiceCard.tsx', 'voice-model.ts', 'setup-notice.ts']) assert.equal(existsSync(path.join(root, gone)), false, gone);
  assert.ok(existsSync(path.join(root, 'AboutCard.tsx')));
});

test('B-085: the first screen is the choice card', () => {
  const root = path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding');
  const firstRun = readFileSync(path.join(root, 'FirstRun.tsx'), 'utf8');
  assert.match(firstRun, /<ChoiceCard key="choice" onConnect=\{connect\} \/>/);
  const choice = readFileSync(path.join(root, 'ChoiceCard.tsx'), 'utf8');
  for (const text of ['Set up my team', 'Connect to an existing company']) assert.ok(choice.includes(text), text);
  assert.match(readFileSync(path.join(root, 'AiCard.tsx'), 'utf8'), /previousStep\('ai'\)[\s\S]*>Back</, 'the AI card has Back');
});

test('30.11.2026 (Felix, first minute): what Autark does and needs, the mode question first, where content goes – in English', () => {
  const root = path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding');
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
  const choice = read('ChoiceCard.tsx');
  assert.match(choice, /WELCOME_TEXT = 'Autark is a team of AI agents that works for you on this computer with your files, apps and browser – in step 2 you choose how much they may do without asking\.'/);
  assert.doesNotMatch(choice.replace(/^\/\/.*$/gm, ''), /needs access/, 'round 2 (Mika): no "needs access" – there is a restricted way');
  assert.match(choice, /SET_UP_TEXT = 'Connect an AI you already have – a ChatGPT or paid Claude plan, an API key or a local model – then say who you are\.'/);
  assert.ok(choice.indexOf('<p class="first-run-lead">{WELCOME_TEXT}</p>') < choice.indexOf('<div class="first-run-choices">'), 'the sentence above the choices');
  assert.match(choice, /title=\{SET_UP_TITLE\}/, 'the first choice uses the team title');
  const about = read('AboutCard.tsx');
  const body = about.slice(about.indexOf('return ('));
  const [mode, fields, share] = ['first-run-mode', 'first-run-fields', 'first-run-share'].map((name) => body.indexOf(name));
  assert.ok(mode > 0 && mode < share && share < fields, 'the mode and sharing choices stay together at the top');
  assert.match(about, /MODE_QUESTION = 'How far may your team go\?'/);
  assert.match(about, /aboutDefaults\(settings\.value, conversations\.value\)/, 'what is preselected: onboarding/about-defaults.test.ts');
  const ai = read('AiCard.tsx');
  assert.ok(ai.indexOf('<ModelSetup connections />') > 0 && ai.indexOf('<ModelSetup connections />') < ai.indexOf('{PROVIDER_TEXT}') && ai.indexOf('{PROVIDER_TEXT}') < ai.indexOf('{VOICE_TEXT}'), 'both lines under the setup, before Continue');
  // round 2 (Mika): lead-ins, "ChatGPT plan", calls with dictation, no "30 days"
  assert.match(ai, /PROVIDER_HEAD = 'Where your content goes:'/);
  assert.match(ai, /PROVIDER_TEXT = 'Messages, files and web pages your agents read go to the AI you connect\./);
  assert.match(ai, /VOICE_HEAD = 'Dictation and calls:'/);
  assert.match(ai, /VOICE_TEXT = 'With a ChatGPT plan, OpenAI gets and keeps recordings, even if you use Claude;/);
  assert.ok(ai.includes('<span class="first-run-note-head">{PROVIDER_HEAD}</span> {PROVIDER_TEXT}') && ai.includes('<span class="first-run-note-head">{VOICE_HEAD}</span> {VOICE_TEXT}'), 'each line with its lead-in');
  assert.doesNotMatch(ai.replace(/^\/\/.*$/gm, ''), /30 days|Codex plan\)/, 'no measured lifetime as a promise; the plan by the name people know');
  const css = readFileSync(path.resolve(root, '..', 'styles', 'first-run.css'), 'utf8');
  assert.match(css, /\.first-run-note \{[^}]*font-size: calc\(13px \* var\(--ui-text, 1\)\)/, 'the note at the choices\' 13 px');
  assert.match(css, /\.first-run-note-head \{ color: var\(--text\); \}/, 'the lead-in in the text colour');
  for (const [file, text] of [['ChoiceCard.tsx', choice], ['AboutCard.tsx', about], ['AiCard.tsx', ai]]) {
    assert.doesNotMatch(text, /Nothing runs until/, `${file}: no promise the code does not hold`);
    assert.doesNotMatch(text.replace(/^\/\/.*$/gm, ''), /[äöüß]|Willkommen|Mein Team/, `${file}: no German out of the box`);
  }
});

test('09.12.2026: Continue goes "without AI" only while a plan sign-in is open and nothing real answers', () => {
  const cloud = model({ model: 'gpt-oss:120b-cloud' });
  const open = account({ state: 'needs_login' });
  assert.equal(continueWithoutAi([cloud], [open, account({ provider: 'ollama', auth: 'local' })]), true, 'Ollama "Connected" with only a cloud model cannot answer');
  assert.equal(continueWithoutAi([model({ model: 'llama3.2:3b' })], [open]), false, 'a local model answers');
  assert.equal(continueWithoutAi([cloud], [account({ provider: 'ollama', auth: 'local' })]), false, 'no sign-in open: plain Continue');
  assert.equal(continueWithoutAi([], [open]), false, 'nothing answers at all: Continue is grey, not renamed');
  assert.equal(continueWithoutAi([model()], []), false);
});

test('09.12.2026: a plan row is titled as its button; a name the person chose stays; the install text says what happens', async () => {
  const { planTitle } = await import('../../../src/ui/settings/providers.ts');
  const { installText } = await import('../../../src/ui/onboarding/plan-setup.ts');
  assert.equal(planTitle('codex', 'Codex'), 'ChatGPT plan');
  assert.equal(planTitle('codex', 'Codex 2'), 'ChatGPT plan 2');
  assert.equal(planTitle('codex', 'Work account'), undefined, 'their own name stays');
  assert.equal(planTitle('claude'), 'Claude plan');
  assert.equal(planTitle('antigravity', 'Google Antigravity'), 'Google plan');
  assert.equal(planTitle('ollama', 'Ollama'), undefined, 'only the three plans');
  assert.equal(installText('codex'), 'Installing the ChatGPT connection… (1–2 min)');
});

// 11.12.2026 (Sara, 0.3.52 Windows): the old-data questions were only under Tasks › Other, which the first run covers.
const todo = (extra: Partial<Task>): Pick<Task, 'status' | 'assigneeKind' | 'origin' | 'widget'> & { id: string } =>
  ({ id: 't', status: 'open', assigneeKind: 'human', origin: { ...ORIGIN }, widget: { type: 'choice', question: 'q', options: [{ label: 'Yes', value: 'yes' }] }, ...extra }) as never;

test('the Welcome card shows the app\'s open old-data choices – not other to-dos, not answered ones', () => {
  const ask = todo({ id: 'ask' });
  const picked = oldDataChoices([
    ask,
    todo({ id: 'waiting', status: 'waiting' }),
    todo({ id: 'done', status: 'done' }),
    todo({ id: 'dropped', status: 'dropped' }),
    todo({ id: 'agent', assigneeKind: 'agent' }),
    todo({ id: 'other-origin', origin: { source: 'system', label: 'System' } }),
    todo({ id: 'no-widget', widget: undefined }),
    todo({ id: 'plain-confirm', widget: { type: 'confirm', question: 'ok?' } as never }),
  ]).map((task) => task.id);
  assert.deepEqual(picked, ['ask', 'waiting']);
  assert.deepEqual(oldDataChoices([]), [], 'no such to-do: the Welcome card looks as before');
});

test('the Welcome card draws them with the Tasks page\'s own tool, one answer path', () => {
  const src = (file: string) => readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding', file), 'utf8');
  assert.match(src('OldDataChoices.tsx'), /import \{ TodoWidget \} from '\.\.\/tasks\/TodoWidget\.tsx'/);
  assert.doesNotMatch(src('OldDataChoices.tsx'), /rpc\.call/, 'no second answer mechanism');
  assert.match(src('FirstRun.tsx'), /step === TOUR_STEP && !connecting\.value && <OldDataChoices \/>/);
});

test('a company made with "New company" asks neither its name nor the person again on the About card (CEO 20.12.2026)', () => {
  assert.equal(asksNames(true, { name: 'Stanislaus', company: 'Teydra Lab' }), false);
  assert.equal(asksNames(true, { name: 'Stanislaus', company: '' }), true, 'one still missing is asked');
  assert.equal(asksNames(true, undefined), true);
  assert.equal(asksNames(false, { name: 'Stanislaus', company: 'Teydra Lab' }), true, 'a first company or Set up again shows both, as before');
  const card = readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding', 'AboutCard.tsx'), 'utf8');
  assert.match(card, /\{names && <div class="first-run-fields">/);
});

test('a company made for a user already on this PC counts as a new company, also after a restart without --start (CEO 20.12.2026)', () => {
  const sam = { id: 'p1', name: 'Sam' };
  assert.equal(madeForKnownUser([{ current: true, start: 'new', profile: sam }]), true, '"New company" itself');
  assert.equal(madeForKnownUser([{ profile: sam }, { current: true, profile: sam }]), true, 'its user runs another company here: restart mid-setup');
  assert.equal(madeForKnownUser([{ current: true, profile: sam }]), false, 'a first install: the only company asks names');
  assert.equal(madeForKnownUser([{ current: true }]), false, 'nobody known yet');
  assert.equal(madeForKnownUser([{ profile: { id: 'p2', name: 'Alex' } }, { current: true, profile: sam }]), false, 'another user\'s company says nothing about this one');
  assert.equal(madeForKnownUser([{ profile: { id: 'p1', name: '' } }, { current: true, profile: { id: 'p1', name: '' } }]), false, 'a user without a name is asked');
  const firstRun = readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', 'src', 'ui', 'onboarding', 'FirstRun.tsx'), 'utf8');
  assert.match(firstRun, /if \(madeForKnownUser\(companies\) && step !== 'done'\) newCompany\.value = true;/);
});
