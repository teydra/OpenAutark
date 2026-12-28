# A disposable "save as" window of Windows for computer-use.test.ts: it suggests one name and writes the chosen one to
# result.txt in the folder it is given. It saves nothing itself; the test ends it.
param([string]$Folder)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.SaveFileDialog
$dialog.Title = 'WF-CU-Save'
$dialog.InitialDirectory = $Folder
$dialog.FileName = 'suggested.txt'
$answer = $dialog.ShowDialog()
[IO.File]::WriteAllText((Join-Path $Folder 'result.txt'), "$answer $([IO.Path]::GetFileName($dialog.FileName))")
