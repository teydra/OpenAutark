// Gemini CLI's sign-in for a person who only holds the phone (task 2.1.110). It has no login command and never names the page it
// opens at this PC, but with NO_BROWSER=true its ACP `authenticate` prints another one on stdout, between the protocol's lines
// (seen with 0.72.1): the person signs in there, the page shows a code, and the CLI reads it from stdin ("Enter the
// authorization code: ", without a line end, so its answer may follow on that very line).
// Owns: that short talk – initialize, authenticate, the first page, how it ended. A second page means the code was wrong: the sign-in
// ends, as with every other CLI. Never: logs, stores or throws a page or a code; a refusal goes on in the person's words (signInRefusal).

import { acpProvider, signInMethod, signInRefusal } from '../engines/acp/providers.ts';
import { ACP_PROTOCOL_VERSION, parseAgentInfo, rpcErrorText } from '../engines/acp/protocol.ts';
import { isRecord } from '../engines/shared.ts';
import type { ChildLike } from '../system/supervisor.ts';
import type { ReturnSignIn } from './sign-in-return.ts';
import { findSignInUrl } from './sign-in-url.ts';

/** More than any line of this talk; the start of a longer one is dropped. */
const LINE_MAX = 256 * 1024;

/** The protocol message on this line, also after a prompt that ended without a line end. */
function messageOf(line: string): Record<string, unknown> | undefined {
  const at = line.indexOf('{"jsonrpc"');
  if (at < 0) return undefined;
  try {
    const value: unknown = JSON.parse(line.slice(at));
    return isRecord(value) ? value : undefined;
  } catch { return undefined; }
}

export async function openGemini(child: ChildLike, version: string): Promise<ReturnSignIn> {
  const { stdin, stdout } = child;
  const spec = acpProvider('gemini-cli')!;
  if (!stdin || !stdout) throw new Error('no piped stdio');
  let found: (url: string) => void = () => {};
  let none: (error: Error) => void = () => {};
  let ended: (ok: boolean) => void = () => {};
  const page = new Promise<string>((resolve, reject) => { found = resolve; none = reject; });
  const done = new Promise<boolean>((resolve) => { ended = resolve; });
  let shown = false;
  let refusal: string | undefined;
  const over = (ok: boolean, words?: string) => { refusal ??= words; none(new Error('no sign-in page')); ended(ok); };
  const send = (id: number, method: string, params: unknown) => { if (!stdin.destroyed) stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); };
  const read = (line: string) => {
    const message = messageOf(line);
    if (message?.id === 1) {
      const method = signInMethod(spec, parseAgentInfo(message.result).authMethods);
      if (method) send(2, 'authenticate', { methodId: method.id }); else over(false);
    } else if (message?.id === 2) {
      over(!message.error, isRecord(message.error) ? signInRefusal(spec, rpcErrorText(message.error)) : undefined);
    }
    const url = message ? undefined : findSignInUrl(line);
    if (url && shown) over(false);
    else if (url) { shown = true; found(url); }
  };
  let pending = '';
  stdout.setEncoding?.('utf8');
  stdout.on('data', (chunk: string | Buffer) => {
    const lines = (pending + String(chunk)).split('\n');
    pending = (lines.pop() ?? '').slice(-LINE_MAX);
    lines.forEach(read);
  });
  stdout.on('error', () => over(false));
  child.once('exit', () => over(false));
  child.once('error', () => over(false));
  send(1, 'initialize', {
    protocolVersion: ACP_PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'workforce', title: 'Autark', version },
  });
  return { url: await page, done, refusal: () => refusal };
}
