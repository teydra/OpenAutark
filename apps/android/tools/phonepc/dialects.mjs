// How a model is asked and answers, in the three interfaces the phone proofs meet: OpenAI Chat Completions (an API connection), the
// Anthropic Messages API (Claude Code) and the OpenAI Responses API (Codex).
// Owns: reading a request's tools, its newest words from outside the model and the results given since; writing one tool call or a
// few words back, streamed or whole. Never: decides what the answer is (stand-in.mjs), or needs a key.

const words = (content) => (typeof content === 'string' ? content : JSON.stringify(content));
/** The text of a list of parts; a part without text (a picture) by its type. */
const said = (content) => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? `[${part.type}]`).join('\n'));
const json = (res, value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
function stream(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
}

const chat = {
  // The runtime puts lines of its own as the user after a tool's answer (the pictures it brought, a line that came meanwhile): the turn is
  // still about the line before them. After a finished answer a new line is the newest, whatever it names.
  read(body, names) {
    const isUser = (message) => message.role === 'user', newestOne = body.messages.findLastIndex(isUser);
    let last = newestOne;
    while (last > 0 && !names(words(body.messages[last].content)) && ['tool', 'user'].includes(body.messages[last - 1].role)) last = body.messages.slice(0, last).findLastIndex(isUser);
    if (last < 0 || !names(words(body.messages[last].content))) last = newestOne;
    return {
      tools: (body.tools ?? []).map((tool) => ({ name: tool.function?.name ?? '' })),
      text: words(body.messages[last]?.content ?? ''),
      results: body.messages.slice(last + 1).filter((message) => message.role === 'tool').map((message) => words(message.content)),
      pictures: body.messages.slice(last + 1).flatMap((message) => (Array.isArray(message.content) ? message.content : [])).map((part) => part.image_url?.url).filter(Boolean),
    };
  },
  write(res, body, { call, text }, id) {
    const message = call
      ? { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${id}`, type: 'function', function: { name: call.tool.name, arguments: JSON.stringify(call.args) } }] }
      : { role: 'assistant', content: text };
    const finish = call ? 'tool_calls' : 'stop';
    const base = { id: `chatcmpl-${id}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model };
    const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
    if (!body.stream) { json(res, { ...base, choices: [{ index: 0, message, finish_reason: finish }], usage }); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = (value) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...value })}\n\n`);
    event({ choices: [{ index: 0, delta: message, finish_reason: null }] });
    event({ choices: [{ index: 0, delta: {}, finish_reason: finish }], usage });
    res.end('data: [DONE]\n\n');
  },
};

// Claude Code and Codex put lines of their own between the person's line and the results (reminders, the environment), as the user:
// what the turn is about is therefore the newest one that `names` something, and only then the newest at all.
const newest = (list, isUser, names) => { const at = list.findLastIndex((one) => isUser(one) && names(said(one.content))); return at >= 0 ? at : list.findLastIndex(isUser); };

const messages = {
  read(body, names) {
    const own = (message) => ({ role: message.role, content: typeof message.content === 'string' ? message.content : message.content.filter((part) => part.type !== 'tool_result') });
    const at = newest(body.messages.map(own), (message) => message.role === 'user' && message.content.length > 0, names);
    return {
      tools: (body.tools ?? []).map((tool) => ({ name: tool.name ?? '' })),
      text: at < 0 ? '' : said(own(body.messages[at]).content),
      results: body.messages.slice(at + 1).flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((part) => part.type === 'tool_result').map((part) => said(part.content)),
    };
  },
  write(res, body, { call, text }, id) {
    const block = call ? { type: 'tool_use', id: `toolu_${id}`, name: call.tool.name, input: call.args } : { type: 'text', text };
    const reason = call ? 'tool_use' : 'end_turn';
    const message = { id: `msg_${id}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } };
    if (!body.stream) { json(res, { ...message, content: [block], stop_reason: reason }); return; }
    stream(res, [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: call ? { ...block, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.args) } : { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 10 } },
      { type: 'message_stop' },
    ]);
  },
};

const responses = {
  read(body, names) {
    const input = typeof body.input === 'string' ? [{ type: 'message', role: 'user', content: body.input }] : body.input ?? [];
    const at = newest(input, (item) => item.role === 'user', names);
    // The newer models get their tools as an item of the input. A group of tools (`namespace`) is asked for by its name beside the
    // tool's; a `custom` tool takes plain text, not JSON.
    const offered = [...(body.tools ?? []), ...input.flatMap((item) => (item.type === 'additional_tools' ? item.tools : []))];
    return {
      tools: offered.flatMap((tool) => (tool.type === 'namespace' ? (tool.tools ?? []).map((one) => ({ name: one.name, type: one.type, group: tool.name })) : [{ name: tool.name ?? tool.type, type: tool.type }])),
      text: at < 0 ? '' : said(input[at].content),
      results: input.slice(at + 1).filter((item) => /_call_output$/.test(item.type)).map((item) => said(item.output)),
    };
  },
  write(res, body, { call, text }, id) {
    const item = !call ? { type: 'message', id: `msg_${id}`, role: 'assistant', content: [{ type: 'output_text', text }] }
      : call.tool.type === 'custom' ? { type: 'custom_tool_call', id: `ctc_${id}`, call_id: `call_${id}`, name: call.tool.name, ...(call.tool.group ? { namespace: call.tool.group } : {}), input: String(call.args) }
        : { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: call.tool.name, ...(call.tool.group ? { namespace: call.tool.group } : {}), arguments: JSON.stringify(call.args) };
    const usage = { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 110 };
    const answer = { id: `resp_${id}`, object: 'response', model: body.model, status: 'completed', output: [item], usage };
    if (body.stream === false) { json(res, answer); return; }
    stream(res, [
      { type: 'response.created', response: { id: answer.id } },
      ...(call ? [] : [{ type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } }, { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: item.id, delta: text }]),
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: answer },
    ]);
  },
};

/** By the end of the address; undefined: nothing a model answers. */
export function dialectOf(url) {
  const path = url.split('?')[0];
  return path.endsWith('/chat/completions') ? chat : path.endsWith('/messages') ? messages : path.endsWith('/responses') ? responses : undefined;
}
