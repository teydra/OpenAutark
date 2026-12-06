# Disposable PIN pad for the input-secrets live check (test/live/input-secrets.test.ts; closes itself after 3 minutes).
# Keys 1-9 in 3x3 and 0 below 8; the code is 2580. Four keys in: the right code hides the pad and shows "Sign out"
# (the window moved on), a wrong one shows "Wrong" and stays. -Shuffle puts the digits in another order (the layout
# stays). The title says what happened: WF-PIN-Check, WF-PIN-Unlocked, WF-PIN-Wrong.
param([switch]$Shuffle)
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = 'WF-PIN-Check'; $form.Width = 420; $form.Height = 560; $form.StartPosition = 'CenterScreen'; $form.TopMost = $true
$form.FormBorderStyle = 'FixedSingle'; $form.MaximizeBox = $false
$digits = @('1', '2', '3', '4', '5', '6', '7', '8', '9', '0')
if ($Shuffle) { $digits = @('7', '3', '9', '1', '0', '5', '2', '8', '4', '6') }
$script:entry = ''
$keys = @()
for ($i = 0; $i -lt 10; $i++) {
  $col = if ($i -lt 9) { $i % 3 } else { 1 }
  $row = if ($i -lt 9) { [Math]::Floor($i / 3) } else { 3 }
  $key = New-Object System.Windows.Forms.Button
  $key.Text = $digits[$i]; $key.AccessibleName = $digits[$i]; $key.Name = 'key'
  $key.Left = 40 + $col * 110; $key.Top = 40 + $row * 100; $key.Width = 90; $key.Height = 80
  $key.Font = New-Object System.Drawing.Font('Segoe UI', 20)
  $key.Add_Click({
    param($sender)
    $script:entry += $sender.Text
    if ($script:entry.Length -lt 4) { return }
    if ($script:entry -eq '2580') {
      foreach ($k in $keys) { $k.Visible = $false }
      $out.Visible = $true; $form.Text = 'WF-PIN-Unlocked'
    } else { $form.Text = 'WF-PIN-Wrong' }
    $script:entry = ''
  })
  $keys += $key
}
$out = New-Object System.Windows.Forms.Button; $out.Text = 'Sign out'; $out.AccessibleName = 'Sign out'; $out.Left = 40; $out.Top = 40; $out.Width = 140; $out.Height = 40; $out.Visible = $false
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 180000; $timer.Add_Tick({ $form.Close() }); $timer.Start()
$form.Controls.AddRange($keys + @($out))
[void]$form.ShowDialog()
