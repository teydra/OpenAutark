// The agent's actual model choice, used on its page and when a task needs a bigger model.
// 10.12.2026 (task 3.4.60): on the "too small" card (`required`) the list is what the router could run now (RPC
// models.runnable, runtime routing/pool.ts runnableNow) and big enough; a model only a pay-per-use key runs asks "billed per
// use – allow?" once (the paid-use switch the first-run AI card's Yes sets). One click saves it as the start model at once
// and hands over to `onPicked` (the card's Retry) – no "Switch now?" step there; the agent page keeps its two ways.
// Owns: opening and applying the model picker. Never: retries a failed task itself, or decides what can run.
import { useRef, useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import { Icon, Popover } from '../lib/ui.tsx';
import { confirm } from '../lib/dialog.tsx';
import { models, updateSettings } from '../lib/store.ts';
import { biggerModels, isChatModel } from '../lib/model-fit.ts';
import { AUTO } from '../lib/route-preview.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { toastError } from '../lib/toasts.ts';
import { PAID_DETAIL, SWITCH_HINT, SWITCH_LABEL, SWITCH_NOW_CONFIRM, paidPickConfirm, switchRequest, type SwitchWhen } from './agent-model.ts';
import type { ModelInfo } from '../../shared/model/providers.ts';
import type { ResultOf } from '../../shared/api/methods.ts';

/** What the router could run now; 'asking' while the answer is on its way; undefined: no answer (the catalog's word stands). */
type Runnable = ResultOf<'models.runnable'> | 'asking' | undefined;

export function AgentModelPicker(props: { agent: Agent; label: string; title?: string; className?: string; row?: boolean; policyOnly?: boolean; required?: number; rejected?: string; onPicked?: () => void }) {
  const { agent, required, rejected } = props;
  const agentId = agent.id;
  const pin = agent.modelPolicy?.pin;
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const [runnable, setRunnable] = useState<Runnable>();
  const show = (value: boolean) => {
    setOpen(value); setPicked(undefined);
    if (value && required) { setRunnable('asking'); rpc.call('models.runnable').then(setRunnable, () => setRunnable(undefined)); }
  };
  const can = typeof runnable === 'object' ? runnable : undefined;
  const paidOnly = (id: string) => Boolean(can && !can.runs.includes(id) && can.paid.includes(id));
  // the card: one click – paid use asked once when only a pay-per-use key runs it, saved as the start model now, retried
  const pickNow = async (model: ModelInfo) => {
    setOpen(false);
    if (paidOnly(model.id)) {
      if (!(await confirm(paidPickConfirm(model.name)))) return;
      try { await updateSettings({ routing: { allowPaidFallback: true } }); } catch (error) { toastError(error, 'Could not allow paid use'); return; }
    }
    try { await rpc.call('models.setPolicy', switchRequest(agentId, agent.modelPolicy, model.id, 'now')); } catch (error) { toastError(error, 'Could not save the model'); return; }
    props.onPicked?.();
  };
  const apply = async (model: string, when: SwitchWhen) => {
    setOpen(false);
    if (when === 'now' && model && !(await confirm(SWITCH_NOW_CONFIRM))) return;
    try { await rpc.call('models.setPolicy', switchRequest(agentId, agent.modelPolicy, model, when)); } catch (error) { toastError(error, 'Could not save the model'); }
  };
  const selectModel = (model: ModelInfo) => {
    // The Profile may write the policy only; “Now” also writes a one-shot route in the runtime.
    if (props.policyOnly) { void apply(model.id, 'next'); return; }
    if (required) void pickNow(model);
    else setPicked(model.id);
  };
  // Some local models don't report a limit. Keep them selectable, after models known to fit.
  const chat = required ? biggerModels(models.value, required, rejected, can) : models.value.filter((model) => model.id === pin || (model.available && isChatModel(model)));
  if (required) chat.sort((a, b) => Number(a.caps.contextTokens === undefined) - Number(b.caps.contextTokens === undefined));
  const name = (id: string) => models.value.find((model) => model.id === id)?.name ?? id;
  return (
    <>
      <button ref={anchor} type="button" class={props.className ?? "chip model-chip agent-model"} aria-haspopup="menu" aria-expanded={open} title={props.title} onClick={() => show(!open)}>
        <span class="chip-label">{props.label}</span>
        <Icon name={props.row ? "caret-right" : "caret-down"} size={12} class="chip-caret" />
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => show(false)} placement={required ? "bottom-start" : "bottom-end"} width={300} class="menu model-menu" role="menu" label="Model">
        {picked === undefined ? (
          <div class="model-list">
            {!required && <button type="button" class="menu-item" role="menuitemradio" aria-checked={!pin} onClick={() => void apply('', 'next')}>
              <span class="menu-label"><span>{`${AUTO} – chosen per task`}</span></span>
              {!pin && <Icon name="check" size={16} class="menu-check" />}
            </button>}
            {required && runnable !== 'asking' && !chat.length && (
              <>
                <p class="menu-title">No connected model is big enough</p>
                <button type="button" class="menu-item" role="menuitem" onClick={() => { show(false); go.settings('models'); }}>
                  <span class="menu-label"><span>Add a bigger model</span></span>
                </button>
              </>
            )}
            {runnable !== 'asking' && chat.map((model) => (
              <button key={model.id} type="button" class={`menu-item model-option${model.available ? '' : ' unavailable'}`} role="menuitemradio" aria-checked={pin === model.id}
                title={model.id} onClick={() => selectModel(model)}>
                <span class="menu-label">
                  <span>{model.available ? model.name : `${model.name} (unavailable)`}</span>
                  {required && paidOnly(model.id) ? <small class="model-option-details">{PAID_DETAIL}</small>
                    : model.newer && <small class="model-option-details">Older version</small>}
                </span>
                {pin === model.id && <Icon name="check" size={16} class="menu-check" />}
              </button>
            ))}
          </div>
        ) : (
          <div class="model-list">
            <p class="menu-title" role="presentation">{name(picked)}</p>
            {(['next', 'now'] as const).map((when) => (
              <button key={when} type="button" class="menu-item" role="menuitem" onClick={() => void apply(picked, when)}>
                <span class="menu-label"><span>{SWITCH_LABEL[when]}</span><small class="model-option-details">{SWITCH_HINT[when]}</small></span>
              </button>
            ))}
            <button type="button" class="menu-item" role="menuitem" onClick={() => setPicked(undefined)}>
              <span class="menu-label"><span>Back</span></span>
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}
