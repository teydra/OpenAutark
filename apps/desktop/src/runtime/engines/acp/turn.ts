// One ACP prompt turn in a live session: the turn's model and effort (best effort), the prompt
// blocks (instructions or context, text, images, files; B-058 G7: recordings as audio blocks for an agent
// that declares audio), session/update → EngineEvents,
// permission requests answered allow (reject literal phone commands and read-only turns; otherwise Secure mode asks the security gate), session/cancel on abort and the
// prompt answer → EngineTurnResult; plus the error mapping engine.ts shares (sign-in, limit, gone).
// Owns: the per-turn wiring and its end (interrupted after a 10 s grace when the agent does not
// confirm a cancel).
// Never: starts processes or opens sessions (engine.ts / process.ts).

import * as path from 'node:path';
import { stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { EngineEvent, EngineTurnInput, EngineTurnResult } from '../types.ts';
import type { AcpProcess, LiveSession, SessionTurn } from './process.ts';
import { AcpRpcError, isAuthError, isLimitError, noticeKind } from './protocol.ts';
import { nextConfigRequest } from './config.ts';
import { applyUpdate, hubToolOf, isHubPermission, newTurnState, permissionOutcome, promptUsage, sayText, stopFor, pathsOf } from './updates.ts';
import { ERR, fromWireName, isRecord, str, unheardText } from '../shared.ts';
import { billingError } from '../billing.ts';
import { limitFromText } from '../quota-wait.ts';
import { acpDown, providerDownMessage } from '../provider-outage.ts';
import type { SecurityService } from '../../security/service.ts';
import { WaitedSteps, effectOf, gateNative, nativeFingerprint, type NativeTurn } from '../codex/native-gate.ts';
import { shellPhoneRefusal } from '../../files/shell-phone.ts';
import { siteOfUrl, type SecuritySwitch } from '../../../shared/model/security-settings.ts';
import type { AskAbout } from '../../../shared/text/permission-words.ts';
import { nativeNeed } from '../../security/native-needs.ts';

const CANCEL_GRACE_MS = 10_000;
const SESSION_GONE = /session.*(not found|unknown|does not exist|expired)|unknown session|no such session/i;

export type ReadFile = (file: string) => Promise<Uint8Array>;
type Block = Record<string, unknown>;

/** A failed request as the turn's end: sign-in → unavailable, limit, a lost session → rebase, gone. */
export function failure(error: unknown, name: string, resumed = false): Pick<EngineTurnResult, 'stop' | 'error'> {
  if (isAuthError(error)) return { stop: 'error', error: ERR.unavailable(`${name} is not signed in for this account.`) };
  if (isLimitError(error)) return { stop: 'limit', error: limitFromText((error as AcpRpcError).message) }; // AF-024: its wait, a daily quota
  if (error instanceof AcpRpcError && error.kind === 'closed') return { stop: 'error', error: ERR.unavailable(`${name} stopped unexpectedly.`) };
  if (error instanceof AcpRpcError && error.kind === 'timeout') return { stop: 'error', error: ERR.timeout() };
  if (resumed && error instanceof AcpRpcError && SESSION_GONE.test(error.message)) {
    return { stop: 'error', error: ERR.rebase(`${name} could not continue this session.`) };
  }
  if (error instanceof AcpRpcError && acpDown(error.message)) return { stop: 'error', error: ERR.unavailable(providerDownMessage(name)) }; // B-059 #184
  return { stop: 'error', error: ERR.failed() };
}

/** An audio block above this goes as a link instead (Gemini CLI reads at most 20 MB per file). */
const AUDIO_BLOCK_MAX = 20 * 1024 * 1024;

/**
 * Prompt content blocks; images only when the agent accepts them (else their path as text). B-058 G7: a
 * recording goes as an ACP audio block `{ type: 'audio', mimeType, data }` when the agent declares the
 * `audio` prompt capability (its text as a block after it); otherwise as before.
 */
export async function promptBlocks(input: EngineTurnInput['input'], images: boolean, context: string | undefined, readFile: ReadFile, audio = false): Promise<Block[]> {
  const out: Block[] = [];
  if (context) out.push({ type: 'text', text: context });
  for (const item of input) {
    if (item.type === 'text') { if (item.text) out.push({ type: 'text', text: item.text }); }
    else if (item.type === 'image') {
      if (!images) { out.push({ type: 'text', text: `[image: ${item.path}]` }); continue; }
      try { out.push({ type: 'image', mimeType: item.mime, data: Buffer.from(await readFile(item.path)).toString('base64') }); }
      catch { out.push({ type: 'text', text: `[image unavailable: ${path.basename(item.path)}]` }); }
    } else if (item.type === 'audio' && audio) {
      const link = { type: 'resource_link', uri: pathToFileURL(item.path).href, name: item.name, mimeType: item.mime };
      // a large recording goes as its link unread (a long video would not fit in memory on a small PC)
      const size = await stat(item.path).then((info) => info.size, () => undefined);
      let bytes: Uint8Array | undefined;
      if (size === undefined || size <= AUDIO_BLOCK_MAX) { try { bytes = await readFile(item.path); } catch { bytes = undefined; } }
      const sent = bytes !== undefined && bytes.byteLength <= AUDIO_BLOCK_MAX;
      if (size !== undefined && size > AUDIO_BLOCK_MAX) out.push(link);
      else if (!bytes) out.push({ type: 'text', text: `[audio unavailable: ${item.name}]` });
      else if (bytes.byteLength > AUDIO_BLOCK_MAX) out.push(link);
      else out.push({ type: 'audio', mimeType: item.mime, data: Buffer.from(bytes).toString('base64') });
      const text = sent ? item.text : unheardText(item); // 2.1.84: a link or nothing is no sound – its words go instead
      if (text) out.push({ type: 'text', text });
    } else {
      const text = item.type === 'audio' ? unheardText(item) : item.text; // 2.1.84: a recording not sent as sound, with its words
      if (text) out.push({ type: 'text', text: `[file: ${item.name} (${item.mime}) at ${item.path}]\n${text}` });
      else out.push({ type: 'resource_link', uri: pathToFileURL(item.path).href, name: item.name, mimeType: item.mime });
    }
  }
  if (!out.length) out.push({ type: 'text', text: '(continue)' });
  return out;
}

/** Applies the turn's model and effort when the agent offers them (a refusal leaves its current choice). */
async function applyConfig(proc: AcpProcess, session: LiveSession, input: EngineTurnInput, emit: (event: EngineEvent) => void): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const next = nextConfigRequest(session.id, session.config, input.model, input.effort);
    if (!next) return;
    try { next.apply(await proc.conn.request(next.method, next.params, 20_000)); }
    catch { emit({ type: 'status', note: 'model choice not applied' }); return; }
  }
}

/** A Gemini-style tool call id ("tasks__create-1760000000000") as a display name hint. */
function nameFromId(id: string): string | undefined {
  const wire = /^([A-Za-z0-9_-]{1,64}?)-\d+$/.exec(id)?.[1];
  return wire ? fromWireName(wire) : undefined;
}

export async function runAcpTurn(args: {
  proc: AcpProcess; session: LiveSession; input: EngineTurnInput; context?: string; readFile: ReadFile; resumed: boolean; cancelGraceMs?: number;
  /** Secure mode (Sicher-Runde 19.11.2026): the service whose gate answers the agent's own permission requests. */
  security?: SecurityService;
}): Promise<EngineTurnResult> {
  const { proc, session, input } = args;
  const name = proc.launch.name;
  const waited = new WaitedSteps(); // 11.12.2026 (task 24.4.44): a step the person held up says so first in its result
  const emit = (event: EngineEvent) => { try { input.onEvent(waited.stamp(event)); } catch { /* UI listener errors never break a turn */ } };
  const state = newTurnState();
  let grace: ReturnType<typeof setTimeout> | undefined;
  let giveUp!: () => void;
  const unconfirmed = new Promise<'unconfirmed'>((resolve) => { giveUp = () => resolve('unconfirmed'); });

  const turn: SessionTurn = {
    update: (update) => applyUpdate(state, update, emit),
    permission: async (params) => {
      const options = Array.isArray(params.options) ? params.options : [];
      const call = isRecord(params.toolCall) ? params.toolCall : {};
      if (input.signal.aborted) return permissionOutcome(options, 'cancel');
      if (isHubPermission(call, options)) {
        const id = str(call.toolCallId);
        if (id) state.hubCalls.set(id, hubToolOf(call) ?? nameFromId(id) ?? 'workforce');
        return permissionOutcome(options, 'allow');
      }
      // Native ACP tools may ask before executing. A rejection option has no field for a reason.
      const command = (call.kind === 'execute' || call.kind === undefined) && isRecord(call.rawInput) ? str(call.rawInput.command) : undefined;
      if (input.readOnly || (command && shellPhoneRefusal(command, input.agentId))) return permissionOutcome(options, 'deny');
      // Sicher-Runde 19.11.2026: Secure mode – the agent's own step goes through the gate.
      if (args.security) return permissionOutcome(options, (await acpAllowed(args.security, { agentId: input.agentId, runId: input.runId }, call, input.signal, waited)) ? 'allow' : 'deny');
      return permissionOutcome(options, 'allow');
    },
  };
  const onAbort = () => {
    try { proc.conn.notify('session/cancel', { sessionId: session.id }); } catch { /* connection gone: the grace below ends the turn */ }
    grace = setTimeout(giveUp, args.cancelGraceMs ?? CANCEL_GRACE_MS);
    grace.unref?.();
  };
  const detach = proc.attachTurn(session, turn);
  const endTurn = proc.beginTurn();
  input.signal.addEventListener('abort', onAbort, { once: true });
  try {
    await applyConfig(proc, session, input, emit);
    // #570: an exact turn (models.ask) runs on the named model or not at all – one the agent did not offer, or did not
    // switch to, is never answered by its current or default model. Nothing was sent, so nothing was billed (details.sent).
    if (input.exactModel && session.config.model !== input.model) return { text: '', stop: 'error', error: { ...ERR.unavailable(`${name} did not confirm the model ${input.model}. Nothing was sent.`), details: { sent: false } } };
    const prompt = await promptBlocks(input.input, proc.info.images, args.context, args.readFile, proc.info.audio);
    const base = (): EngineTurnResult => {
      const result: EngineTurnResult = { text: state.text.trim(), stop: 'done', session: { ref: session.id, generation: input.session?.generation ?? 1 } };
      if (state.contextTokens !== undefined) result.contextTokens = state.contextTokens;
      if (state.contextWindow !== undefined) result.contextWindow = state.contextWindow;
      if (state.files.length) result.files = state.files;
      return result;
    };
    if (input.signal.aborted) return { ...base(), stop: 'interrupted', error: ERR.cancelled() };
    input.beforeDispatch?.();
    const params = { sessionId: session.id, prompt };
    input.onRequest?.('engine', { method: 'session/prompt', params });
    let answer: unknown;
    try {
      answer = await Promise.race([proc.conn.request('session/prompt', params, 0), unconfirmed]);
    } catch (error) {
      if (input.signal.aborted) return { ...base(), stop: 'interrupted', error: ERR.cancelled() };
      return { ...base(), ...failure(error, name, args.resumed) };
    } finally {
      if (!noticeKind(state.text.trim())) sayText(state, emit); // an answer that only looked like a notice ("⚠ Careful: …")
    }
    const result = base();
    const said = noticeKind(result.text); // the CLI's own ⚠ notice is a failure, not an answer
    const usage = promptUsage(answer);
    if (usage) {
      result.usage = usage;
      if (!said) emit({ type: 'usage', ...usage, ...(state.contextTokens !== undefined ? { contextTokens: state.contextTokens } : {}) }); // 26.1.15: tokens as an event say that the model answered
    }
    if (answer === 'unconfirmed' || input.signal.aborted) return { ...result, stop: 'interrupted', error: ERR.cancelled() };
    const end = stopFor(isRecord(answer) ? answer.stopReason : undefined);
    const notice = end.stop === 'done' ? said : undefined;
    if (notice === 'limit') return { ...result, text: '', stop: 'limit', error: limitFromText(result.text) };
    if (notice) {
      const words = result.text.replace(/^\u26A0\uFE0F?\s*/, '');
      const error = notice === 'auth' ? ERR.unavailable(`${name} refused this account: ${words.slice(0, 200)}`) : billingError(name, words, notice);
      return { ...result, text: '', stop: 'error', error };
    }
    return { ...result, ...end };
  } finally {
    input.signal.removeEventListener('abort', onAbort);
    if (grace) clearTimeout(grace);
    detach();
    endTurn();
  }
}

// Secure mode for ACP agents (Gemini CLI, Copilot CLI, Kimi Code; Sicher-Runde 19.11.2026): their own tools' permission
// requests (`session/request_permission`) go through services.security's gate (codex/native-gate.ts) instead of being
// allowed at once. ACP has no folder rules, so every own step the agent asks about takes this round trip; a CLI that does
// not ask before a step is not stopped by it (its own approval mode decides, providers.ts passes no auto-approve flag).
// The tool call's kind → its switch is the shared native table's (security/native-needs.ts): read/search → read (its
// files), edit/delete/move → write (its files), execute → commands, fetch → web, think → through at once; anything else
// (switch_mode, other, none) → commands.
// Owns: the request → step (its files and the line for the person). Never: answers a hub tool's request (turn.ts allows
// those; the registry gates each call) or picks the option (updates.ts permissionOutcome).
/** What one own tool call's permission request is about: its switch, its files and one line (undefined: nothing to ask). */
export function acpStep(call: Record<string, unknown>): { capability: SecuritySwitch; paths: string[]; summary: string; tool: string; args: unknown; site?: string; ask?: AskAbout } | undefined {
  const kind = str(call.kind) ?? 'other';
  const need = nativeNeed('acp', kind);
  if (!need) return undefined; // it only thinks
  const raw = isRecord(call.rawInput) ? call.rawInput : {};
  const capability = need.capability;
  const paths = need.files ? pathsOf(call, raw) : [];
  const title = str(call.title)?.trim();
  const command = str(raw.command);
  const summary = capability === 'commands' && command ? `Run: ${command}` : title || `${kind} ${paths.join(', ')}`.trim();
  // What it does – its command, files, URL – never the title the CLI words for the person (native-gate.ts effectOf).
  const url = need.web === 'url' ? str(raw.url) : undefined;
  const site = url ? siteOfUrl(url) : ''; // 25.11.2026: web 'chosen' asks once per new site
  const ask: AskAbout = { ...(kind === 'delete' ? { verb: 'delete' as const } : {}), ...(command ? { detail: command } : {}), ...(title ? { why: title } : {}) }; // a title in the first person is the CLI's own purpose line
  return { capability, paths, summary, tool: kind, args: effectOf({ ...raw, ...(paths.length ? { paths } : {}) }), ...(site ? { site } : {}), ...(Object.keys(ask).length ? { ask } : {}) };
}

/** The gate's answer to an own tool call's permission request: true lets it run; a step the person held up is noted in `waited` (11.12.2026, task 24.4.44). */
export async function acpAllowed(security: SecurityService, turn: NativeTurn, call: Record<string, unknown>, signal: AbortSignal, waited?: WaitedSteps): Promise<boolean> {
  const step = acpStep(call);
  if (!step) return true;
  const result = await gateNative(security, { ...turn, capability: step.capability, paths: step.paths, summary: step.summary, ...(step.site ? { site: step.site } : {}), ...(step.ask ? { ask: step.ask } : {}), fingerprint: nativeFingerprint('acp', step.tool, step.args), signal });
  waited?.note(str(call.toolCallId), result);
  return result.ok;
}
