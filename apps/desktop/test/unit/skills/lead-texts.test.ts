// KI-Runde 17.11.2026 (texts v1: draft-b's test, fitted to the merged texts): the skills and role templates a lead and its colleagues read say what the standards say – a lead
// leads through its brief, proof belongs to the maker, the model is chosen where a context starts and a colleague keeps
// it, the task's result is the report, one voice toward the person, the person's attention after our own ways, the
// person's words kept verbatim in a SYSTEM.md. Evidence: the maintainers'
// readings of real managers' and employees' runs (kept private).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
/** A shipped text with its line breaks folded, so a sentence can be found across wrapped lines. */
const text = (file: string) => readFileSync(path.join(RESOURCES, file), 'utf8').replace(/\s+/g, ' ');
const skill = (name: string) => text(`skills/${name}/SKILL.md`);
/** A page of a skill (`knowledge.open <skill>/<page>`): a top-level .md beside its SKILL.md. */
const page = (id: string) => text(`skills/${id}.md`);

test('a lead leads through its brief: no "me included", proof with the maker, a good result closed without a line', () => {
  assert.doesNotMatch(text('agents/manager.md'), /me included/);
  assert.doesNotMatch(text('agents/head.md'), /everything else I do myself/);
  assert.match(text('agents/head.md'), /speak to the person myself about my area/, 'one voice: the head speaks for its area');
  assert.doesNotMatch(text('agents/manager.md'), /what matters across the areas reaches them through me/);
  assert.doesNotMatch(skill('head-of-staff'), /often me|report in a line|thank for the result/);
  assert.doesNotMatch(skill('leading-coding'), /I run or read the proof myself|code runs on a strong model with high or xhigh/);
  assert.match(skill('leading-coding'), /Proof belongs to the one who built it/);
  assert.match(skill('briefing'), /A good result I close without a line/);
  assert.match(skill('briefing'), /What I state as fact I have seen/);
  assert.match(skill('briefing'), /the way its audience meets it/);
});

test('the model is chosen where a context starts and a colleague keeps it', () => {
  assert.doesNotMatch(skill('briefing'), /leaving its model unset keeps mine/);
  assert.match(skill('briefing'), /A colleague keeps its model, because its context lives there/);
  assert.doesNotMatch(page('team/organisation'), /runs on the same models as I do/);
  assert.match(page('team/organisation'), /runs on the model its kind of work needs, which I name when I hire it/);
  assert.doesNotMatch(skill('tasks'), /the team's routing picks it/);
});

test('one report, one voice, a quiet way: the task\'s result reports, a block answers, status stays quiet', () => {
  const team = page('chats/team-chats');
  assert.doesNotMatch(team, /Who to report to|a short thanks is enough|One thanks with the result is enough/);
  assert.match(team, /Its result is the report/);
  assert.doesNotMatch(team, /The lead of a piece of work speaks to them for it/, 'stands once, in the SYSTEM.md each agent starts with');
  assert.match(text('prompts/system.md'), /goes to whoever leads the piece, and they speak for it/);
  assert.match(text('prompts/system.md'), /speak for my team with one voice/);
  const chats = skill('chats');
  assert.doesNotMatch(chats, /Everything I write is my thinking|not saved up for the end|`quiet` is for the record/);
  // CEO 19.12.2026: nothing posts a turn's last words – a chat gets only what I address to it, and a turn may end without a line.
  assert.match(chats, /it gets only what I address to it\. A turn may end without a line: when whoever wrote to me would\s+probably want an answer, I send it to them before I end/);
  assert.doesNotMatch(chats, /closing words/);
  assert.match(chats, /the next round is the maker's/);
  assert.doesNotMatch(chats, /my subconscious or I set it/);
});

test('the person\'s attention comes after our own ways; the examples ask only what is truly theirs', () => {
  const handoff = page('tasks/asking-the-person');
  assert.doesNotMatch(handoff, /Open your banking app|enter the code the shop sent to your phone|code only their phone or device has/);
  assert.match(handoff, /An item goes on their list after my own way was tried, and says what I tried/);
  assert.match(page('chats/team-chats'), /with what we tried/);
  assert.match(skill('head-of-staff'), /says what we tried/);
  assert.match(handoff, /A task the person wrote stays theirs/); // no longer in How I work (25.11.2026)
  assert.doesNotMatch(text('agents/video-editor.md'), /When I need human footage or voice/);
  assert.match(text('agents/video-editor.md'), /I take from what exists/);
  assert.match(text('agents/content-creator.md'), /I take from what they already recorded/);
});

test('a SYSTEM.md keeps the person\'s words verbatim, my lessons marked as mine; no line to the person about it', () => {
  const own = page('team/system-md');
  assert.doesNotMatch(own, /One line to my manager or the person|The wake says so|\*\*First task:\*\*/);
  assert.match(own, /in their words, with the day and the chat line they said it in, and nothing of mine beside it/);
  assert.match(own, /a lesson of my own is marked as mine with its day/);
  assert.match(own, /The first piece of work goes to them as a task of its own/);
  assert.doesNotMatch(page('team/organisation'), /gets one wake to look at the new one|when its mode is manager|I thank for what they did/);
  assert.match(skill('briefing'), /how they check it themselves before it comes/);
  assert.match(skill('briefing'), /The person's words as they said them, with the day/);
  assert.doesNotMatch(skill('briefing'), /The model is part of the brief/);
});

// Team-Call 21.11.2026 (owner: the first manager put manager-like agents on level two): "a colleague for an area that
// stays" in both standards and team-coordination (now chats/team-chats) made every hire an area of its own, so a doer with helpers led like a head.
// CEO 22.12.2026: the shape stands on the page team/setting-up-a-team, with personal agents only for whoever wants one.
// 25.11.2026 (Konrad's brief): the depth follows the amount of work – a head per area, topic leads under it where much comes in, a lead is no relay.
test('the organisation is as deep as its work: a head per area, topic leads where much comes in; the shape is explained and another proposed', () => {
  assert.match(page('team/setting-up-a-team'), /depth follows the\s+amount of work/);
  assert.match(page('team/setting-up-a-team'), /A lead in between\*\* when results wait on one look for hours/);
  assert.match(page('team/setting-up-a-team'), /One level less\*\* when a lead has one doer or passes work on unchanged: a relay/);
  assert.match(page('team/setting-up-a-team'), /propose another shape where one would serve them better\. The one they choose stands/);
  assert.match(page('team/organisation'), /knowledge\.open team\/setting-up-a-team/, 'the shape stands in one place');
  for (const file of ['prompts/system.md', 'prompts/work-handing-over.md', 'skills/chats/team-chats.md', 'agents/manager.md'])
    assert.doesNotMatch(text(file), /for an area that stays|I make its head|builds its own area|for example programming or social media/, file);
});
