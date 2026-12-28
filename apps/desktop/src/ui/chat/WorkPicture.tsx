// The one picture a job in the work view can have (glance.ts Picture): a long bar, named milestones, the parts of a split side by
// side, or a few values compared. The small helper only names which one and its words; every shape is drawn here, its words as text.
// For a screen reader it is one picture with one sentence.
// Owns: these four drawings. Never: markup or a colour from the helper, or a number the job does not have.

import type { GlancePart } from '../../shared/model/runs.ts';
import { Icon } from '../lib/ui.tsx';
import { pictureWords, type Picture } from './glance.ts';

const Track = (props: { part?: number; state?: GlancePart['state'] }) => (
  <span class={`work-track${props.state ? ` ${props.state}` : ''}`}>{props.part !== undefined && <i style={{ width: `${Math.round(props.part * 1000) / 10}%` }} />}</span>
);

export function WorkPicture(props: { picture: Picture; amount?: string }) {
  const { picture, amount } = props;
  return <div class={`work-picture ${picture.kind}`} role="img" aria-label={pictureWords(picture, amount)}>{drawn(picture, amount)}</div>;
}

function drawn(picture: Picture, amount?: string) {
  switch (picture.kind) {
    case 'bar':
      return <><Track part={picture.part} />{amount && <span class="work-amount tabular">{amount}</span>}</>;
    case 'steps': {
      const { names, at, part } = picture;
      const now = [names[at], amount].filter(Boolean).join(' · ');
      return <>
        <span class="work-steps-now tabular">{now}<span>{`${at + 1} of ${names.length}`}</span></span>{/* a narrow chat: the current one in words, the others as pieces */}
        {names.map((name, index) => (
          <span key={index} class={`work-step${index === at ? ' now' : index < at ? ' done' : ''}`}>
            <span class="work-step-name tabular">{index === at ? now : name}</span>
            {/* how far it is stands in the track; without a number the current one only breathes */}
            {index === at && part !== undefined ? <Track part={part} /> : <Track state={index < at ? 'done' : index === at ? 'now' : 'open'} />}
          </span>
        ))}
      </>;
    }
    case 'parts':
      return picture.parts.map((part, index) => (
        <span key={index} class={`work-part ${part.state}`}>
          <span class="work-part-name"><span>{part.name}</span>{part.state === 'done' && <Icon name="check" size={12} />}</span>
          <Track state={part.state} />
        </span>
      ));
    case 'chart': {
      const most = Math.max(...picture.values.map((entry) => entry.value), 0) || 1;
      return picture.values.map((entry, index) => (
        <span key={index} class="work-value">
          <span class="work-value-name">{entry.label}</span>
          <Track part={Math.max(entry.value, 0) / most} />
          <span class="work-amount tabular">{entry.value.toLocaleString()}</span>
        </span>
      ));
    }
  }
}
