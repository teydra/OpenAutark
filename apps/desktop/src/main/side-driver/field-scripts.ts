// Owns: the DOM expressions used by the side browser's field steps. They run in the page world.
// Never: execution, timing, refs or dispatching protocol commands.

export const EDITABLE = `function () {
  const t = this, tag = t.tagName;
  const editable = (tag === 'INPUT' && !/^(checkbox|radio|submit|button|reset|image|file|range|color|hidden)$/i.test(t.type)) || tag === 'TEXTAREA' || t.isContentEditable === true;
  return { editable, disabled: Boolean(t.disabled), readonly: Boolean(t.readOnly), direct: tag === 'INPUT' && /^(date|time|datetime-local|month|week)$/i.test(t.type) };
}`;
export const SELECT_ALL = `function () {
  if (this.isContentEditable) { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return; }
  try { this.select(); } catch { try { this.setSelectionRange(0, String(this.value || '').length); } catch {} }
}`;
export const SET_VALUE = `function (v) { this.value = v; this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); return this.value === v; }`;
export const SELECT = `function (wanted) {
  if (!(this instanceof HTMLSelectElement)) return { error: 'not-select' };
  if (this.disabled) return { error: 'disabled' };
  const low = wanted.map((w) => w.trim().toLowerCase());
  const hit = (o) => wanted.includes(o.value) || low.includes(o.label.trim().toLowerCase()) || low.includes((o.textContent || '').trim().toLowerCase());
  const picked = [];
  for (const o of this.options) {
    const yes = hit(o) && !o.disabled && (this.multiple || picked.length === 0);
    if (this.multiple || yes) o.selected = yes;
    if (yes) picked.push(o.label || o.value);
  }
  if (!picked.length) return { error: 'no-option', options: [...this.options].slice(0, 15).map((o) => o.label || o.value) };
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return { picked };
}`;
export const CHECK = `function (want) {
  const el = this, native = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
  const role = el.getAttribute && el.getAttribute('role');
  if (!native && !['checkbox', 'switch', 'radio', 'menuitemcheckbox', 'menuitemradio'].includes(role)) return { error: 'not-checkbox' };
  const state = () => (native ? el.checked : el.getAttribute('aria-checked') === 'true');
  if (native ? el.disabled : el.getAttribute('aria-disabled') === 'true') return { error: 'disabled' };
  if (state() === want) return { ok: true };
  if (native && el.type === 'radio' && !want) return { error: 'radio' };
  if (!native) return { click: true };
  el.click();
  return { ok: state() === want };
}`;

/** Whether the page's focused element takes inserted text (an input, a textarea, an editable region). */
export const FOCUSED_EDITABLE = `(() => { let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el) return false; const tag = el.tagName;
  return (tag === 'INPUT' && !/^(checkbox|radio|submit|button|reset|image|file|range|color|hidden|date|time|datetime-local|month|week)$/i.test(el.type)) || tag === 'TEXTAREA' || el.isContentEditable === true; })()`;
