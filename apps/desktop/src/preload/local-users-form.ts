// Owns: the local picker's form fields, including its in-memory photo and code. Never: RPC, file paths or uploads.
import { isPairText, pairText, readPairCode } from '../shared/company/codes.ts';
import type { PickerAction } from '../shared/model/local-user-picker.ts';

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, style = '', text = ''): HTMLElementTagNameMap[K] {
  const part = document.createElement(tag);
  part.className = style;
  part.textContent = text;
  return part;
}

export function button(text: string, style: string, act: () => void) {
  const part = node('button', style, text);
  part.type = 'button';
  part.onclick = () => { if (part.isConnected) act(); };
  return part;
}

export function face(name: string, photo?: string) {
  const badge = node('span', 'face');
  badge.setAttribute('aria-hidden', 'true');
  if (photo) {
    const image = node('img');
    image.alt = '';
    image.src = photo;
    badge.append(image);
  } else badge.textContent = Array.from(name.trim())[0]?.toUpperCase() || '?';
  return badge;
}

// Like LocalProfile.squareThumb, but the sandbox has no company renderer, store or bridge.
async function thumbnail(file: File): Promise<string> {
  const image = await createImageBitmap(file);
  const canvas = node('canvas');
  try {
    canvas.width = canvas.height = 120;
    const side = Math.min(image.width, image.height);
    canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 120, 120);
  } finally { image.close(); }
  const jpeg = canvas.toDataURL('image/jpeg', 0.85);
  if (!jpeg.startsWith('data:image/jpeg;base64,') || jpeg.length > 48000) throw new Error();
  return jpeg;
}

// Same field as Connect: a pasted pair link is read as there, the company's key stays with its digits, and one that is not
// whole says so (problem). Don't truncate a too-long number into a valid one.
function connectCode(value: string): { code: string; problem?: string } {
  if (!/\/pair\b/i.test(value)) return { code: value.replace(/[\s-]/g, '') };
  try { return { code: pairText(readPairCode(value)) }; } catch (error) { return { code: '', problem: (error as Error).message }; }
}

export type FormKind = 'create' | 'newCompany' | 'join';

export function userForm(kind: FormKind, send: (action: PickerAction) => void, cancel: () => void) {
  const create = kind === 'create';
  const join = kind === 'join';
  const form = node('form');
  const fields = node('fieldset');
  const label = node('label', '', create ? 'Name' : join ? 'Enter a code' : 'Company name');
  const input = node('input');
  input.required = true;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = create ? 120 : 200;
  label.append(input);
  fields.append(label);
  const hint = node('p', 'hint');
  if (join) {
    input.inputMode = 'numeric';
    input.className = 'code';
    hint.id = 'hint';
    input.setAttribute('aria-describedby', hint.id);
    fields.append(hint);
  }

  const alert = node('p');
  alert.role = 'alert';
  const actions = node('div', 'actions');
  const leave = button('Cancel', '', cancel);
  const submit = node('button', 'primary', create ? 'Create user' : join ? 'Connect' : 'Create company');
  submit.type = 'submit';
  actions.append(leave, submit);
  form.append(fields, alert, actions);

  let photo: string | undefined;
  let decoding = false;
  const preview = node('span');
  function update() {
    const { code, problem } = connectCode(input.value);
    const invalid = join && !isPairText(code);
    if (join) {
      const wrong = invalid && (!!problem || !/^\d{0,8}$/.test(code));
      input.setAttribute('aria-invalid', String(wrong));
      hint.textContent = wrong ? problem ?? 'Check the 9 digits of the code.' : 'Find the Company ID in Settings › Devices on a device of that company.';
    }
    if (create) preview.replaceChildren(face(input.value, photo));
    submit.disabled = fields.disabled || decoding || invalid || !input.value.trim();
  }
  input.oninput = () => {
    alert.textContent = '';
    if (join && input.selectionStart === input.value.length && /^[\d\s-]+$/.test(input.value)) {
      input.value = connectCode(input.value).code.replace(/(\d{3})(?=\d)/g, '$1 ');
    }
    update();
  };
  if (create) {
    const row = node('div', 'photo');
    const file = node('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;
    const pick = button('Add photo', '', () => file.click());
    const remove = button('Remove', 'quiet', () => setPhoto());
    function setPhoto(value?: string) {
      photo = value;
      pick.textContent = photo ? 'Change photo' : 'Add photo';
      remove.hidden = !photo;
      update();
    }
    setPhoto();
    file.onchange = async () => {
      const selected = file.files?.[0];
      file.value = '';
      if (!selected || decoding) return;
      alert.textContent = '';
      decoding = pick.disabled = remove.disabled = true;
      update();
      try {
        const result = await thumbnail(selected);
        if (form.isConnected) setPhoto(result);
      } catch {
        if (form.isConnected) alert.textContent = 'Could not open this photo. Try another one.';
      } finally {
        decoding = pick.disabled = remove.disabled = false;
        update();
      }
    };
    row.append(preview, pick, remove, file);
    fields.append(row);
  }
  update();
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!form.isConnected || submit.disabled) return;
    const value = input.value.trim();
    if (create) send({ op: 'create', name: value, ...(photo && { photo }) });
    else if (join) send({ op: 'join', code: connectCode(value).code });
    else send({ op: 'newCompany', company: value });
  };
  return {
    form, input,
    progress(busy: boolean, message = '') {
      fields.disabled = busy;
      leave.disabled = busy && !join;
      alert.textContent = message;
      update();
      if (message) input.focus();
    },
  };
}
