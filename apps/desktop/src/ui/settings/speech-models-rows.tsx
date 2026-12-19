// "Speech models on this PC", the last group of the PC's rows (Settings › General, on a phone › PC settings) (so a removed model moves nothing below it): one
// row per local speech model that is here or on its way – job, languages and size, "In use" or its download's progress,
// and Remove (voice.removeLocal, after one confirm). The app downloads and chooses them itself; the AI changes the choice.
// Owns: these rows. Never: downloads a model or decides what it says (speech-models-text.ts).

import { useEffect } from 'preact/hooks';
import { LOCAL_SPEECH_MODELS, type LocalSpeechModel } from '../../shared/model/local-speech-models.ts';
import { confirm } from '../lib/dialog.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { Group, Row, useBusy } from './controls.tsx';
import { thePc } from './place.ts';
import { running, speechRowView } from './speech-models-text.ts';
import { localModels, readLocalModels, speechPulls, watchSpeechPulls } from './speech-models.ts';

function SpeechModelRow(props: { model: LocalSpeechModel }) {
  const { model } = props;
  const [removing, runRemove] = useBusy();
  const voice = settings.value?.voice;
  const offered = localModels.value;
  const pull = speechPulls.value[model.id];
  const view = speechRowView({
    model, offer: offered?.models.find((offer) => offer.id === model.id), engine: offered?.engine, pull,
    chosen: voice?.localStt === model.id,
  });
  const remove = async () => {
    if (!(await confirm({ title: `Remove ${model.label}?`, body: `Its files leave ${thePc}. The AI can download it again.`, confirmLabel: 'Remove', danger: true }))) return;
    await runRemove(async () => {
      await rpc.call('voice.removeLocal', { id: model.id });
      await readLocalModels();
    });
  };
  return (
    <Row class="speech-model-row" label={model.label} hint={`${view.recommended ? 'Recommended · ' : ''}${view.hint}`} reserve>
      <span class="account-slot speech-model-state">{view.state}</span>
      {can('voice.removeLocal') && <Button variant="ghost" class="small" busy={removing} disabled={running(pull)} onClick={() => void remove()}>Remove</Button>}
    </Row>
  );
}

export function SpeechModelRows() {
  useEffect(() => { watchSpeechPulls(); void readLocalModels(); }, []);
  if (!can('voice.localModels')) return null; // a phone that cannot read them would say "None yet"
  const offers = localModels.value?.models ?? [];
  const here = LOCAL_SPEECH_MODELS.filter((model) => offers.some((offer) => offer.id === model.id && offer.installed) || running(speechPulls.value[model.id]));
  if (!here.length) return null;
  return (
    <Group title={`Speech models on ${thePc}`} id="settings-speech-models">
      {here.map((model) => <SpeechModelRow key={model.id} model={model} />)}
    </Group>
  );
}
