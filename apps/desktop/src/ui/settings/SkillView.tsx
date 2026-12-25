// One skill copy's text, read-only, where no file tab opens its SKILL.md (Settings › Skills on the phone): skills.open by
// the copy's id, in the Skills group's own place (no panel). Changing a skill is the file tab's work on the PC, or an agent's.
// Owns: loading and showing the text. Never: writes a skill or opens a file on the host PC.
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import { DialogActions } from '../lib/dialog.tsx';
import { Button, Spinner } from '../lib/ui.tsx';
import { rpc } from '../lib/rpc.ts';
import { InlineForm, useAsync } from './controls.tsx';

export function SkillView(props: { skill: SkillInfo; onClose: () => void }) {
  const { data: body, error } = useAsync(() => rpc.call('skills.open', { id: props.skill.id! }).then((value) => value.body), [props.skill.id]);
  return <InlineForm open onClose={props.onClose} title={props.skill.name} class="skill-editor">
    <p class="skill-editor-location">{props.skill.path}/SKILL.md</p>
    <p class="dialog-text">{props.skill.description}</p>
    <label class="field-label" for="skill-body">Skill text</label>
    <textarea id="skill-body" class="input skill-editor-body" value={body ?? ''} readOnly disabled={body === undefined} spellcheck={false} />
    <DialogActions message={error || (body === undefined ? <Spinner inline /> : 'Read-only here')} tone={error ? 'error' : 'muted'}>
      <Button variant="secondary" onClick={props.onClose}>Close</Button>
    </DialogActions>
  </InlineForm>;
}
