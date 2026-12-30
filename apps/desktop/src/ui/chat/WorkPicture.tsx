// The graphic of a job in the work view (glance.ts Picture), twice: small in the job's own line (WorkMini) – one slim bar, whole or in
// pieces, columns, or a calm wave that claims no amount – and, once the job is opened, with the names of its milestones,
// parts or values (WorkPicture). The small helper only names which one and its words; every shape is drawn here, its words as text.
// For a screen reader it is one picture with one sentence.
// Owns: these drawings. Never: markup or a colour from the helper, or a number the job does not have.

import type { GlancePart } from '../../shared/model/runs.ts';
import { Icon } from '../lib/ui.tsx';
import { asDots, pictureWords, type Picture } from './glance.ts';

const Track = (props: { part?: number; state?: GlancePart['state'] }) => (
  <span class={`work-track${props.state ? ` ${props.state}` : ''}`}>{props.part !== undefined && <i style={{ width: `${Math.round(props.part * 1000) / 10}%` }} />}</span>
);

/** One line high. What a piece or a column stands for is in its words for a screen reader and once the job is opened. */
export function WorkMini(props: { picture: Picture; amount?: string }) {
  const { picture, amount } = props;
  const kind = asDots(picture) || picture.kind === 'parts' ? 'steps' : picture.kind;
  return <span class={`work-mini ${kind}`} role="img" aria-label={pictureWords(picture, amount)}>{small(picture)}</span>;
}

const Pieces = (props: { states: ReadonlyArray<GlancePart['state']> }) => <>{props.states.map((state, index) => <i key={index} class={state} />)}</>;
const WAVE = `M0 6q6-5 12 0${'t12 0'.repeat(61)}`; // one wave is 24 wide: the drawing moves on by exactly one

function small(picture: Picture) {
  if (asDots(picture)) return <Pieces states={Array.from({ length: picture.count.total }, (_, at) => (at < picture.count.done ? 'done' : 'open'))} />;
  switch (picture.kind) {
    case 'bar': return <Track part={picture.part} />;
    case 'steps': return <Pieces states={picture.names.map((_, at) => (at < picture.at ? 'done' : at === picture.at ? 'now' : 'open'))} />;
    case 'parts': return <Pieces states={picture.parts.map((part) => part.state)} />;
    case 'flow': return <svg viewBox="0 0 720 12" preserveAspectRatio="xMinYMid slice" aria-hidden="true"><path d={WAVE} /></svg>;
    case 'chart': {
      const most = Math.max(...picture.values.map((entry) => entry.value), 0) || 1;
      return picture.values.map((entry, index) => <i key={index} style={{ height: `${Math.max(12, Math.round((Math.max(entry.value, 0) / most) * 100))}%` }} />);
    }
  }
}

export function WorkPicture(props: { picture: Picture; amount?: string }) {
  const { picture, amount } = props;
  return <div class={`work-picture ${picture.kind}`} role="img" aria-label={pictureWords(picture, amount)}>{drawn(picture, amount)}</div>;
}

function drawn(picture: Picture, amount?: string) {
  switch (picture.kind) {
    case 'flow': return null; // nothing more to name than its line says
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
