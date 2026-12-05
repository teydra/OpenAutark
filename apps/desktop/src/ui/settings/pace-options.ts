// Settings > General > Pointer speed: the offered speeds, and the stored `pointer.pace` as one more choice when it is
// none of them (0.25–4 is valid – set by hand or by an agent – and must not leave the control with nothing marked).
// Owns: the choices. Never: renders or saves anything (GeneralPage.tsx).

const PACES = [{ value: 'default', label: 'Default' }, { value: '0.5', label: 'Fast' }, { value: '0.7', label: 'Quick' }, { value: '1', label: 'Like you' }, { value: '1.5', label: 'Slow' }];

/** The control's choices and the marked one for the stored pace. */
export function paceChoices(pace: number | undefined): { value: string; options: Array<{ value: string; label: string }> } {
  const value = String(pace ?? 'default');
  return { value, options: PACES.some((option) => option.value === value) ? [...PACES] : [...PACES, { value, label: `Custom (${value})` }] };
}
