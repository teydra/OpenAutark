// The agent's actual model choice, used on its page and when a task needs a bigger model.
// Owns: opening and applying the model picker. Never: retries a failed task.
import { useRef, useState } from 'preact/hooks';
import type { Agent } from '../../shared/model/org.ts';
import { Icon, Popover } from '../lib/ui.tsx';
import { confirm } from '../lib/dialog.tsx';
import { models } from '../lib/store.ts';
import { isChatModel } from '../lib/model-fit.ts';
import { AUTO } from '../lib/route-preview.ts';
import { rpc } from '../lib/rpc.ts';
import { go } from '../lib/router.ts';
import { toastError } from '../lib/toasts.ts';
import { SWITCH_HINT, SWITCH_LABEL, SWITCH_NOW_CONFIRM, switchRequest, type SwitchWhen } from './agent-model.ts';

export function AgentModelPicker(props: { agent: Agent; label: string; title?: string; className?: string; required?: number; rejected?: string }) {
  const { agent, required, rejected } = props;
  const agentId = agent.id;
  const pin = agent.modelPolicy?.pin;
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const show = (value: boolean) => { setOpen(value); setPicked(undefined); };
  const apply = async (model: string, when: SwitchWhen) => {
    setOpen(false);
    if (when === 'now' && model && !(await confirm(SWITCH_NOW_CONFIRM))) return;
    try { await rpc.call('models.setPolicy', switchRequest(agentId, agent.modelPolicy, model, when)); } catch (error) { toastError(error, 'Could not save the model'); }
  };
  // Some local models don't report a limit. Keep them selectable, after models known to fit.
  const chat = models.value.filter((model) => {
    if (!required && model.id === pin) return true;
    const limit = model.caps.contextTokens;
    return model.available && isChatModel(model) && (!required || (model.id !== rejected && (limit === undefined || limit >= required)));
  });
  if (required) chat.sort((a, b) => Number(a.caps.contextTokens === undefined) - Number(b.caps.contextTokens === undefined));
  const name = (id: string) => models.value.find((model) => model.id === id)?.name ?? id;
  return (
    <>
      <button ref={anchor} type="button" class={props.className ?? "chip model-chip agent-model"} aria-haspopup="menu" aria-expanded={open} title={props.title} onClick={() => show(!open)}>
        <span class="chip-label">{props.label}</span>
        <Icon name="caret-down" size={12} class="chip-caret" />
      </button>
      <Popover anchor={anchor.current} open={open} onClose={() => show(false)} placement={required ? "bottom-start" : "bottom-end"} width={300} class="menu model-menu" role="menu" label="Model">
        {picked === undefined ? (
          <div class="model-list">
            {!required && <button type="button" class="menu-item" role="menuitemradio" aria-checked={!pin} onClick={() => void apply('', 'next')}>
              <span class="menu-label"><span>{`${AUTO} – chosen per task`}</span></span>
              {!pin && <Icon name="check" size={16} class="menu-check" />}
            </button>}
            {required && !chat.length && (
              <>
                <p class="menu-title">No connected model is big enough</p>
                <button type="button" class="menu-item" role="menuitem" onClick={() => { show(false); go.settings('models'); }}>
                  <span class="menu-label"><span>Add a model</span></span>
                </button>
              </>
            )}
            {chat.map((model) => (
              <button key={model.id} type="button" class={`menu-item model-option${model.available ? '' : ' unavailable'}`} role="menuitemradio" aria-checked={pin === model.id}
                title={model.id} onClick={() => required ? void apply(model.id, 'now') : setPicked(model.id)}>
                <span class="menu-label">
                  <span>{model.available ? model.name : `${model.name} (unavailable)`}</span>
                  {model.newer && <small class="model-option-details">Older version</small>}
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
