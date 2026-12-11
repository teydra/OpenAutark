// Secure mode for ACP agents (Gemini CLI, Copilot CLI, Kimi Code; Sicher-Runde 19.11.2026): their own tools' permission
// requests (`session/request_permission`) go through services.security's gate (codex/native-gate.ts) instead of being
// allowed at once. ACP has no folder rules, so every own step the agent asks about takes this round trip; a CLI that does
// not ask before a step is not stopped by it (its own approval mode decides, providers.ts passes no auto-approve flag).
// The tool call's kind → its switch is the shared native table's (security/native-needs.ts): read/search → read (its
// files), edit/delete/move → write (its files), execute → commands, fetch → web, think → through at once; anything else
// (switch_mode, other, none) → commands.
// Owns: the request → step (its files and the line for the person). Never: answers a hub tool's request (turn.ts allows
// those; the registry gates each call) or picks the option (updates.ts permissionOutcome).

import { siteOfUrl, type SecuritySwitch } from '../../../shared/model/security-settings.ts';
import type { AskAbout } from '../../../shared/text/permission-words.ts';
import type { SecurityService } from '../../security/service.ts';
import { nativeNeed } from '../../security/native-needs.ts';
import { effectOf, gateNative, nativeFingerprint, type NativeTurn, type WaitedSteps } from '../codex/native-gate.ts';
import { isRecord, str } from '../shared.ts';
import { pathsOf } from './updates.ts';

const clip = (text: string) => (text.length > 200 ? `${text.slice(0, 199)}…` : text);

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
  return { capability, paths, summary: clip(summary), tool: kind, args: effectOf({ ...raw, ...(paths.length ? { paths } : {}) }), ...(site ? { site } : {}), ...(Object.keys(ask).length ? { ask } : {}) };
}

/** The gate's answer to an own tool call's permission request: true lets it run; a step the person held up is noted in `waited` (11.12.2026, task 24.4.44). */
export async function acpAllowed(security: SecurityService, turn: NativeTurn, call: Record<string, unknown>, signal: AbortSignal, waited?: WaitedSteps): Promise<boolean> {
  const step = acpStep(call);
  if (!step) return true;
  const result = await gateNative(security, { ...turn, capability: step.capability, paths: step.paths, summary: step.summary, ...(step.site ? { site: step.site } : {}), ...(step.ask ? { ask: step.ask } : {}), fingerprint: nativeFingerprint('acp', step.tool, step.args), signal });
  waited?.note(str(call.toolCallId), result);
  return result.ok;
}
