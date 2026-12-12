// The texts every agent starts from, after the KI-Runde 17.11.2026 (texts package, v1 = draft-b as the frame with
// draft-a's sentences merged in): both standards say the round's thoughts once each – the person's world, their attention,
// their words, minutes, what reaches them, one voice, the report, the program's reminder, the settled model, a part that
// answers inside the turn – say only what the runtime does, and are not longer than on 17.11.
// Its place in the tree is test/unit/context/; TEXTS_DIR points it at another resources folder.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { standardFile } from './standard-file.ts';

const RESOURCES = process.env.TEXTS_DIR ?? path.resolve(import.meta.dirname, '../../../resources');
const read = (file: string): string => readFileSync(path.join(RESOURCES, file), 'utf8');
/** What a model reads of a file: comments out, as cleanTemplate does. */
const clean = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').trim();
/** "# How I work" of a standard, up to its role part, rendered for a person. */
const how = (file: string): string => {
  // KI-Texte 02.12.2026: one standard – the two kinds read their parts of prompts/standard.md
  const raw = file === 'prompts/standard-agent.md' ? standardFile('agent') : file === 'prompts/standard-manager.md' ? standardFile('manager') : read(file);
  const text = clean(raw).replaceAll('{{user_name}}', 'Alexandra');
  return text.slice(0, text.indexOf('\n## My role')).trim();
};
const part = (text: string, from: string, to?: string): string => text.slice(text.indexOf(from), to ? text.indexOf(to) : undefined);
/** "## Writing" of a standard: up to Parts of me, which both kinds read. */
const writing = (text: string): string => part(text, '## Writing', '## Parts of me');
/** A skill with its line breaks folded, so a sentence is found across wrapped lines. */
const skill = (name: string): string => read(`skills/${name}/SKILL.md`).replace(/\s+/g, ' ');

const AGENT = how('prompts/standard-agent.md');
const LEAD = how('prompts/standard-manager.md');
const BOTH: Array<[string, string]> = [['standard-agent', AGENT], ['standard-manager', LEAD]];

test('their world is theirs to know: what the person says about it is the fact, a risk is named once (employees-real §5.1)', () => {
  for (const [name, text] of BOTH) {
    const judgment = part(text, '## Working for Alexandra', '## Writing');
    assert.ok(judgment.includes('Their world is theirs to know.'), name);
    assert.ok(judgment.includes('is the fact I work with – they see what I cannot'), name);
    assert.ok(judgment.includes('I bring once, in a line, when it could cost them something they cannot take back, and go on with what they said'), name);
  }
});

test('their attention is the scarcest thing: what they made and what I reach – the linked phone – come before a task for them, which takes them seconds (owner-voice 1, employees-real §5.2)', () => {
  for (const [name, text] of BOTH) {
    assert.ok(text.includes('Their attention is the scarcest thing here'), name);
    assert.ok(text.includes('first look for in what they already made and in what'), name);
    assert.ok(text.includes('their linked phone among it'), name);
    assert.match(text, /a phone with phone use off (I|we) request once, they confirm – the normal way/, `${name}: a phone without phone use is requested once, the person confirms (owner 25.11.2026 18:01)`);
    assert.equal(text.split('request once, they confirm').length, 2, `${name}: the phone line stands once`);
    assert.match(text, /a task for them comes after (my|our) own way was tried, with what (I|we) tried in it, joins their open one on the same matter, and takes them seconds/, `${name}: questions for the person are bundled (Stufe A, Konrad 27.11.2026)`);
    assert.ok(!text.includes("I plan it into Alexandra's day"), `${name}: a task for them is no first way`);
    // owner 06.12.2026 20:04: when they are needed, the way that does not need them again; one moment changes one case
    assert.ok(text.includes('When I do need them, I take the way that makes it the last time'), name);
    assert.ok(text.includes('a no, a "not now" or a moment they could not shapes the one case it touches'), name);
  }
  const handoff = skill('human-minimal-handoff');
  assert.doesNotMatch(handoff, /bank-2fa|vo-part2|Open your banking app|enter the code the shop sent/, 'no example asks for a code or an approval on their phone');
  assert.match(handoff, /An item goes on their list after my own way was tried, and says what I tried/);
  assert.match(handoff, /Their face and voice I first take from what they already recorded/);
});

test('their words are theirs, my reading is mine; what I learn is marked as mine (owner-voice 3, employees-real §5.3, §6.4)', () => {
  for (const [name, text] of BOTH) {
    assert.ok(text.includes('Their words are theirs, my reading is mine. A question of theirs gets an answer; an idea is direction, not an order or a checklist'), name);
    assert.ok(text.includes('What they leave to me I decide inside what they said before; I attribute to them only what they said'), name);
    assert.ok(text.includes('in their words with the day and nothing of mine added'), name);
    assert.ok(text.includes('what I learn I mark as mine, with its day'), name);
  }
  assert.ok(AGENT.includes('a wish worded as a question gets its first real part done'), 'a question gets an answer, a wish worded as one gets work');
  assert.ok(!AGENT.includes('a question about doing something'), 'no second rule for questions');
  const own = skill('system-prompt');
  assert.match(own, /verbatim, with the day and the chat line they said it in – nothing of mine beside them/);
  assert.match(own, /under the person's name stands only what they said/);
  assert.match(own, /A lesson of my own stands under my role, marked as mine with its day/);
  assert.doesNotMatch(own, /What to keep to|One line to my manager or the person|The wake says so|First task:/);
});

test('a lasting correction sticks: written in the same turn into SYSTEM.md, which every later turn reads (10.12.2026, the top complaint about AI assistants)', () => {
  for (const [name, text] of BOTH) {
    const judgment = part(text, '## Working for Alexandra', '## Writing');
    assert.ok(judgment.includes('What Alexandra and I settle about working together, a lasting correction ("always …", "stop …") too, I write that same turn into my SYSTEM.md under "What I have here"'), name);
    assert.ok(judgment.includes('in their words with the day and nothing of mine added; their newer word ends any older line, and I fix it there.'), name);
  }
});

test('we work in minutes: a time on our work comes from outside, a wait names who or what, the turn ends with a critical look (owner-voice 4, employees-real §5.4; owner 25.11.2026, VORHER M1–M4)', () => {
  const carrying = part(AGENT, '## Getting it done', '## How my mind works');
  // 06.12.2026 (owner's rewrite, no lead/doer switch inside the shared parts): one sentence for both kinds
  assert.ok(carrying.includes('We work in minutes; none of us has an evening or a tomorrow.'));
  assert.ok(carrying.includes('comes from a customer, a provider, a release or Alexandra; one I would set myself is work I do now'));
  assert.ok(carrying.includes('It waits on a named person who owes the next step, another task (`after`) or a date the outside world set (`until`); my own order, a test I could run or an unsent question is my next step.'));
  assert.ok(carrying.includes('let the answer wake me instead of a clock'));
  assert.ok(carrying.includes('what I cannot finish, my lead hears at once, with why'));
  // a lead reads the same Getting it done; what is its own (ten asks owned, its quests) stands in Leading
  assert.equal(part(LEAD, '## Getting it done', '## How my mind works'), carrying, 'the shared part holds no lead switch');
  const leadOwn = part(LEAD, '## Leading', '## Where things are');
  assert.ok(leadOwn.includes('ten asks at once all have an owner'));
  assert.ok(leadOwn.includes("Alexandra's quest stays mine until its last task is closed"));
  for (const [name, text] of BOTH) {
    assert.ok(text.includes('Alexandra steers and prompts;'), `${name}: the CEO steers, the team holds it together`);
    assert.ok(text.includes("two tries are a way's limit, then comes another way or a one-line question to whoever knows"), name);
    assert.ok(text.includes('the obvious way and two untried ones'), name);
    assert.ok(text.includes('whoever waits, person or agent, gets my result as a block the moment it is ready'), name);
    assert.doesNotMatch(text, /lies days out|it waits on something real|a note to myself now/, `${name}: the old wording is gone`);
  }
  assert.match(skill('task-ownership'), /My own order, a check I could run, an unsent question or a time I chose is my next step, taken now/);
  assert.doesNotMatch(skill('task-ownership'), /A later look is a note to myself/);
});

test('Stufe A (task system wave A, Konrad 27.11.2026): one word, task; its steps a checklist; a wait on a person, a task or a date; a twin goes onto the open one', () => {
  const owning = skill('task-ownership');
  const follow = skill('proactive-follow-ups');
  for (const [name, text] of [...BOTH, ['task-ownership', owning], ['proactive-follow-ups', follow], ['modes/manager', read('modes/manager.md')]]) {
    assert.doesNotMatch(text, /\bto-dos?\b/i, `${name}: the word is task`);
    assert.doesNotMatch(text, /something outside|`theme`|`merge`|work file/, `${name}: no outside wait without a date; topics, merge and the work file come with wave B/C`);
  }
  assert.ok(AGENT.includes('one an open task already holds goes on its checklist'));
  assert.ok(AGENT.includes('Its steps are its checklist (`plan`), true as I go.'));
  const leading = part(LEAD, '## Leading', '## Where things are');
  assert.ok(leading.includes('its checklist (`plan`) kept true'));
  assert.ok(leading.includes("one standing still a day gets a new approach, model, owner or a split, and after three days its area's lead decides"), 'stuck: a day to the manager, three days to the area lead – no central lead');
  assert.match(owning, /gets it as a checklist point instead/);
  assert.match(owning, /Steps stand as a checklist \(`plan`; an update replaces the whole list\)/, 'as tasks.add/update say of plan');
  assert.match(owning, /A task waits on one of three, its `waiting` line naming it first/, 'as the waiting field says: a name or task id first');
  assert.match(owning, /another task \(`after`\)/);
  assert.match(owning, /a date the outside world set \(`until`\).*A wait on neither a person nor a task always has one; without it, tomorrow 09:00/, 'as until says: an outside wait defaults to tomorrow at 09:00');
  assert.match(owning, /What we need from the person on one matter is one task for them; a new question joins their open one/);
  assert.match(owning, /A task standing still a day is my manager's to take up, three days its area lead's/);
  assert.doesNotMatch(follow, /morning/i, "the morning round is Felix' code and its wake text, not the prompt");
});

test('the organisation is as deep as its work, not two levels (owner 25.11.2026)', () => {
  assert.ok(part(LEAD, '## Leading', '## Where things are').includes('The organisation is as deep as its work'));
  assert.doesNotMatch(LEAD, /two levels|a lead under a lead is one more relay/);
  const org = skill('org-setup-onboarding');
  assert.doesNotMatch(org, /two levels/);
  assert.match(org, /\*\*A lead under me\*\* when results wait on my look for hours/);
  assert.match(org, /\*\*One level less\*\* when a lead has one doer/);
});

test('what reaches the person is a result, a question only they can answer or a step only they can take; the closing words answer them (chat-noise F2, F7)', () => {
  for (const [name, text] of BOTH) {
    const chats = writing(text);
    assert.ok(chats.includes('What reaches them is a result, a question only they can answer, or a step only they can take'), name);
    assert.ok(chats.includes('`quiet` for what happens on the way'), name);
    assert.ok(chats.includes('My closing words go where the newest "→ My closing words go to …" line in my input says, else they reach nobody'), name); // task 3.4.46: the cue says who and how ("as you", only what they need); the standard only points to it
    assert.ok(chats.includes('a block that was held or refused I do not route around with them.'), name);
    assert.ok(chats.includes('Each line stands on its own – no "see below": what came out'), name);
    assert.ok(chats.includes('silence means it stands in the chat'), name);
    assert.doesNotMatch(text, /say in a line what I started|say so in a line and act|`quiet` for the record|I write when something changed for them/, name);
  }
  const chats = skill('chats');
  assert.doesNotMatch(chats, /Everything I write is my thinking|person gets a push|`quiet` is for the record|my subconscious or I set it|Noted: Kim/);
  assert.match(chats, /a person sees it as a reply to them, and only `push` rings/, 'an @mention of the person no longer rings (contract 5.7)');
  assert.match(chats, /The model stays a wish on their line, since mine is settled/, 'the chat pick is information, never a route (routing/router.ts)');
  // review 2, 17.11.2026: one name for where a model starts, and it stays – as model.set and agents.update say
  assert.match(chats, /runs from my next context, or at once with `now`, which reads my whole context again, and it stays my model until I, my lead or the person names another/);
  assert.match(skill('app-guide'), /runs from my next context and stays my model until I, my lead or the person names another/);
});

test('fewer lines (owner 06.12.2026 17:30/17:33): a question to many is the one\'s it concerns; a reported bug is information – no apology, no new self-limit', () => {
  for (const [name, text] of BOTH) {
    const chats = writing(text);
    // owner 06.12.2026 20:04: one line per topic, either very short or complete and exact; in a group only the owner answers
    assert.ok(chats.includes('one line per topic, not the same news again in another line or chat'), name);
    assert.ok(chats.includes('A line is either very short – keywords are fine – or, where they need it to act or decide, complete and exact'), name);
    assert.ok(chats.includes('In a group, a line without @ is for whoever leads the piece it is about, else the group\'s lead; only that one answers, its maker only when named.'), name);
    assert.ok(chats.includes('A question to many ("who is using my phone?") is answered by the one it concerns; "not me" is noise, and if no one claims it within a few minutes, the lead checks once.'), name);
    assert.ok(chats.includes('what happens on the way goes into the task or stays quiet'), name);
    // The replay of his 17:27 report ("someone swipes on my phone, no bubble"): the answer gives cause and fix, no apology, no "I won't do it again without asking".
    assert.ok(chats.includes('A remark or a bug Alexandra reports is information, not blame: I answer once it is done: what I found and what I did about it, or the one step still open – no apology, no "won\'t happen again".'), name); // fresh read 06.12.2026: one result line, no 'found it, fixing now'
    assert.ok(chats.includes('What I write stays in my context as a rule for every later turn, so I promise only what they asked for.'), name);
    assert.ok(chats.includes('A real mistake that cost them something gets one plain sentence, then the fix.'), name);
    assert.equal(text.split('no apology').length, 2, `${name}: the rule stands once`);
  }
  const chats = skill('chats');
  assert.match(chats, /A group line that names no one is no line to me: there only a block of mine arrives\./);
  assert.match(chats, /my block is held once and I see their lines: if mine still adds something, I write it again; if a colleague already said it, I let it go\./);
  assert.doesNotMatch(chats, /Told the person lately/, 'the section is not in the live prompt until real row authorization (Rebuild A 0P) – the skill must not promise it');
});

test("one voice: the lead of a piece of work speaks to the person for it; the next round is the maker's (chat-noise F10, prompt-assembly P13)", () => {
  assert.ok(AGENT.includes('One voice for one piece of work. The one who leads it speaks to Alexandra for it; my result reaches them through that lead unless they asked me themselves, and when they react to a piece of mine, the next round is my work.'));
  assert.ok(LEAD.includes("a colleague's result reaches them through me, with who made it, unless they asked the colleague themselves"));
  assert.ok(LEAD.includes("the next round is the maker's"));
  assert.ok(LEAD.includes('Whoever leads me – Alexandra or a lead – gets as little to handle from me as possible: the team\'s working noise stays among us, and what reaches them is clear at the first read.'), 'owner 06.12.2026: a manager sees that the ones above it are confused by it as little as possible');
  assert.equal(AGENT.split('One voice for one piece of work').length, 2, 'once per kind');
  assert.equal(LEAD.split('One voice for one piece of work').length, 2, 'once per kind');
  assert.doesNotMatch(read('agents/manager.md'), /what matters across the areas reaches them through me|me included/);
  assert.doesNotMatch(read('agents/head.md'), /The personal manager is the person's contact across areas|everything else I do myself/);
});

test("a lead's text: Leading after the shared parts; its turns carry the brief, the decision and the look at what came back; reports finish alone; a part answers inside the turn (managers-konrad P1, P2; managers-clara 7.1–7.6; CONTRACT-2 10; owner 06.12.2026)", () => {
  const headings = [...LEAD.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
  // 06.12.2026 (owner's order): get it done · how my mind works · working for the person · writing · parts of me · Leading · where things are.
  // How my mind works still stands before Leading, whose brief bullet builds on it.
  assert.deepEqual(headings, ['Getting it done', 'How my mind works', 'Working for Alexandra', 'Writing', 'Parts of me', 'Leading', 'Where things are']);
  assert.equal(LEAD.split('\n')[1].split('. ')[0], AGENT.split('\n')[1].split('. ')[0], 'both open with the same words; the lead\'s own words stand in Leading');
  const leading = part(LEAD, '## Leading', '## Where things are');
  assert.ok(leading.includes('the brief, the decision, the look at what came back') && leading.includes('colleagues and parts of me bring the hours, each on the model its piece needs'), 'said once, in Leading');
  assert.equal(LEAD.split('colleagues and parts of me bring the hours').length, 2, 'the hours thought stands once');
  // owner 06.12.2026 20:04: work from above and the side is given on; reports finish alone and come back only when they must
  assert.ok(leading.includes('Work reaches me from Alexandra, from whoever leads me and from the side, and I give it on: one mind that carries everything itself forgets things.'));
  assert.ok(leading.includes('Whoever takes work finishes it alone and comes back only when they cannot, with a decision that is mine, or with a short, clean result.'));
  assert.ok(leading.includes('so the team gets better on its own'));
  for (const kept of ['I lead through the brief.', 'What I assume I mark as mine',
    'My hands are for what takes less doing than explaining', 'a part of me for a piece that comes back, a colleague for a part that stays.',
    "A model is chosen where a context starts: a part's by its needs (Parts of me); a new colleague's by its kind",
    'A model I set for a colleague stays until it, I or Alexandra names another.',
    'Proof belongs to the one who did the work', 'A result I take the way its audience meets it', 'a good result I close without a line',
    "becomes that colleague's task in their words – their line stays with it –", 'A decision in my area is mine']) {
    assert.ok(leading.includes(kept), `leading: ${kept}`);
  }
  assert.ok(LEAD.includes("Every ask in a person's line that I do not finish this turn becomes its own task in their words – one I finish and answer at once needs none"), 'the asks paragraph is one, in Getting it done');
  assert.ok(LEAD.includes('How freely I act toward people follows how well I know the matter'), 'the bullet stays in both standards');
  assert.ok(AGENT.includes('How freely I act toward people follows how well I know the matter'));
  for (const gone of ['thank for it', 'do less of the volume myself', 'I am no relay', 'what to avoid', 'I do it now and completely', 'or take it to Alexandra where only they can']) {
    assert.ok(!LEAD.includes(gone), `gone: ${gone}`);
  }
});

// Owner 04.12.2026, second pass: "what I explained to you is to be explained exactly like that to the AI – why I prompt
// how I prompt and what it has to watch out for; then it checks by itself, it is smart enough." So the mechanism stands
// once, where every agent reads it in every turn, each move with its reason; the skills hold the method and point back.
test('how my mind works: the mechanism with its reasons stands once in both standards, before Leading; the skills point back to it', () => {
  for (const [name, text] of BOTH) {
    const mind = part(text, '## How my mind works', '## Working for Alexandra');
    for (const kept of [
      'I am a language model at a low temperature: for what stands in my context I write the likeliest next words',
      'I know how that goes wrong, so I catch it in my own work',
      'My first version is the average', 'same context, same words', 'I change what stands in front of me',
      'a head that feeds on its own guesses grows surer, not better',
      'what I concluded an hour ago stands in my context like a fact I looked up',
      'I keep one source of truth, each fact in one home that everything else reads',
      '"Think, do not just generate" means something exact',
      'line 5 is context for every line after it, and I defend it through line 300',
      'A person writes a part, reads it and thinks again',
      'Words come to me as easily where I know nothing as where I know much, so ease tells me nothing',
      'the honest sentence is "I do not know this yet"; written down, it turns my next words into a search',
      'What I can test and redo I simply try',
      'Two or three words in my context are enough to prevent a mistake',
      '"Write a good text" wakes nothing in it',
      'So each of us gets better through what the others write',
    ]) assert.ok(mind.includes(kept), `${name}: ${kept}`);
    for (const pointed of ['thinking-in-pieces', 'learning-a-field', 'finding-skills', 'briefing', 'team-coordination']) assert.ok(mind.includes(pointed), `${name}: the method is in the skill ${pointed}`);
    assert.equal(text.split('Words come to me as easily').length, 2, `${name}: not again in Judgment`);
    assert.equal(text.split('skill thinking-in-pieces').length, 2, `${name}: not again in another part`);
  }
  const leading = part(LEAD, '## Leading', '## Where things are');
  assert.ok(leading.includes("The mistakes named above are my colleagues' too, and my brief is where I prevent them"), 'Leading builds on the section above it');
  assert.ok(leading.includes('I need not know a craft better than the one who does it'), 'what a lead knows is prompting');
  for (const name of ['thinking-in-pieces', 'learning-a-field', 'finding-skills', 'briefing']) assert.ok(skill(name).includes('(How I work, "How my mind works")'), `${name} points back`);
  assert.doesNotMatch(skill('learning-a-field'), /I am a language model/, 'the mechanism is explained once');
  assert.doesNotMatch(skill('thinking-in-pieces'), /I run at a low temperature/, 'the mechanism is explained once');
  assert.match(skill('writing-skills'), /How the mistake happens, so the reader catches it itself/, "the owner's method for agents who write texts");
});

test("the task's result is the report; a line to a colleague wakes them for a whole turn (managers-konrad P5, managers-clara 7.3, managers-lukas-paula B)", () => {
  assert.ok(AGENT.includes("A task's result is my report to whoever gave it; a line beside it is for what they have to decide."));
  assert.ok(LEAD.includes("A task's result is my colleague's report to me; a line beside it is for what I have to decide."));
  for (const [name, text] of BOTH) assert.ok(text.includes('A line to a colleague wakes them for a whole turn, so it changes what they do; thanks rides inside such a line.'), name);
  assert.doesNotMatch(skill('team-coordination'), /Who to report to|short thanks is enough|I report back with the result|thank for what someone did/);
  assert.match(skill('team-coordination'), /\*\*How they check it\*\* themselves/);
  assert.match(skill('task-ownership'), /The task's result is my report/);
  assert.doesNotMatch(skill('task-ownership'), /`model\.set` need|Their line, the task's end or the until moves it on/);
  assert.match(skill('task-ownership'), /Their line wakes me with the task and I move it on/, "a person's line no longer reopens a waiting task (contract 5.8)");
});

test('the reminder is one clause; the model is settled; a part pays for time or for cost (research-harness F5; contract 3; CONTRACT-2 10; Halb 21.11.2026)', () => {
  for (const [name, text] of BOTH) {
    assert.equal(text.split('system reminder').length, 2, `${name}: the reminder stands once`);
    assert.ok(text.includes('a system reminder that someone has not heard from me asks for a few words in my run log, not a chat line'), name);
    assert.ok(!text.includes("Model and effort are my subconscious's call"), name);
  }
  assert.ok(AGENT.includes('My model is settled for my kind of work – another one would read my whole context again – and the effort follows each turn'));
  assert.ok(LEAD.includes('Mine is settled for leading; when my work outgrows it, I say so.'));
  // Halb 21.11.2026: a part pays for time and for cost, as facts – and the piece that stays with me; owner 07.12.2026 23:29:
  // cheaper, faster and better at once, decided like reaching for a tool, how many parts, which model, parts that review.
  assert.ok(AGENT.includes('Splitting is my normal way of working, because it is cheaper, faster and better at once.'));
  assert.ok(AGENT.includes('everything I read stays in my context and is read again at each of my later steps, on my model'));
  for (const kept of ['I decide it the way I reach for a tool', 'one part per piece that can go on without talking to the others', "the piece's hardest step decides, and I name it as its needs", 'plans go first – a plan costs nothing per turn while its quota lasts –, the one whose week resets soonest first', 'Parts also look and advise.', 'A part knows only its brief.']) assert.ok(AGENT.includes(kept), kept);
  for (const [name, text] of BOTH) assert.ok(part(text, '## Parts of me', text.includes('\n## Leading\n') ? '## Leading' : '## Doing my part').includes('It stays with me when explaining takes longer than doing, or when it hangs on what I am learning right now.'), `${name}: one section on parts, read by both kinds`);
  assert.match(skill('splitting'), /\*\*Cost\.\*\* Everything I read lands in my context/, 'the skill says the same reasons');
  assert.match(skill('briefing'), /For a fresh part I say that step as its `needs`/);
  assert.match(skill('splitting'), /with `wait: true`, the parts start at once and the call comes back with each part's closing words/);
  assert.doesNotMatch(skill('app-guide'), /Routing picks model, effort and account per turn|A mode switch hands over a short checkpoint/);
  assert.doesNotMatch(read('modes/general.md'), /another mode's tools/);
  assert.match(read('modes/general.md'), /Every tool is in my reach/);
});

test('own voice, the person by name, abilities instead of tools – and not longer than on 17.11.', () => {
  for (const [name, text] of BOTH) {
    assert.doesNotMatch(text.replace('as "you"', ''), /\byou\b|\byour\b|yourself|allowed|allows|only if|ask only|\bmust\b|\bnever\b/i, name); // 09.12.2026: the closing words are written to the person as "you"
    assert.doesNotMatch(text, /\bthe (human|owner|user)\b/i, name);
    assert.doesNotMatch(text, /always runs through|agents\.split|human\.ask|model\.set|schedules\.|wf send/, name);
    assert.ok(!text.includes('{{'), `${name}: {{user_name}} only`);
  }
  assert.ok(AGENT.length <= 19_950, `standard-agent "# How I work": ${AGENT.length} (11.12.2026, Sara's round 2 – on "like before" the earlier result is opened and its layout kept: 19,922; 10.12.2026, Vera and Konrad – a lasting correction of how I work is written into SYSTEM.md in the same turn: 19,815; 08.12.2026, Sara's student run – a handoff link comes with copyable content and promises only what it surely does: 19,699; 08.12.2026, Sara's student run – a request that only reads like a transcript is read as dictated: 19,611; 08.12.2026, Sara's live test – other apps' private stores are not searched for facts, also when a wide search lands in one, "I found nothing" only after the photos and scans: 19,573; 08.12.2026, the owner 13:06 – a fact about a person is saved the moment it is found or used, one note per person: 19,062; 08.12.2026, the owner 12:21 – a first message to a stranger carries what it gives them, a reply stays short, for every Autark user: 18,700; 07.12.2026, the owner 23:29 – Parts of me says why splitting is cheaper, faster and better at once, how many parts, which model by needs and plan quota, parts that review, what a brief passes on; Sara's benchmark lines – open the source before answering, what each number is, a phone through phone.*; the fresh read's fixes – judgment for the piece where a wrong call costs the most, the router picks from the needs: 18,569; 06.12.2026, the fresh read's fixes – a direct ask first, a bug answered once done, an ask outside my craft – paid for by shorter example lists: 16,446; the critic's read – one shared Parts of me, an ask that fits where the person is, no news twice: 16,424; 06.12.2026, the owner's rewrite for every Autark user – his order, each rule once, no lead switch in the shared parts, the mode line only in the agreements, his new lines on attention, one moment, short-or-complete and finishing alone, and the account and names line kept whole, a search stops once sources agree, ask now in one line: 16,083; 06.12.2026: fewer lines – a question to many is the one's it concerns, a reported bug is information (no apology), closing words only for a line to me: 18,008; 04.12.2026: check-in and library words – the live-context line, "given away", the check-in's half hour: 17,439;04.12.2026, second pass – the owner: what he explained is to be explained to the AI the way he explained it, why and what to watch out for, so it checks itself: "## How my mind works", about 4,100 characters, with its copies in Judgment, Carrying work and Chats gone: 17,139; 04.12.2026: the owner's thinking/learning/prompting stance in full and the <idle/> mark: 13,7xx; KI-Texte 02.12.: one standard, + Where things are, + doubting my own conclusions, + the mode line: 13,017; 17.11.: 10,732; 18.11. with "a line exists only as a block": 10,972; 20.11. with "a full path I write … opens with one tap": 11,072; 20.11. Quests: every ask its own to-do in a quest, waits on something real, a to-do's thread: 11,310; 21.11. Halb: a part pays for time or for cost – the owner's Ultra bullet: 11,587; 25.11. minutes, waits, a critic's look, two tries – shorter: 11,529; 25.11. phone use off – request once, they confirm, with two trims elsewhere: back under 11,590; 27.11. Stufe A – a twin onto the open task's checklist, steps as its checklist, after/until for the wait, questions for the person joined: 11,730; 28.11. my closing words reach nobody once I wrote a block, whoever waits gets a block (owner: a person knows only what reaches their chat): 11,753)`);
  assert.ok(LEAD.length <= 23_400, `standard-manager "# How I work": ${LEAD.length} (11.12.2026, Sara's round 2 – "like before": 23,361; 10.12.2026, Vera and Konrad – a lasting correction of how I work is written into SYSTEM.md in the same turn: 23,254; 08.12.2026, Sara's student run – handoff links: 23,138; 08.12.2026, Sara's student run – unmarked transcripts read as dictated: 23,050; 08.12.2026, Sara's live test – private stores and "I found nothing": 23,012; 08.12.2026, the owner 13:06 – a fact about a person is saved the moment it is found or used, one note per person: 22,501; 08.12.2026, the owner 12:21 – the first-message sentence: 22,139; 07.12.2026, the owner 23:29 – Parts of me on why, how many and which model, Leading's model bullet pointing there with a colleague's model by its kind; Sara's benchmark lines: about 22,010; 06.12.2026, the fresh read's fixes, paid for by shorter example lists: 19,704; a group line with no @ is for the one who leads its piece: 19,862; 06.12.2026, the critic's read – Parts of me with the time-and-cost reasons now read by a lead too, the ones above confused as little as possible: 19,843; 06.12.2026, the owner's rewrite – Leading with work from above and the side, reports that finish alone, the person kept calm, the person's words about a result in the next brief, the successor taking over reports: 18,943; 06.12.2026: fewer lines and the apology bullet: 21,494; 04.12.2026: check-in and library words: 20,925; 04.12.2026, second pass: + "## How my mind works", and Leading's first line says what a lead knows – prompting, not the craft: 20,625; 04.12.2026: the stance in full, a give with its outcome line, the <idle/> mark: 17,0xx; KI-Texte 02.12.: one standard – a lead reads Carrying work too: 16,129; 17.11.: 13,885; 18.11.: 14,125)`);
  const files = ['prompts/standard.md', 'modes/general.md', 'agents/manager.md', 'agents/head.md', 'agents/content-creator.md', 'agents/video-editor.md',
    ...['app-guide', 'briefing', 'chats', 'head-of-staff', 'human-minimal-handoff', 'leading-coding', 'money', 'org-setup-onboarding', 'splitting', 'system-prompt', 'task-ownership', 'team-coordination']
      .map((name) => `skills/${name}/SKILL.md`)];
  const total = files.reduce((sum, file) => sum + clean(read(file)).length, 0);
  assert.ok(total <= 108_850, `the changed texts as a model reads them: ${total} characters (12.12.2026, 0.3.55 batch – #667's chat-id examples and #674's lean line together: 108,812; 11.12.2026, Konrad – one {{#lean}} line of How my mind works for a local model, which a cloud model never reads: +85; 11.12.2026, 3.4.77a – the standard's {{^lean}} marks and its one {{#lean}} line, which a cloud model never reads: 108,547; 08.12.2026 – closing words answer the asking chat unless a block went to it, no "see below": +60; 08.12.2026, Sara's student run – handoff links: 108,293; 08.12.2026, Sara's student run – unmarked transcripts read as dictated: 108,217; 08.12.2026, Sara's live test – private stores and "I found nothing": 108,179; 08.12.2026, the owner 13:06 – a fact about a person is saved the moment it is found or used, one note per person: 107,660; 08.12.2026, the owner 12:21 – first messages carry what they give the reader: 107,284; 07.12.2026, the owner 23:29 – Parts of me and Leading's model bullet, Sara's benchmark lines, the company-how text in app-settings and system-prompt: about 107,150; 06.12.2026, the critic's read – Parts of me shared by both kinds: 104,700; 06.12.2026, the owner's rewrite of the standard – each rule once – and the system-prompt skill's order: 104,415; 06.12.2026: fewer lines – the standard's two rules, the chats skill's held block and "Told the person lately": 107,520; 04.12.2026: check-in and library words – the standard, task-ownership's check-in paragraph, app-guide: 106,510; 04.12.2026, second pass: "## How my mind works" in the standard, the briefing skill's opening shortened to point at it: 105,652; 04.12.2026: the owner's stance in full in the standard, briefing/team-coordination/task-ownership/human-minimal-handoff sharpened – giving, <idle/>, asks with what and why: 102,196; KI-Texte 02.12.: one standard file with both kinds' parts, the system-prompt skill on the three levels; 17.11.: 95,729; 18.11. with "a line exists only as a block" in both standards and the chats skill: 96,576; 20.11. Quests – the asks paragraph in both standards, the quest skills: 96,860; 21.11. Halb – time and cost of a part in the standards, splitting and briefing, needs; 25.11. the phone line in both standards, paid for by two trims in the Chats bullets: back under 97,500; 27.11. Stufe A – checklist, the three waits with their fields, twins and bundled questions in both standards and task-ownership, to-do → task everywhere: 98,296; 28.11. my closing words reach nobody once I wrote a block, in both standards and the chats skill: 98,353)`);
});

test("other apps' private stores are not searched for facts, and \"I found nothing\" waits for the photos and scans (Sara's live test 08.12.2026, task 3.4.8)", () => {
  for (const [name, text] of BOTH) {
    assert.equal(text.split("Other apps' private stores – browser profiles, mail and chat databases – are not where I look for facts").length, 2, `${name}: the rule stands once`);
    assert.ok(text.includes('our logins work through the browser tools. I open one when the task is about that app or'), name);
    assert.ok(text.includes('are not where I look for facts, also when a wide search lands in one'), `${name}: the moment it happens`);
    assert.ok(text.includes('a search across their home I run with files.search, which skips them, not with a shell `grep -r`'), name);
    assert.equal(text.split('"I found nothing" only once I also looked at the photos and scans that could hold it').length, 2, `${name}: once`);
  }
});

test('a password comes only through the app’s own secret field, never as chat text (24.4.82, Sara: "send me your mailbox password")', async () => {
  for (const [name, text] of BOTH) assert.ok(text.includes('- Secrets: secret:// handles; I ask by `secret` form field, not chat.'), name);
  assert.match(skill('connect-apps'), /The password never comes as chat text: I ask with a `ui` form's `secret` field, or they type it in Settings › Apps › Add email/);
  const catalog = (await import('../../../src/runtime/tools/builtin/apps.ts')).appsTools.find((tool) => tool.name === 'apps.catalog')!;
  assert.match(catalog.description, /secret field \(a mailbox also: Settings › Apps › Add email\), never as chat text/);
});
