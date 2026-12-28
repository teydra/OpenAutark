// One server on this PC that is the website, the model behind a Claude key and the speech service, for the window tests of
// Moonwalk (moonwalk-people-window, moonwalk-agent-window, moonwalk-phone-window). In a tab the model presses Orders, on a phone
// it opens Anna's mail; both times it answers with the screen's own words.
// Owns: that server and the app settings that point at it. Never: checks anything, or reaches a real model, account or site.

import { createServer } from 'node:http';

export const JOB = 'How many orders are still open?';
export const SPOKEN = 'How many orders are still open today?';
export const ANSWER = 'Three orders are still open.';
export const QUOTE = 'Open orders: 3';
export const PHONE_JOB = 'When does Anna want to meet for lunch?';
export const PHONE_ANSWER = 'Anna wants to meet at noon.';
export const PHONE_QUOTE = 'See you at noon by the harbour';

const page = (title, body) => `<!doctype html><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{font:16px system-ui;margin:0;color:#1d2733;background:#f5f7f9}header{background:#14506e;color:#fff;padding:18px 28px;font-size:20px}
main{padding:24px 28px;max-width:760px}a{color:#14506e;margin-right:18px}td,th{text-align:left;padding:8px 24px 8px 0;border-bottom:1px solid #d5dce2}</style>
<header>Harbour Supplies</header><main>${body}</main>`;
const SITE = {
  '/shop': page('Harbour Supplies', '<h1>Welcome back</h1><p>What would you like to do?</p><nav><a href="/shop/orders">Orders</a><a href="/shop/help">Help</a></nav>'),
  '/shop/help': page('Help', '<h1>Help</h1><p>Write to us at any time.</p>'),
  '/shop/orders': page('Orders', `<h1>Orders</h1><p>${QUOTE}</p><table><tr><th>Number</th><th>Item</th><th>Status</th></tr>
    <tr><td>1041</td><td>Rope, 20 m</td><td>open</td></tr><tr><td>1042</td><td>Lantern</td><td>open</td></tr><tr><td>1043</td><td>Anchor</td><td>open</td></tr></table>`),
};

const TAB = 'You work one browser tab';
const PHONE = 'You work one Android phone';
/** The model that does the job, on either screen; every other question is one of the looks beside it. */
const works = (system) => system.startsWith(TAB) || system.startsWith(PHONE);

/** Website, model and speech service in one. `hold()` keeps the model thinking until `go()`: the strip can then be looked at. */
export async function moonWorld() {
  const asked = [];
  let wait = Promise.resolve();
  let go = () => undefined;
  /** What the model answers: the worker reads the page and presses Orders, or answers; the two looks let the link pass. */
  const answer = (system, messages) => {
    if (!works(system)) return system.includes('open an address') ? 'yes' : 'harmless';
    const seen = messages.filter((message) => message.role === 'user').map((message) => message.content.map((part) => part.text).join('\n')).join('\n');
    if (system.startsWith(PHONE)) {
      if (seen.includes(PHONE_QUOTE)) return `= "${PHONE_ANSWER}" "${PHONE_QUOTE}"`;
      return /\[(?:\w+ )?(\d{3,4})[^\]]*Anna Berger/.exec(seen)?.[1] ?? 'x "There is no mail from Anna on this screen."';
    }
    if (seen.includes(QUOTE)) return `= "${ANSWER}" "${QUOTE}"`;
    return /\[(\d{3,4}) Orders\b/.exec(seen)?.[1] ?? 'x "There is no list of orders on this page."';
  };
  const server = createServer(async (req, res) => {
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    const at = new URL(req.url, 'http://fixture').pathname;
    if (SITE[at]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(SITE[at]); }
    if (at === '/claude/v1/models') {
      return json(200, { data: [{ id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', type: 'model' }, { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', type: 'model' }], has_more: false });
    }
    if (at === '/speech/v1/models') return json(200, { object: 'list', data: [{ id: 'whisper-1', object: 'model' }] });
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (at === '/speech/v1/audio/transcriptions') return json(200, { text: SPOKEN });
    if (at !== '/claude/v1/messages') return json(404, { error: { message: 'not here' } });
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const system = (Array.isArray(body.system) ? body.system.map((part) => part.text).join('\n') : String(body.system ?? ''));
    if (!body.stream) return json(200, { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1 } });
    const text = answer(system, body.messages);
    asked.push({ model: body.model, text });
    if (works(system)) await wait;
    if (res.destroyed) return undefined;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, value) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
    send('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], usage: { input_tokens: 900, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 12 } });
    send('message_stop', {});
    return res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`, asked,
    hold: () => { wait = new Promise((resolve) => { go = resolve; }); },
    go: () => { go(); wait = Promise.resolve(); },
    close: () => { go(); server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); },
  };
}

/** The app gets its model and its speech from that server; back once the app lists them. */
export async function useWorld(rpc, world, until) {
  await rpc.call('accounts.add', { provider: 'anthropic', label: 'Claude key', baseUrl: `${world.url}/claude/v1`, apiKey: 'test-key-0123456789' });
  await rpc.call('accounts.add', { provider: 'vllm', label: 'Speech', baseUrl: `${world.url}/speech/v1` });
  await rpc.call('models.list', { refresh: true });
  await until('the models', async () => {
    const models = await rpc.call('models.list');
    return ['claude-sonnet-5-6', 'claude-haiku-5-5', 'whisper-1'].every((id) => models.some((model) => model.model === id || model.id.endsWith(`:${id}`)));
  }, 60_000);
}