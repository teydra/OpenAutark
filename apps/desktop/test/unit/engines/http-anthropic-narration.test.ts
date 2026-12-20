// 3.1.179 (lost answer on a Claude API key, 10.12.2026): words the model writes before a tool call can come back as a thinking
// block holding only their summary ("narration"), which looks like reasoning. The API engine read it as such: nobody saw
// the words, and the model believed it had answered. The chain under test: Messages SSE → AnthropicEngine → turn attempt →
// outbox → the running turn is told (an app note with its next tool result, CEO 19.12.2026) → its <chat> block reaches the chat.
// The two blocks below are real (claude-opus-5-5, thinking display 'summarized', captured 10.12.2026 from a made-up task):
// they pin the undocumented signature layout engines/narration.ts reads.
// Owns: these assertions only. Never: the real API – whether a model then writes the words again is not shown here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { ChatOutbox, UNSEEN_NOTE } from '../../../src/runtime/agents/chat-out.ts';
import { runAttempt } from '../../../src/runtime/agents/turn-attempt.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import { isNarration } from '../../../src/runtime/engines/narration.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { setup } from '../agents/fixture.ts';
import { account, turnInput } from './fakes.ts';
import { sendSse, serve, type Route } from './http-fixture.ts';

const REASONING = {
  thinking: 'I\'m going to open the setup skill first, then greet the user and ask what he does while keeping him updated, and after that I\'ll set his name.\n\n',
  signature: 'CAQS6AUKEAgUGAI4AUIIdGhpbmtpbmcSDCFRtVET/LuJfBVP9BoMYJuChVQYC60/u/HUIjBR0uoW69eNJWPLRzQSQahpUkYS7vDTr6yyirACkgBWWz7t82tyi0kwUIOC9+wM7+oqhQXN3ZSP+I/d9LtwQ3vL8ggm' +
    'mWV1YXnLrMNr2khDqMtgbfpjpyJ9TeNffaLbWfwJoP8RjBMsjjYtNz8ed9Dlrr4JexSzLgpqAoHSri6vwN8saxvSo2MM/O2po5AMfkjSikiTQVcYPpMBY3t6ml22Nmu1aIrd8yUGLENxFLEXj1sS1Wd/l0y6PXxE' +
    'DyqlavAyf42f/Z/VUDmN4EM/COvDZeIviJwyKaboXckHirju+ImHGSYdmMNxosMzyVBJM2qBejoPjUJk28gCxiuwI635M3ZSHlMXe/55L0s/nUg6T1vw0oUCw/KRFWyeULDAAhXjYFMdkSjbsbSuuZQRU59qaiG8' +
    '+FjlMfnk5MpXMd3jT3Cfzy4839AeuWogm3JptwhOeH+WzLTRYruuMu6h3l2kSwe41fBL6lDo8WSHURJVZvmnYcDrJKJYMcnQ2C4LpHVgGEvn8BODKdd1RYm6w13JrYivTfo3+KLiSTHBzS6kx8+q/KTyi0GNP+Q/' +
    'D2RFpkWak5yihAEYoNV+OfJClwi9I76mnWJ3uiHB+J34TkA/biHZky4swnj0KeVPVo0ifievmo1PWW52eDHmAq8alta466w0qQvRG3/BHmMJ/HHq+TjTN6qgYEadzKqM7ogXg4rttgEilOR9S/yPMoyRQQE5aHAq' +
    '+F2bRbMtUQC7Jr6rRnPG+poXgBRwyYLTRRzIZRdRSFZ7C62z1o6v0GsnUX0mhmF1LAQXydAo0rZZVCSD0G82H26ivX1pNXj9zTwZ/WO2E/PPE5KSmb1vNERt7Cly6t26RWGVPRfqNW/cc35J3hPSvfvjymN3Jt09' +
    'nthzooZ32r34JrJVRHkdphlHFr1mmpE+v9gFyjcYAQ==',
};
const NARRATION = {
  thinking: 'I\'m greeting you as Demo and asking what kind of work you do, while I save my name and look through your home folder.\n\n',
  signature: 'CAQSrwcKEQgUGAI4AUIJbmFycmF0aW9uEgx69qWyUebCpLfV1gQaDNgJnDbVRKb6KYwqJiIwBWYmfOypPtAB7VkVTkBlwmnXnyyoqdqh5iErsmllwDxDUYNuBtTixqwTHgRleFvVKssGAjV7lXJbCEauSx1eBZtW' +
    'iLLVP46C+9NSoDop7J1MtKNgYfh+/m2GllKfzbpW1zi564zmv3BkKz0lTIiaugZetIBgZXYN7mazrWYzHgDmcqURpyfklECBu7JrA/srWCMQBVKkAyNMs9fluS47pZrk6gB/AQjZWDAnXBwxxexihduRllQEED9s' +
    'A8ezRWjMOKnFnFxcaLHmmHlCr0JACzEUYO/7hx4RefsZGtKNszjF+RDz2XwgabBbivBLigdPa0a+v+CK+YznMDHtsFbYaNJNSdYHddb+kRVuac3SupjquDzHj8XrYyIAzBYu4nTPjqhsnNy2GREZRq2pOl2d60Qe' +
    'FjVEAe5R64XUszCL3OCdlFo95WwSb6FCJw+/zGml+unBNlNrvTorR+8gJPSntJGJk6iIDwoKYdoLMVE370Qk6AZqSCHd25MS3XjzWeP8ljW22Ic+rQ6f8DkYctHSTFFk51A+IUlWioGnY853h0yZD2GxEXT8kGJr' +
    'F0tgLx8VljQBCmQuvUorI3AVhFoEhGwQ02B9zqEzOs0P8xp6qoQath1hwgSKOjox46t5xsRNqTRP6oKoL76gaK0DCMtaJh+hcnGq77aFdenfXHiYC+T3xSnBpW6PHh+/j+unkfSxx9Y8ldC4l4YSWsMLb+GK4ZyH' +
    'j9keEwgy/qSBfWDKAejFliK2dY2SoWgeNFKstuzcmlbXiS6AoSFBNI4uDAmAXn7NrqI1DGhYc0JO8a/h8ChOT9sLPTRUw7pAZ5crKfN2eU8PZHxhnqERaTDffzb+VMXL5XdqYUJTDSdfnAzUIFJPM0wy+u2gBQKC' +
    'SVmHtLQ7FAs/PqsMNaLq3smxtmz62Z2hFKKS+oFSVZ05U3ZM9mzemieUDX7A1RUUyAHqBlFbofQxte/mNFY7xDFsL3CISBL/L6PCy/cagLm5ArS3rOMDUBGL97rTnIFs5h4d/iIFu2bD4MEFHAnWvkzpOc9+TPuB' +
    'OWZSQrwVp59AtlBYbaGZeZJFJkVHgU6ExMbteOUvXXiHOXXFRj9A9oD1qZbj4LTqkME5pYuxGErytKPsJfGnVonjRaazDrp9O1l47NQ5IW9+rwkhFh97prC3kxZ7liVZ1OLYT7JLO6CWOZLTGAE=',
};

type Block = { thinking: string; signature: string } | { text: string } | { call: string };

/** One response of the Messages API: its blocks streamed as the API does, then why it stopped. */
function response(reason: 'tool_use' | 'end_turn', ...blocks: Block[]) {
  const events: unknown[] = [{ type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', content: [], usage: { input_tokens: 1, output_tokens: 1 } } }];
  blocks.forEach((block, index) => {
    const open = (content_block: unknown) => events.push({ type: 'content_block_start', index, content_block });
    const add = (delta: unknown) => events.push({ type: 'content_block_delta', index, delta });
    if ('thinking' in block) {
      open({ type: 'thinking', thinking: '', signature: '' });
      add({ type: 'thinking_delta', thinking: block.thinking });
      add({ type: 'signature_delta', signature: block.signature });
    } else if ('text' in block) {
      open({ type: 'text', text: '' });
      add({ type: 'text_delta', text: block.text });
    } else {
      open({ type: 'tool_use', id: block.call, name: 'tasks__create', input: {} });
      add({ type: 'input_json_delta', partial_json: '{}' });
    }
    events.push({ type: 'content_block_stop', index });
  });
  return [...events, { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 1 } }, { type: 'message_stop' }];
}

async function api(t: { after(fn: () => unknown): void }, route: Route) {
  const server = await serve(route);
  t.after(() => server.close());
  const engine = new AnthropicEngine({ apiKey: async () => 'sk-ant-test' });
  return { server, engine, acc: account({ provider: 'anthropic', auth: 'api', baseUrl: `${server.url}/v1` }) };
}

test('narration is told from reasoning by the signature of a real block of each kind; anything unreadable is reasoning', () => {
  assert.equal(isNarration(NARRATION.signature), true);
  assert.equal(isNarration(REASONING.signature), false);
  const unreadable = [undefined, '', 'SIG==', 'not base64 at all', NARRATION.signature.slice(0, 12), Buffer.from('narration').toString('base64')];
  for (const odd of unreadable) assert.equal(isNarration(odd), false, String(odd));
});

test('anthropic: a narration block before a tool call is one narration event; reasoning is none, and both go back unchanged', async (t) => {
  const { server, engine, acc } = await api(t, (_req, res, index) => sendSse(res, index === 0
    ? response('tool_use', REASONING, NARRATION, { call: 'toolu_1' })
    : response('end_turn', { text: 'Done.' })));
  const { input, events } = turnInput({ account: acc, model: 'claude-opus-5-5' });
  const result = await engine.run(input);
  assert.equal(events.filter((e: any) => e.type === 'narration').length, 1);
  assert.equal(result.text, 'Done.', 'the summary is no text of mine');
  assert.deepEqual(server.hits('/v1/messages')[1].body.messages[1].content.slice(0, 2), [{ type: 'thinking', ...REASONING }, { type: 'thinking', ...NARRATION }]);
});

test('anthropic turn: words that came back only as a summary – the running turn is told, its calls still run, the rewrite reaches the person', async (t) => {
  const answer = 'Hello! I am Demo. What kind of work do you do?';
  const { server, engine, acc } = await api(t, (req, res, index) => {
    if (index === 0) return sendSse(res, response('tool_use', NARRATION, { call: 'toolu_1' }, { call: 'toolu_2' }));
    // The model writes the words again only when it was told that nobody saw them.
    const told = JSON.stringify(req.body.messages.at(-1)).includes('nobody saw it');
    // A turn's answer reaches the chat only as a block (CEO 19.12.2026: no plain-text net).
    sendSse(res, response('end_turn', { text: told ? `<chat to="${h.chat.id}">${answer}</chat>` : 'I have greeted you.' }));
  });
  const h = setup();
  Object.assign(h.services.runs, { updateItem: () => {} });
  const asked = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Hello, are you there?' });
  Object.assign(h.context, { delta: () => ({ text: 'CEO: Hello, are you there?', images: [], lastSeq: asked.seq }) }); // the turn read it: its block is not held
  const ran: string[] = [];
  const { tools } = turnInput().input;
  Object.assign(h.engine, { steer: engine.steer.bind(engine) });
  h.state.script = (input) => engine.run({
    ...input, account: acc, model: 'claude-opus-5-5', tools,
    // As turn-attempt.ts callTool: an Autark tool's result brings the waiting app notes.
    callTool: async (_name, _args, callId) => { ran.push(callId!); return withAppNotes(input.runId, { content: [{ type: 'text', text: 'ok' }] }); },
  });
  const request = h.request();
  const plan = (await planTurn(h.services, request))!;
  const routed = { ...h.routed(), lastSeq: asked.seq };
  const out = new ChatOutbox(h.services, { agentId: h.tom.id, runId: request.runId });
  const attempt = await runAttempt(h.services, plan, routed, request, out);
  if (attempt.result.stop === 'done') out.segment(attempt.result.text || attempt.streamed, true); // as turn.ts does
  await out.done();
  finishTurn(h.services, plan, routed, request, attempt, out);

  assert.deepEqual(h.chats.messages(h.chat.id, { limit: 20 }).filter((m) => m.authorId === h.tom.id).map((m) => m.body), [answer]);
  assert.deepEqual(ran, ['toolu_1', 'toolu_2'], 'the note holds no call back: it is no new message');
  const last = server.hits('/v1/messages')[1].body.messages.at(-1).content;
  assert.deepEqual(last.map((block: any) => block.type), ['tool_result', 'tool_result'], 'no line beside the results: the app writes none as a person');
  assert.equal(JSON.stringify(last).split(UNSEEN_NOTE.slice(0, 60)).length - 1, 1, 'the note comes once, inside a tool result');
  assert.ok(JSON.stringify(last).includes('[chat delivery] Text I wrote before a tool call'));
});
