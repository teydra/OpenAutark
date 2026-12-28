// The line in a chat that one of its agents waits because its PC is away, with Start where Autark on that PC can be started from
// here (23.12.2026, settings/device-start.ts) and the one-click move the person makes
// (8-L13, CEO 20.12.2026 13:10: agents may move to another PC, but never automatically). Under the work view, beside
// the held step: where the person already looks when an answer does not come. Who counts and the words: pc-off.ts.
// Owns: where the line stands and its buttons. Never: a move without the person's click, or a move of a company PC's agent.

import { useSignal } from '@preact/signals';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { agentMap, allAgents, upsertById } from '../lib/store.ts';
import { useDevices } from '../lib/devices.ts';
import { can, session } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { START, STARTING, startPc, startView, useWaiting } from '../settings/device-start.ts';
import { mayEditCompany } from '../team/profile-model.ts';
import { agentsWithPcOff, moveHereLabel, pcOffLine } from './pc-off.ts';

export function PcOff(props: { chat: Pick<ConversationSummary, 'members'> }) {
  const list = useDevices();
  const busy = useSignal<string | undefined>(undefined);
  const pcs = list.filter((device) => device.kind === 'pc' && device.status !== 'revoked' && device.status !== 'pairing');
  const waiting = agentsWithPcOff(props.chat.members, agentMap.value, pcs);
  useWaiting(pcs.filter((pc) => waiting.some((agent) => agent.pcId === pc.id)), pcs);
  if (!waiting.length) return null;
  const self = pcs.find((device) => device.self);
  const mayMove = Boolean(self) && mayEditCompany(session.value) && can('agents.update');
  const move = async (id: string) => {
    if (!self || busy.peek()) return;
    busy.value = id;
    try { upsertById(allAgents, await rpc.call('agents.update', { id, patch: { deviceId: self.id } })); }
    catch (error) { toastError(error, 'Could not move'); }
    finally { busy.value = undefined; }
  };
  return (
    <div class="pc-off" role="status">
      {waiting.map((agent, index) => {
        const pc = pcs.find((device) => device.id === agent.pcId)!;
        const start = startView(pc);
        const first = waiting.findIndex((other) => other.pcId === agent.pcId) === index; // one PC, one Start
        return (
          <div class="pc-off-row" key={agent.id} data-agent-id={agent.id}>
            <span class="pc-off-text">{pcOffLine(agent, { ...start, rests: pc.away?.rests === true })}</span>
            {start.button && first && (
              <button type="button" class="button secondary small pc-off-start" aria-label={`${start.busy ? STARTING : START} ${pc.name}`} disabled={start.busy} onClick={() => void startPc(pc)}>
                {start.busy ? STARTING : START}
              </button>
            )}
            {mayMove && (
              <button type="button" class="button ghost small pc-off-move" disabled={busy.value !== undefined} onClick={() => void move(agent.id)}>
                {moveHereLabel(self?.name)}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
