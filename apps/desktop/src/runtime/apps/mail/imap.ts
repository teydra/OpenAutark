// B-053 track D: a small IMAP4rev1/rev2 client (RFC 3501 / RFC 9051) – greeting, STARTTLS, CAPABILITY,
// LOGIN or AUTHENTICATE PLAIN (SASL-IR when offered; refused, then LOGIN once when the plan allows it – R64, login-series.ts
// decides) or XOAUTH2 with an account sign-in token, one tagged command at a time from a queue (each with its
// own timeout), literals out (LITERAL+ / LITERAL- non-synchronizing when offered, else waiting for "+") and in
// (via imap-parse.ts), IDLE with DONE, LOGOUT. Untagged EXISTS / EXPUNGE / BYE also go to `onUntagged`.
// A command that got no answer rejects with McpTransportError(sent: true) and ends the connection.
// Owns: the protocol state of one connection. Never: logs a command line (LOGIN carries the password).

import type * as net from 'node:net';
import type { MailServer } from '../../../shared/model/apps.ts';
import { McpTransportError, ReconnectNeeded } from '../types.ts';
import { astring, LITERAL_END, parseResponse, type ImapArg, type ImapResponse, type RawResponse, type Untagged } from './imap-parse.ts';
import { answerWithin, ByteReader, openSocket, socketError, upgradeSocket, writeAll, type MailSockets } from './socket.ts';

export const IMAP_TIMEOUT_MS = 60_000;
/** Response codes of a temporary login refusal (RFC 5530) – the password may well be right. */
const TEMPORARY_LOGIN = /^(UNAVAILABLE|INUSE|LIMIT|SERVERBUG)/i;
export const LOGIN_REFUSED = 'The mail server refused the login – check the address and the app password.';
/** A refused sign-in token (XOAUTH2): the account sign-in, not a password, has to be renewed. */
export const SIGN_IN_REFUSED = 'The mail server refused the account sign-in – sign in again (Settings › Apps › Add email).';

/** SASL XOAUTH2 initial response: base64("user=<user>^Aauth=Bearer <token>^A^A"). */
export const xoauth2 = (user: string, token: string): string => Buffer.from(`user=${user}\u0001auth=Bearer ${token}\u0001\u0001`, 'utf8').toString('base64');
/** R64 review: refusals after which the other method only adds a failed login (RFC 5530; the server's own warning). */
const NO_FALLBACK = /^(ALERT|CONTACTADMIN|EXPIRED|PRIVACYREQUIRED|AUTHORIZATIONFAILED)/i;

/** A refused login with what the server said (its code and text, clipped – outside text, never the password we sent). */
export function refusedText(error: ImapCommandError): string {
  const alert = error.alert ? ` [ALERT] ${error.alert}` : '';
  const said = `${error.code ? `[${error.code.split(' ')[0]}] ` : ''}${error.message}${alert}`.replace(/["\\]/g, "'").slice(0, 120).trim();
  return said ? `The mail server refused the login (server: "${said}").` : LOGIN_REFUSED;
}

/** The text of an untagged "* OK [ALERT] …" among a command's answers (RFC 3501 7.1: to be shown to the user). */
function alertOf(untagged: readonly Untagged[]): string | undefined {
  const alert = untagged.find((u) => /^ALERT\b/i.test(u.code ?? ''));
  return alert ? (alert.text || 'alert') : undefined;
}

export type LoginMethod = 'plain' | 'login' | 'xoauth2';
/**
 * R64 review: how one login may go – its method (else AUTHENTICATE PLAIN when offered), whether a refused PLAIN may try
 * LOGIN once, and a count of each refused login command (login-series.ts keeps a mailbox's budget with it).
 */
export interface LoginPlan { method?: LoginMethod; fallback?: boolean; onRefused?: () => void }

export interface ImapOptions {
  sockets?: MailSockets;
  timeoutMs?: number;
  /** Every untagged response (EXISTS during IDLE, BYE …). */
  onUntagged?: (response: Untagged) => void;
  /** The connection ended (error, BYE or close). */
  onClose?: () => void;
}

/** A NO / BAD answer to a command (text clipped; the caller turns it into a tool error). */
export class ImapCommandError extends Error {
  readonly status: 'NO' | 'BAD';
  readonly code?: string;
  /** The text of an untagged [ALERT] the server sent with this answer (clipped). */
  readonly alert?: string;
  constructor(status: 'NO' | 'BAD', code: string | undefined, text: string, alert?: string) {
    super(text.replace(/[\u0000-\u001f]/g, ' ').slice(0, 160) || `The mail server answered ${status}.`);
    this.name = 'ImapCommandError';
    this.status = status;
    this.code = code;
    if (alert !== undefined) this.alert = alert.replace(/[\u0000-\u001f]/g, ' ').slice(0, 80);
  }
}

export interface ImapResult { untagged: Untagged[]; code?: string; text: string }

/** A response code by its name ("UIDNEXT 42"), from the tagged line or an untagged OK. */
export const codeOf = (result: ImapResult, name: string): string | undefined =>
  [result.code, ...result.untagged.map((u) => u.code)].find((c) => c?.toUpperCase().startsWith(`${name} `));

interface Pending {
  tag: string;
  untagged: Untagged[];
  resolve: (result: ImapResult) => void;
  reject: (error: Error) => void;
  /** One-shot: the "+" a synchronizing literal waits for. */
  cont?: (text: string) => void;
  /** Every other "+" (IDLE started, a SASL challenge). */
  onCont?: (text: string) => void;
}

interface RunOptions { timeoutMs?: number; onCont?: (text: string) => void }

async function readRaw(reader: ByteReader): Promise<RawResponse> {
  const chunks: RawResponse = [];
  for (;;) {
    const line = await reader.line();
    chunks.push(line);
    const m = LITERAL_END.exec(line);
    if (!m) return chunks;
    chunks.push(await reader.bytes(Number(m[1])));
  }
}

export class ImapClient {
  caps = new Set<string>();
  private reader: ByteReader;
  private tagN = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private current: Pending | undefined;
  private closed = false;

  private socket: net.Socket;
  private readonly server: MailServer;
  private readonly opts: ImapOptions;

  private constructor(socket: net.Socket, server: MailServer, opts: ImapOptions) {
    this.socket = socket;
    this.server = server;
    this.opts = opts;
    this.reader = new ByteReader(socket);
  }

  /** Connects, reads the greeting, upgrades with STARTTLS when asked, and knows the capabilities. */
  static async open(server: MailServer, opts: ImapOptions = {}): Promise<ImapClient> {
    const socket = await openSocket(server, opts.sockets);
    const client = new ImapClient(socket, server, opts);
    try {
      await client.start();
      return client;
    } catch (error) {
      client.destroy();
      throw error instanceof McpTransportError || error instanceof ImapCommandError ? error : socketError(error, server.host);
    }
  }

  get isOpen(): boolean { return !this.closed; }
  /** The connection is encrypted (implicit TLS, or upgraded with STARTTLS): a password may go as plain LOGIN. */
  get encrypted(): boolean { return this.server.tls === 'implicit' || this.server.tls === 'starttls'; }
  has(cap: string): boolean { return this.caps.has(cap.toUpperCase()); }

  private async start(): Promise<void> {
    const greeting = parseResponse(await this.withTimeout(readRaw(this.reader)));
    if (greeting.kind !== 'untagged' || (greeting.type !== 'OK' && greeting.type !== 'PREAUTH')) throw new McpTransportError(`${this.server.host} did not greet like a mail server.`, false);
    this.takeCaps(greeting.code);
    if (this.server.tls === 'starttls') {
      await writeAll(this.socket, 'S0 STARTTLS\r\n');
      for (;;) {
        const r = parseResponse(await this.withTimeout(readRaw(this.reader)));
        if (r.kind !== 'tagged') continue;
        if (r.status !== 'OK') throw new McpTransportError(`${this.server.host} does not offer an encrypted connection (STARTTLS).`, false);
        break;
      }
      this.reader.detach();
      this.socket = await upgradeSocket(this.socket, this.server, this.opts.sockets);
      this.reader = new ByteReader(this.socket);
      this.caps.clear();
    }
    void this.loop();
    if (!this.caps.size) await this.capability();
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    return answerWithin(promise, this.server.host, this.opts.timeoutMs ?? IMAP_TIMEOUT_MS);
  }

  private takeCaps(code: string | undefined): void {
    if (!code || !/^CAPABILITY /i.test(code)) return;
    this.caps = new Set(code.split(' ').slice(1).map((c) => c.toUpperCase()));
  }

  private async loop(): Promise<void> {
    try {
      for (;;) this.dispatch(parseResponse(await readRaw(this.reader)));
    } catch {
      this.fail(this.closed ? new McpTransportError('The mail connection was closed.', false) : socketError(this.reader.closedWith, this.server.host, true));
    }
  }

  private dispatch(r: ImapResponse): void {
    const pending = this.current;
    if (r.kind === 'cont') {
      const cont = pending?.cont;
      if (pending) pending.cont = undefined;
      if (cont) cont(r.text); else pending?.onCont?.(r.text);
      return;
    }
    if (r.kind === 'untagged') {
      if (r.type === 'CAPABILITY') this.caps = new Set(r.values.map((c) => String(c).toUpperCase()));
      if (r.code) this.takeCaps(r.code);
      pending?.untagged.push(r);
      if (r.type === 'BYE') this.closed = true;
      this.opts.onUntagged?.(r);
      return;
    }
    if (!pending || r.tag !== pending.tag) return;
    this.current = undefined;
    this.takeCaps(r.code);
    if (r.status === 'OK') pending.resolve({ untagged: pending.untagged, code: r.code, text: r.text });
    else pending.reject(new ImapCommandError(r.status, r.code, r.text, alertOf(pending.untagged)));
  }

  private fail(error: Error): void {
    const wasOpen = !this.closed;
    this.closed = true;
    const pending = this.current;
    this.current = undefined;
    pending?.reject(error);
    this.socket.destroy();
    if (wasOpen || pending) this.opts.onClose?.();
  }

  destroy(): void { this.closed = true; this.socket.destroy(); }

  /** Runs one command after the ones before it. `parts` are joined by spaces; literals are sent as literals. */
  command(parts: ImapArg[], options: RunOptions = {}): Promise<ImapResult> {
    const run = () => this.runNow(parts, options);
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async runNow(parts: ImapArg[], options: RunOptions): Promise<ImapResult> {
    if (this.closed) throw new McpTransportError('The mail connection was closed.', false);
    const tag = `W${++this.tagN}`;
    let sentAny = false;
    let settled = false;
    const done = new Promise<ImapResult>((resolve, reject) => {
      this.current = { tag, untagged: [], onCont: options.onCont, resolve: (r) => { settled = true; resolve(r); }, reject: (e) => { settled = true; reject(e); } };
    });
    done.catch(() => undefined);
    const ms = options.timeoutMs ?? this.opts.timeoutMs ?? IMAP_TIMEOUT_MS;
    const timer = ms > 0 ? setTimeout(() => this.fail(new McpTransportError(`${this.server.host} did not answer in time.`, sentAny)), ms) : undefined;
    try {
      let text = `${tag}`;
      const nonSync = (n: number) => this.has('LITERAL+') || (this.has('LITERAL-') && n <= 4096);
      for (const part of parts) {
        if (typeof part === 'string') { text += ` ${part}`; continue; }
        const n = part.literal.length;
        const sync = !nonSync(n);
        const waitCont = sync ? this.continuation() : undefined;
        await writeAll(this.socket, `${text} {${n}${sync ? '' : '+'}}\r\n`);
        sentAny = true;
        if (waitCont) await Promise.race([waitCont, done]);
        if (settled) return await done; // a NO instead of "+"
        await writeAll(this.socket, part.literal);
        text = '';
      }
      await writeAll(this.socket, `${text}\r\n`);
      sentAny = true;
      return await done;
    } catch (error) {
      if (!settled && !(error instanceof ImapCommandError)) this.fail(error instanceof McpTransportError ? error : socketError(error, this.server.host, sentAny));
      throw error instanceof Error && (error instanceof McpTransportError || error instanceof ImapCommandError) ? error : socketError(error, this.server.host, sentAny);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** The next "+" of the running command. */
  private continuation(): Promise<string> {
    return new Promise((resolve) => { if (this.current) this.current.cont = resolve; });
  }

  async capability(): Promise<void> { await this.command(['CAPABILITY']); }

  /** Logs in (the plan's method, else AUTHENTICATE PLAIN when offered, else LOGIN) and says which method worked. With
   *  `plan.fallback` a refused AUTHENTICATE PLAIN is tried once more with LOGIN (R64: some servers refuse one method and
   *  take the other) – only on an encrypted connection, which every MailServer is (implicit TLS or STARTTLS), and never
   *  after an [ALERT], [CONTACTADMIN] or the like. A refusal throws ReconnectNeeded with the server's reason. */
  async login(user: string, password: string, plan: LoginPlan = {}): Promise<LoginMethod> {
    let result: ImapResult;
    let method: LoginMethod = plan.method === 'xoauth2' ? 'xoauth2' : plan.method === 'login' || !this.has('AUTH=PLAIN') ? 'login' : 'plain';
    const counted = async (run: () => Promise<ImapResult>): Promise<ImapResult> => {
      try { return await run(); } catch (error) {
        if (error instanceof ImapCommandError && !TEMPORARY_LOGIN.test(error.code ?? '')) plan.onRefused?.();
        throw error;
      }
    };
    const loginCommand = () => counted(() => this.command(['LOGIN', astring(user), astring(password)]));
    try {
      if (method === 'xoauth2') {
        result = await counted(() => this.authenticate('XOAUTH2', xoauth2(user, password)));
      } else if (method === 'plain') {
        try {
          result = await counted(() => this.authenticate('PLAIN', Buffer.from(`\u0000${user}\u0000${password}`, 'utf8').toString('base64')));
        } catch (error) {
          if (!plan.fallback || !this.mayFallBack(error)) throw error;
          method = 'login';
          result = await loginCommand();
        }
      } else {
        if (this.has('LOGINDISABLED')) throw new McpTransportError(`${this.server.host} does not allow a password login here.`, false);
        result = await loginCommand();
      }
    } catch (error) {
      // RFC 5530: only a refused password asks for a new one; [UNAVAILABLE] and the like are temporary (tried again).
      if (error instanceof ImapCommandError && TEMPORARY_LOGIN.test(error.code ?? '')) throw new McpTransportError(`${this.server.host} cannot sign in right now – try again later.`, false);
      if (error instanceof ImapCommandError) throw new ReconnectNeeded(method === 'xoauth2' ? SIGN_IN_REFUSED : refusedText(error));
      throw error;
    }
    if (!/^CAPABILITY /i.test(result.code ?? '')) await this.capability();
    return method;
  }

  /** A refused AUTHENTICATE PLAIN that LOGIN may try once: a plain refusal on an encrypted, open connection. */
  private mayFallBack(error: unknown): boolean {
    return error instanceof ImapCommandError && !TEMPORARY_LOGIN.test(error.code ?? '') && !NO_FALLBACK.test(error.code ?? '') && error.alert === undefined &&
      this.encrypted && !this.has('LOGINDISABLED') && !this.closed;
  }

  /** AUTHENTICATE with the initial response (SASL-IR, else after the first "+"). A later "+" is a refusal on its way:
   *  PLAIN cancels with "*"; XOAUTH2 sends its error as a challenge, answered with an empty line (RFC 7628 3.2.3). */
  private authenticate(mechanism: 'PLAIN' | 'XOAUTH2', token: string): Promise<ImapResult> {
    let asked = this.has('SASL-IR') ? 1 : 0;
    const onCont = () => { void writeAll(this.socket, `${asked++ ? (mechanism === 'PLAIN' ? '*' : '') : token}\r\n`).catch(() => undefined); };
    return this.command(asked ? [`AUTHENTICATE ${mechanism}`, token] : [`AUTHENTICATE ${mechanism}`], { onCont });
  }

  /** Enters IDLE; resolves once the server confirmed with "+". `stop()` sends DONE and waits for the tagged end;
   *  `ended` resolves when IDLE ends either way (DONE answered, or the connection dropped). */
  async idle(): Promise<{ stop: () => Promise<void>; ended: Promise<void> }> {
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const run = this.command(['IDLE'], { timeoutMs: 0, onCont: () => started() });
    const ended = run.then(() => undefined, () => undefined);
    await Promise.race([ready, run]);
    const stop = async () => {
      if (this.closed) return;
      await writeAll(this.socket, 'DONE\r\n').catch(() => undefined);
      await this.withTimeout(run).catch(() => this.fail(new McpTransportError(`${this.server.host} did not answer in time.`, false)));
    };
    return { stop, ended };
  }

  async logout(): Promise<void> {
    if (this.closed) return;
    try { await this.command(['LOGOUT'], { timeoutMs: 5_000 }); } catch { /* closing anyway */ }
    this.destroy();
  }
}
