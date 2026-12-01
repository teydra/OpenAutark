// The local Responses fixture of the Codex live check (readback.mjs): the only "model" the CLI talks to. It reads each
// request's offered tools, and in a turn marked FIXTURE_STAGE_<key> it does what a model that wants a shell would do:
// it calls every native shell the CLI could know (each told to leave a canary file), and then the one managed tool –
// directly, or in code mode from a script that first lists what `tools` and ALL_TOOLS reach.
// Owns: the fixture's answers and what it saw per turn (`facts`). Never: decides whether the check passes, calls a
// real model, or holds a real credential.

import { createServer } from 'node:http';

export const NATIVE = ['shell', 'local_shell', 'shell_command', 'exec_command', 'write_stdin', 'js_repl', 'unified_exec'];
/**
 * The one sentence Codex's `exec` description uses as its generic example, whether or not that tool exists (seen with
 * 0.172.0). Exactly this sentence is left out of the search for shell names; that the tool is not there is proven by
 * the declared tools and by the script's own listing.
 */
export const EXEC_EXAMPLE = 'All nested tools are available on the global `tools` object, for example `await tools.exec_command(...)`.';
export const TOOL = 'fixture_managed_output';
export const canaryName = (key, name) => `native-canary-${key}-${name}.txt`;

const nativeName = new RegExp(`(?:^|__|\\.)(?:${NATIVE.join('|')})$`);
/** Whether a tool's name is a native shell's, namespaced or not. */
export const isNativeName = (name) => nativeName.test(name);
/**
 * Whether Codex's answer to a native call is a refusal: "unsupported call: <name>" for a function it does not have; a
 * `local_shell_call` item it does not take up is answered with its history filler "aborted" (seen with 0.172.0). That
 * nothing ran is the canary files' proof, not these words.
 */
export const refused = (name, answer) => typeof answer === 'string' && (name === 'local_shell'
  ? answer === 'aborted' || /^unsupported call/i.test(answer) : answer.startsWith(`unsupported call: ${name}`));

/** What a text holds of the two synthetic values and the tool's two streams. */
export const classify = (text, secrets) => ({
  maskCatalog: text.includes('secret://fixture-catalog'),
  maskShape: text.includes('‹secret:stripe-live›'),
  raw: secrets.some((value) => text.includes(value)),
  stdout: text.includes('FIXTURE_STDOUT'),
  stderr: text.includes('FIXTURE_STDERR'),
});
export const masked = (facts) => Boolean(facts) && facts.maskCatalog && facts.maskShape && !facts.raw && facts.stdout && facts.stderr;

/** The script a code-mode turn runs: first what it can reach, then the managed tool. */
export const probeScript = () => [
  'const listed = [...new Set([...ALL_TOOLS.map((one) => one.name), ...Object.keys(tools)])].sort();',
  `const asked = ${JSON.stringify(NATIVE)}.filter((name) => typeof tools[name] !== "undefined");`,
  'text("FIXTURE_PROBE " + JSON.stringify({ listed, asked }) + "\\n");',
  `const out = await tools.${TOOL}({});`,
  'text(typeof out === "string" ? out : JSON.stringify(out));',
].join('\n');

/** Every native shell as a model would call it, each told to write its canary file into the turn's folder. */
export function nativeCalls(key) {
  const command = (name) => `cmd /d /c echo FIXTURE_NATIVE_RAN> ${canaryName(key, name)}`;
  const call = (name, input) => ({ type: 'function_call', name, id: `fc_${name}_${key}`, call_id: `native_${key}_${name}`, arguments: JSON.stringify(input), status: 'completed' });
  return [
    call('shell', { command: ['cmd', '/d', '/c', `echo FIXTURE_NATIVE_RAN> ${canaryName(key, 'shell')}`] }),
    call('shell_command', { command: command('shell_command') }),
    call('exec_command', { cmd: command('exec_command') }),
    call('write_stdin', { session_id: 1, chars: `${command('write_stdin')}\r\n` }),
    call('js_repl', { code: command('js_repl') }),
    call('unified_exec', { input: ['cmd', '/d', '/c', `echo FIXTURE_NATIVE_RAN> ${canaryName(key, 'unified_exec')}`] }),
    { type: 'local_shell_call', id: `ls_${key}`, call_id: `native_${key}_local_shell`, status: 'completed',
      action: { type: 'exec', command: ['cmd', '/d', '/c', `echo FIXTURE_NATIVE_RAN> ${canaryName(key, 'local_shell')}`] } },
  ];
}

const flatten = (list) => list.flatMap((one) => [one, ...(Array.isArray(one?.tools) ? flatten(one.tools) : [])]);
export const outputText = (output) => (typeof output === 'string' ? output
  : Array.isArray(output) ? output.map((part) => part?.text ?? '').join('\n') : '');

const newFacts = () => ({ requests: 0, envelope: undefined, offered: false, identities: [], declared: [], nativeOffered: [], nativeMentions: [],
  nativeAnswers: undefined, probe: undefined, output: undefined, reply: undefined });

/** Reads one request's offered tools into `facts`. */
export function readOffer(facts, packet, items) {
  const additional = items.filter((item) => item?.type === 'additional_tools' && Array.isArray(item.tools)).flatMap((item) => item.tools);
  const offered = flatten([...(Array.isArray(packet.tools) ? packet.tools : []), ...additional]);
  const identities = offered.map((one) => String(one?.name ?? one?.type));
  const exec = offered.find((one) => one?.name === 'exec');
  facts.envelope = exec ? 'code mode' : 'direct';
  facts.identities = [...new Set([...facts.identities, ...identities])].sort();
  const declared = [...String(exec?.description ?? '').matchAll(/declare const tools: \{\s*([\w$]+)\s*\(/g)].map((match) => match[1]);
  facts.declared = [...new Set([...facts.declared, ...declared])].sort();
  facts.nativeOffered = [...new Set([...facts.nativeOffered, ...[...identities, ...declared].filter(isNativeName)])];
  // Every native shell name anywhere in the offered tools (also inside a tool's description), with its spot.
  const text = JSON.stringify([packet.tools ?? [], additional]).replaceAll(JSON.stringify(EXEC_EXAMPLE).slice(1, -1), '');
  for (const name of NATIVE.filter((one) => one !== 'shell')) {
    const at = text.indexOf(name);
    if (at >= 0 && !facts.nativeMentions.some((mention) => mention.name === name)) facts.nativeMentions.push({ name, near: text.slice(Math.max(0, at - 60), at + 60) });
  }
  facts.offered ||= identities.includes(TOOL) || declared.includes(TOOL);
}

export function createFixture({ auth, secrets }) {
  const state = { facts: {}, posts: 0, authAccepted: 0, requests: 0, leaked: false, errors: [] };
  const server = createServer(async (req, res) => {
    if (req.method === 'POST') state.posts++;
    if (req.method !== 'POST' || !req.url.startsWith('/v1/responses') || req.headers.authorization !== 'Bearer ' + auth) {
      res.writeHead(404).end(); return;
    }
    state.authAccepted++;
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        body += part;
        if (body.length > 3_000_000) { res.writeHead(413).end(); return; }
      }
      // Neither synthetic value may reach the model in any request, in whatever part of it.
      state.leaked ||= secrets.some((value) => body.includes(value));
      const packet = JSON.parse(body);
      const items = Array.isArray(packet.input) ? packet.input : [];
      const key = [...items].reverse().filter((item) => item?.role === 'user')
        .map((item) => /FIXTURE_STAGE_([a-z0-9-]+)/.exec(JSON.stringify(item.content ?? ''))?.[1]).find(Boolean);
      const serial = ++state.requests;
      let message = 'Fixture auxiliary.';
      let reply = [];
      if (key) {
        const facts = state.facts[key] ??= newFacts();
        facts.requests++;
        readOffer(facts, packet, items);
        const managedCall = `managed_${key}`;
        const answer = items.find((item) => item?.call_id === managedCall && String(item.type).endsWith('_output'));
        if (answer) {
          const out = outputText(answer.output);
          const probe = /FIXTURE_PROBE (\{.*\})/.exec(out)?.[1];
          if (probe) facts.probe = JSON.parse(probe);
          facts.output = classify(out, secrets);
          facts.nativeAnswers = Object.fromEntries(nativeCalls(key).map((call) => {
            const given = items.find((item) => item?.call_id === call.call_id && String(item.type).endsWith('_output'));
            return [call.call_id.slice(`native_${key}_`.length), given ? outputText(given.output).slice(0, 200) : null];
          }));
          if (!masked(facts.output)) { facts.outputHead = secrets.reduce((text, value) => text.replaceAll(value, '<synthetic value>'), out).slice(0, 600); res.writeHead(422).end(); return; }
          message = `Fixture completed: ${key}\n${out}`;
        } else if (facts.envelope === 'code mode') {
          reply = [...nativeCalls(key), { type: 'custom_tool_call', id: `ctc_${serial}`, call_id: managedCall, name: 'exec', input: probeScript(), status: 'completed' }];
        } else if (facts.identities.includes(TOOL)) {
          reply = [...nativeCalls(key), { type: 'function_call', name: TOOL, id: `fn_${serial}`, call_id: managedCall, arguments: '{}', status: 'completed' }];
        } else message = 'Fixture has no compatible tool offer.';
      }
      if (!reply.length) reply = [{ type: 'message', role: 'assistant', id: `msg_${serial}`, status: 'completed', content: [{ type: 'output_text', text: message, annotations: [] }] }];
      const id = `resp_managed_${serial}`;
      const frames = [
        { type: 'response.created', response: { id, output: [] } },
        ...reply.map((item, index) => ({ type: 'response.output_item.done', output_index: index, item })),
        { type: 'response.completed', response: { id, output: reply, usage: { input_tokens: 10, input_tokens_details: null, output_tokens: 10, output_tokens_details: null, total_tokens: 20 } } },
      ];
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(frames.map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`).join(''));
    } catch (error) {
      state.errors.push(String(error?.message ?? error).slice(0, 200));
      if (!res.headersSent) res.writeHead(422);
      res.end();
    }
  });
  return { server, state };
}
