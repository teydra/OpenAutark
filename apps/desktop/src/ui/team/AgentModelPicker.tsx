// The choice of a bigger model where the agent's own was too small: the "too small" card (chat/MessageItem.tsx) and the
// setup's About card (onboarding/AboutCard.tsx). The agent's page has its own select (Profile.tsx).
// 10.12.2026 (task 3.4.60): the list is what the router could run now (RPC
// models.runnable, runtime routing/pool.ts runnableNow) and big enough; a model only a pay-per-use key runs asks "billed per
// use – allow?" once (the paid-use switch the first-run AI card's Yes sets), then hands over to `onPicked` (the card's Retry).
// 16.12.2026: one click everywhere – the pick goes to the agent as an ask (agents/model-ask.ts); it decides itself. On the
// "too small" card (`failed`: its message) the pick is set at once – a model that cannot hold the turn cannot decide.
// Owns: opening and applying the model picker. Never: retries a failed task itself, or decides what can run.
import { useRef, useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import { Icon, Popover } from '../lib/ui.tsx';
import { confirm } from '../lib/dialog.tsx';
import { models, updateSettings } from '../lib/store.ts';
import { biggerModels, choiceLabel, modelChoices } from '../lib/model-fit.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { toastError } from '../lib/toasts.ts';
import { PAID_DETAIL, paidPickConfirm, switchRequest } from './agent-model.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
import type { ResultOf } from '../../shared/api/methods.ts';

/** What the router could run now; 'asking' while the answer is on its way; undefined: no answer (the catalog's word stands). */
type Runnable = ResultOf<'models.runnable'> | 'asking' | undefined;

export function AgentModelPicker(props: { agent: Agent; label: string; className: string; required: number; rejected?: string; failed?: string; onPicked?: () => void }) {
  const { agent, required, rejected } = props;
  const agentId = agent.id;
  const pin = agent.modelPolicy?.pin;
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [runnable, setRunnable] = useState<Runnable>();
  const [unfolded, setUnfolded] = useState(false);
  const show = (value: boolean) => {
    setOpen(value);
    setUnfolded(false);
    if (value) { setRunnable('asking'); rpc.call('models.runnable').then(setRunnable, () => setRunnable(undefined)); }
  };
  const can = typeof runnable === 'object' ? runnable : undefined;
  const paidOnly = (id: string) => Boolean(can && !can.runs.includes(id) && can.paid.includes(id));
  const apply = async (model: ModelInfo) => {
    setOpen(false);
    if (paidOnly(model.id)) {
      if (!(await confirm(paidPickConfirm(model.name)))) return;
      try { await updateSettings({ routing: { allowPaidFallback: true } }); } catch (error) { toastError(error, 'Could not allow paid use'); return; }
    }
    try { await rpc.call('models.setPolicy', switchRequest(agentId, agent.modelPolicy, model.id, props.failed)); } catch (error) { toastError(error, 'Could not save the model'); return; }
    props.onPicked?.();
  };
  // Some local models don't report a limit. Keep them selectable, after models known to fit.
  const chat = biggerModels(models.value, required, rejected, can);
  chat.sort((a, b) => Number(a.caps.contextTokens === undefined) - Number(b.caps.contextTokens === undefined));
  const { current, older } = modelChoices(chat, pin, paidOnly);
  const item = (model: ModelInfo) => (
    <button key={model.id} type="button" class="menu-item model-option" role="menuitemradio" aria-checked={pin === model.id} title={model.id} onClick={() => void apply(model)}>
      <span class="menu-label">
        <span>{choiceLabel(model, [...current, ...older])}</span>
        {paidOnly(model.id) && <small class="model-option-details">{PAID_DETAIL}</small>}
      </span>
      {pin === model.id && <Icon name="check" size={16} class="menu-check" />}
    </button>
  );
  return (
    <>
      <button ref={anchor} type="button" class={props.className} aria-haspopup="menu" aria-expanded={open} onClick={() => show(!open)}>
        <span class="chip-label">{props.label}</span>
        <Icon name="caret-down" size={12} class="chip-caret" />
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => show(false)} placement="bottom-start" width={300} class="menu model-menu" role="menu" label="Model">
        <div class="model-list">
          {runnable !== 'asking' && !chat.length && (
            <>
              <p class="menu-title">No connected model is big enough</p>
              <button type="button" class="menu-item" role="menuitem" onClick={() => { show(false); go.settings('models'); }}>
                <span class="menu-label"><span>Add a bigger model</span></span>
              </button>
            </>
          )}
          {runnable !== 'asking' && current.map(item)}
          {runnable !== 'asking' && older.length > 0 && (
            <button type="button" class="menu-item" role="menuitem" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
              <span class="menu-label"><span>Older versions</span></span>
              <Icon name={unfolded ? 'caret-down' : 'caret-right'} size={14} class="menu-check" />
            </button>
          )}
          {runnable !== 'asking' && unfolded && older.map(item)}
        </div>
      </Popover>
    </>
  );
}
