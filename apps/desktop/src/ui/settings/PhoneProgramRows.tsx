// Settings › Devices, and Models › "On this phone" › the plans' programs beneath "Run agents on this phone" (2.1.101, docs/PHONE_RUNTIME.md stage 3): whether
// each is in this phone's Linux, and the button that gets it – or, where its maker has a newer version, the one that updates it with its size (28.12.2026). The app asks its own runtime (lib/phone-pc.ts), so the rows mean this phone
// also while the page is connected to a PC. They are there while that runtime runs and only where it says something about them (an
// older app or runtime says nothing).
// Owns: these rows. Never: a download of its own, or the sign-in (a plan's login comes from the person's PCs, or from Settings › Models).

import { PHONE_CLIS, type PhoneCli } from '../../shared/model/providers.ts';
import { getPhoneProgram, type PhonePcState, type PhoneProgram } from '../lib/phone-pc.ts';
import { Row, useInline } from './controls.tsx';
import { cliName, installQuestion, phoneProgramHint, updateQuestion } from './phone-clis.ts';

async function get(id: PhoneCli): Promise<void> {
  if (!getPhoneProgram(id)) throw new Error('The app did not answer. Close Autark and open it again.');
}

function ProgramRow({ id, program }: { id: PhoneCli; program: PhoneProgram }) {
  const inline = useInline();
  const newer = program.state === 'there' && program.fetchMb > 0; // the runtime names a size for one that is there only then
  const { title, body, confirmLabel } = newer ? updateQuestion(id, program) : installQuestion(id, program);
  const ask = () => inline.ask({ title, body, yes: confirmLabel, calm: true, run: () => get(id) });
  return (
    <Row label={cliName(id)} hint={phoneProgramHint(id, program)} inline={inline}>
      {program.state === 'missing' && <button type="button" class="button ghost small" aria-label={`Get ${cliName(id)}`} disabled={inline.busy} onClick={ask}>Get</button>}
      {newer && <button type="button" class="button ghost small" aria-label={`Update ${cliName(id)}, about ${program.fetchMb} MB`} disabled={inline.busy} onClick={ask}>Update · {program.fetchMb} MB</button>}
      {program.state === 'failed' && <button type="button" class="button ghost small" aria-label={`Try again: ${cliName(id)}`} disabled={inline.busy} onClick={() => void inline.run(() => get(id))}>Try again</button>}
    </Row>
  );
}

export function PhoneProgramRows({ state }: { state: PhonePcState }) {
  if (state.phase !== 'on' || !state.here) return null;
  return <>{PHONE_CLIS.map((id) => { const program = state.programs[id]; return program && <ProgramRow key={id} id={id} program={program} />; })}</>;
}
