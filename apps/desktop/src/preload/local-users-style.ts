// Owns: the isolated picker window's neutral controls. System theme, using the desktop tokens' colours.
// Never: a company theme, app fonts from disk or a network resource.
export const localUsersStyle = `
:root {
  color-scheme: light dark;
  --surface: #fff; --text: #1a1c1f; --secondary: #55595e; --hover: #e9eaec;
  --line: #dadcde; --subtle: #f5f5f5; --danger: #a3403c; --focus: #72767c;
  --signal: #ff4f00;
}
@media (prefers-color-scheme: dark) {
  :root {
    --surface: #2b2b2b; --text: #ececec; --secondary: #c9c9c9; --hover: #343434;
    --line: #535353; --subtle: #232323; --danger: #e07a7a; --focus: #aaa;
  }
}
* { box-sizing: border-box; }
[hidden], p:empty { display: none; }
body {
  margin: 0 auto; max-width: 500px; padding: clamp(20px, 7vw, 36px);
  font: 14px/1.5 "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  background: var(--surface); color: var(--text); overflow-wrap: anywhere;
}
main, form, fieldset { display: flex; flex-direction: column; gap: 12px; }
h1, h2, p, fieldset { margin: 0; }
fieldset { padding: 0; border: 0; min-width: 0; gap: 16px; }
h1 { font-size: 21px; font-weight: 600; line-height: 1.3; margin-bottom: 4px; outline: none; }
h2 { font-size: 14px; font-weight: 600; margin-top: 12px; }
.hint, [role=status], small { color: var(--secondary); }
small { font-size: 13px; white-space: nowrap; font-weight: 400; }
.empty { padding: 27px 12px; text-align: center; color: var(--secondary); background: var(--subtle);
  border-radius: 12px; margin: 6px 0; }
[role=status] { margin-top: 12px; display: flex; align-items: center; justify-content: center; gap: 8px; }
[role=status] .spinner { display: block; } /* no line of text around it: its middle is the words' middle */
@media (prefers-reduced-motion: reduce) { .spinner * { animation: none !important; } }
[role=alert], label:has([aria-invalid=true]) + .hint { color: var(--danger); }
button, input {
  font: inherit; color: inherit; background: var(--surface); border-radius: 10px;
  padding: 9px 14px; border: 1px solid var(--line); min-height: 40px;
}
button { cursor: pointer; font-weight: 500; }
button:enabled:hover { background: var(--hover); }
button:disabled { opacity: .55; cursor: default; }
button.primary { background: var(--text); color: var(--surface); border-color: var(--text); }
button.primary:enabled:hover { background: var(--text); opacity: .86; }
button.quiet { color: var(--secondary); border-color: transparent; padding: 6px 10px; }
.back { align-self: flex-start; margin: -8px 0 2px -10px; }
.back::before, .row::after {
  content: ""; height: 7px; width: 7px; display: inline-block; flex: none;
  border: solid var(--secondary); border-width: 1.5px 1.5px 0 0;
}
.back::before { transform: translateY(-1px) rotate(-135deg); margin-right: 7px; }
.row::after { transform: rotate(45deg); margin-right: 2px; }
button:focus-visible, input:focus { outline: 2px solid var(--focus); outline-offset: 3px; }
.rows { display: grid; gap: 7px; margin-bottom: 8px; }
.row, .identity, .photo, .actions { display: flex; align-items: center; gap: 12px; }
.row { min-width: 0; text-align: left; min-height: 52px; }
.row bdi { flex: 1; min-width: 0; }
.identity.compact { font-size: 14px; font-weight: 500; margin-bottom: 8px; }
.face {
  display: grid; place-items: center; width: 38px; height: 38px; flex: none;
  border-radius: 50%; overflow: hidden; background: #d7e9df; color: #315d49; font-weight: 600;
}
h1 .face { width: 56px; height: 56px; }
.face img { width: 100%; height: 100%; object-fit: cover; }
form { margin-top: 6px; }
label { font-weight: 500; }
input { font-weight: 400; width: 100%; margin-top: 6px; }
.code { font-variant-numeric: tabular-nums; font-size: 17px; }
.photo, .actions { gap: 8px; flex-wrap: wrap; }
.actions { margin-top: 12px; justify-content: flex-end; }
`;
