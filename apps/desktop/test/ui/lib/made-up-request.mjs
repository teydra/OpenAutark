// A model request as Claude Code writes it, made up and long enough to try the Context page: a billing header, the system
// prompt, 25 tools with long descriptions, a live block with notes, skills and models, a long chat of a person, a colleague and
// the agent with its tools, after a compaction the live block again inside a tool's result, and what the program tells the
// provider only (betas, context_management, data_flow).
// Owns: that data. Never: real people, chats or paths.

const HUB = ['agents__split', 'agents__split_results', 'agents__split_tell', 'chat__open', 'chat__read', 'chat__send', 'compact', 'context__restore',
  'knowledge__find', 'knowledge__open', 'memory__write', 'shell__exec', 'tasks__list', 'tasks__save', 'tools__call', 'tools__find', 'web__fetch'];
const OWN = ['Bash', 'Edit', 'Glob', 'Grep', 'Read', 'WebSearch', 'Write', 'NotebookEdit'];
const ABOUT = [
  'Splits my work into parts of me that run side by side and come back into me. A part starts fresh and knows only its brief.',
  'Returns the full results of my split parts, also while they still run.',
  'Writes to my split parts while they work, steers them, calls one back early with what it has or stops it.',
  'Opens a chat with one or several others and returns its id. With one name it is my 1:1 with them.',
  'Reads a chat’s messages as lines, newest last. Without arguments I get the last two days.',
  'Posts my message into chats and task threads here, to the people and colleagues of this company.',
  'Makes my context small: I hand over to myself and drop what is used up.',
  'Returns the exact original of a compacted or shortened item: a message by its chat and number.',
  'Two searches by the words of a job; knowledge.open opens a hit.',
  'Opens a hit of knowledge.find by its id or web address, a skill by its name, page by page.',
  'Keeps a short Markdown note for the turns after this one.',
  'Runs a shell command on this PC or a linked one and returns its output.',
  'Shows the work as it stands: my quests one line each, or one quest or to-do whole.',
  'Adds a to-do or changes one: without id it is new, with id only what I name changes.',
  'Runs any tool by its name, with its arguments in args.',
  'Finds tools by the words of a job, or returns a family or exact names with full arguments.',
  'Fetches a web page or an API response as plain text, up to about 2 MB.',
  'Executes a given bash command and returns its output. The working directory persists between commands.',
  'Performs exact string replacements in files. The old text must be unique in the file.',
  'Fast file pattern matching. Supports glob patterns such as "**/*.ts" and returns paths.',
  'A content search built on ripgrep. Full regular expression syntax, filtered by glob or type.',
  'Reads a file from the local filesystem. Results are returned with line numbers.',
  'Searches the web and returns result blocks with titles and addresses.',
  'Writes a file to the local filesystem, overwriting it if there is one.',
  'Replaces the contents of one cell of a notebook.',
];
const TOOLS = [...HUB.map((name) => `mcp__workforce__${name}`), ...OWN].map((name, i) => ({
  name,
  description: `${ABOUT[i]}\n\nUse it when the step needs it. ${'It reports what happened and what did not, so I can decide what comes next. '.repeat(3)}`,
  input_schema: { type: 'object', properties: { target: { type: 'string', description: 'What it acts on.' }, limit: { type: 'integer' } }, required: ['target'] },
  eager_input_streaming: true,
}));

const SKILLS = ['memory', 'rich-answers', 'tasks', 'release-notes', 'briefing', 'devices', 'learning-a-field', 'publish', 'representation', 'splitting',
  'team', 'thinking-in-pieces', 'chats', 'money', 'skills', 'writing-style', 'travel-bookings'];
const HEADER = 'model | released | takes in | overall | intelligence | Arena (people’s votes) | $ per 1M tokens in / out | paid by | note';
const models = (rows) => `# Models
For each piece I take as little model and effort as manages its hardest step well, rework counted. Where others build on the result, what counts is how rarely it fails.
Benchmark figures, not our price; "–" = not measured, never zero.
${HEADER}
${rows.join('\n')}
Sources: made up for a test (CC BY 4.0).`;
const ROWS = [
  'Aurora Large 5.2 | 2026-11-09 | pictures, sound | 65 (max) | 61 | 1505 | 8 / 40 | plan | for leading, hard decisions, final judgement',
  'Aurora 5.6 | 2026-12-21 | pictures | 63 (high) | 65 | 1494 | 4 / 20 | plan | for leading and hard decisions; strong at 3D scenes and games',
  'Aurora Mini 5.6 | 2026-12-21 | pictures | 58 (max) | 57 | 1492 | 2 / 10 | plan | for most parts of a job, not final judgement',
  'Aurora Nano 5.5 | 2026-10-07 | pictures; sound on API key | 34 (high) | 35 | 1424 | 0.1 / 0.5 | plan | for simple parts with clear instructions',
  'Borealis-6-Swift | 2026-09-22 | text only | 28 (max) | 26 | 1441 | 0.1 / 0.5 | plan | weak overall: only bulk work and tiny pieces with an example',
];
const notes = '# My notes\n- The release goes out on Fridays; Alex wants one short line about it, not a report.\n- Tests run on the cloud machine when this PC is busy.';
const skills = `# My skills
Before work of a kind one of these covers, I open it: knowledge.open <name> loads its text.
${SKILLS.map((name) => `- ${name} – I read this before work of its kind – how it is done here and where it goes wrong.`).join('\n')}`;
const LIVE = `<live>\n${notes}\n\n${skills}\n\n# Where I am\nOn the PC build-box (Windows 11), in the company Northwind. Now: Fri 25 Dec 2026, 09:14.\n\n${models(ROWS)}\n</live>`;
const AGAIN = `My context was shortened in the middle of this turn, so my live block stands here again, as things are now:\n\n<live>\n${notes}\n\n# Where I am\nOn the PC build-box, 11:40.\n\n${models(ROWS)}\n</live>`;

const SYSTEM = `# Autark
I work in Autark. People and long-lived AI agents form a company here and work in it together.

# Me
I am Robin, the builder of the settings pages. I report to Alex.

# How I work
${'I own the result, not the attempt. A goal I take on whole, or I say plainly that I won’t and why. A piece is finished when it exists, works and has been checked against something other than my own opinion.\n'.repeat(8)}`;

const said = (seq, who, text) => `[7.1.5 · ${who} · ${String(9 + Math.floor(seq / 20)).padStart(2, '0')}:${String(seq % 60).padStart(2, '0')} #${seq}] ${text}`;

/** The request's body; `turns` steps of work, each two calls with their results. */
export function madeUpRequest(turns = 60) {
  let calls = 0, seq = 1;
  // It begins as a session after a compaction does: the app's line, then the handover as a turn of the agent's own.
  const messages = [{ role: 'user', content: 'What follows is my handover and the messages still open, each once under its chat id; nothing of what came before is lost.' },
    { role: 'assistant', content: 'Where I stand:\nThe settings page is half rebuilt: the headings are done, the fields are next.\nAlex wants the headings a bit bigger. The tests run on the cloud machine.\nNext: part 1, then the pictures for him.' },
    { role: 'user', content: [
    { type: 'text', text: '<system-reminder>\nThe user’s email address is alex@example.com.\n</system-reminder>' },
    { type: 'text', text: LIVE },
    { type: 'text', text: said(seq, 'Alex (CEO)', 'Please rebuild the settings page so that it reads well on a phone.') },
    ] }];
  const step = (words, name, input, result) => {
    const id = `toolu_${++calls}`;
    messages.push({ role: 'assistant', content: [...(words ? [{ type: 'text', text: words }] : []), { type: 'tool_use', id, name, input }] });
    messages.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: Array.isArray(result) ? result.map((text) => ({ type: 'text', text })) : result }] });
  };
  for (let i = 0; i < turns; i++) {
    step(i % 4 === 0 ? `I look at part ${i + 1} of the page first, then I change it.` : '', 'Read', { file_path: `src/settings/part-${i + 1}.tsx` },
      // A file that quotes a live block is not the live block.
      i === turns - 3 ? '1\t// an example in a comment:\n\n<live>\n# My skills\n- quoted – not mine\n</live>\n' : `1\timport { Field } from './field.tsx';\n2\texport const Part${i + 1} = () => <Field name="part ${i + 1}" />;`);
    step('', 'mcp__workforce__shell__exec', { command: `node --test test/settings/part-${i + 1}.test.ts` },
      i === Math.floor(turns * 0.7) ? [AGAIN, `✔ part ${i + 1} (41 ms)\n4 tests passed`] : `✔ part ${i + 1} (41 ms)\n4 tests passed`);
    if (i % 9 === 4) step('', 'mcp__workforce__chat__send', { to: '7.1.5', text: `Part ${i + 1} is done and tested.` }, `Sent as #${++seq}.`);
    if (i % 12 === 7) messages.push({ role: 'user', content: [{ type: 'text', text: said(++seq, 'Alex (CEO)', 'Good. Make the headings a bit bigger, please.') }] });
    if (i % 15 === 9) messages.push({ role: 'user', content: [{ type: 'text', text: said(++seq, 'Builder', 'The build of the last version is green, you can go on.') }] });
  }
  return {
    model: 'claude-opus-5-6', max_tokens: 64000, stream: true,
    system: [
      { type: 'text', text: 'x-anthropic-billing-header: cc_version=2.1.0.a1b; cc_entrypoint=sdk-ts;' },
      { type: 'text', text: 'You are a Claude agent, built on Anthropic’s Claude Agent SDK.' },
      { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
    ],
    tools: TOOLS,
    betas: ['made-up-tools-2026-01-01', 'made-up-thinking-2026-02-02', 'made-up-long-context-2026-03-03', 'made-up-cache-2026-04-04', 'made-up-files-2026-05-05'],
    context_management: { edits: [{ type: 'clear_made_up_thinking_20260101', keep: 'all' }] },
    data_flow: { session: { type: 'made_up_session', id: 'session-1' }, edges: [1, 2, 3].map((n) => ({ source: { type: 'tool', id: `tool-${n}` }, action: 'made_up', destination: { type: 'model', id: 'model-1' } })), complete: true },
    messages,
  };
}
