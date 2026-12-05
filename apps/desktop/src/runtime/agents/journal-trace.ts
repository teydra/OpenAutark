// The subconscious's calls of a turn, written into the run's journal as the calls they are (moved out of turn-attempt.ts, 05.12.2026, to keep
// that file under its line limit). Owns: that one journaling step. Never: throws (a journal that fails is a warning).

import type { RuntimeServices } from '../contracts.ts';
import { preview, safeRedact } from '../tools/outputs.ts';
import { traceCallId } from '../../shared/model/subconscious.ts';
import type { TurnPlan } from './turn-types.ts';

/** The subconscious's calls in the run's journal, as the calls they are (once per run, also over a failover). Never throws. */
export function journalTrace(services: RuntimeServices, plan: TurnPlan, runId: string): void {
  try {
    plan.trace?.calls.forEach((call, index) => {
      const callId = traceCallId(runId, index);
      services.runs.item(runId, { kind: 'tool_call', name: call.tool, idemKey: `${callId}:call`, effectStatus: 'none', data: { callId, args: preview(services.secrets, call.args), summary: `Subconscious: ${call.tool}`, subconscious: true } });
      services.runs.item(runId, { kind: 'tool_result', name: call.tool, idemKey: `${callId}:result`, effectStatus: 'none', data: { callId, ok: true, summary: preview(services.secrets, call.output, 400), output: { content: [{ type: 'text', text: safeRedact(services.secrets, call.output) }] } } }); // the stored output is masked like its summary: never the raw text (a sign-in link's credential, a key's shape)
    });
  } catch (error) {
    services.log.warn('journaling the subconscious calls failed', { runId, error: String(error) });
  }
}
