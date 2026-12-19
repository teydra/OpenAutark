// The real close request of resources/computer/windows-programs.ps1 on a Windows PC (19.12.2026): a program counts as closed only
// when it ended, not when it hides its window beside the clock. Two small programs of this test take the place of a real one;
// their windows lie outside the screen and never take the focus, and each ends by itself after a minute.
// Owns: these assertions only. Nothing else on the PC is asked to close.

import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test, type TestContext } from 'node:test';

const SCRIPT = path.resolve(import.meta.dirname, '../../../resources/computer/windows-programs.ps1');
const POWERSHELL = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

const windowOf = (hides: boolean): string => `
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
public class Quiet : System.Windows.Forms.Form {
  public bool Hides;
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override System.Windows.Forms.CreateParams CreateParams { get { var made = base.CreateParams; made.ExStyle |= 0x08000080; return made; } }
  protected override void OnFormClosing(System.Windows.Forms.FormClosingEventArgs e) { if (Hides) { e.Cancel = true; Hide(); } base.OnFormClosing(e); }
}
'@
$form = New-Object Quiet
$form.Hides = $${hides}
$form.Text = 'Autark test window'
$form.ShowInTaskbar = $false
$form.StartPosition = 'Manual'
$form.SetBounds(-30000, -30000, 200, 100)
$form.add_Shown({ [Console]::Out.WriteLine($form.Handle.ToInt64()); [Console]::Out.Flush() })
$end = New-Object System.Windows.Forms.Timer
$end.Interval = 60000
$end.add_Tick({ [Environment]::Exit(0) })
$end.Start()
[System.Windows.Forms.Application]::Run($form)
`;

/** Starts a program with one window and gives its process and window. */
async function program(t: TestContext, hides: boolean) {
  const child = spawn('powershell.exe', [...POWERSHELL, '-STA', '-EncodedCommand', Buffer.from(windowOf(hides), 'utf16le').toString('base64')], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => { child.kill(); });
  for await (const line of createInterface({ input: child.stdout })) if (/^\d+$/.test(line.trim())) return { child, hwnd: Number(line) };
  throw new Error('the test window did not open');
}

async function close({ child, hwnd }: Awaited<ReturnType<typeof program>>): Promise<{ result?: string; message?: string }> {
  const request = Buffer.from(JSON.stringify({ close: [hwnd], pids: [child.pid], idleMs: 0 })).toString('base64');
  const asked = spawn('powershell.exe', [...POWERSHELL, '-File', SCRIPT, '-Request', request], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  for await (const chunk of asked.stdout) out += String(chunk);
  return JSON.parse(out) as { result?: string; message?: string };
}

test('Windows, real processes: closed means the program ended; one that only hides its window is told as hidden', { skip: process.platform !== 'win32', timeout: 120_000 }, async (t) => {
  const [ends, hides] = await Promise.all([program(t, false), program(t, true)]);
  const [ended, hidden] = await Promise.all([close(ends), close(hides)]);
  if (ended.result === 'error') return t.skip(`this PC does not say what is in use: ${ended.message}`); // e.g. one without a sound service
  assert.deepEqual([ended, hidden], [{ result: 'closed' }, { result: 'hidden' }]);
  assert.deepEqual([ends.child.exitCode, hides.child.exitCode], [0, null]);
  // A window that is gone before the ask: the program it belonged to tells closed from hidden by whether it still runs.
  const [gone, stays] = await Promise.all([close({ child: ends.child, hwnd: ends.hwnd }), close({ child: hides.child, hwnd: ends.hwnd })]);
  assert.deepEqual([gone, stays], [{ result: 'closed' }, { result: 'hidden' }]);
  assert.equal(hides.child.exitCode, null);
});
