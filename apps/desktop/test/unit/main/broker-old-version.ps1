# Owns: isolated tests of install.ps1's Remove-OldVersion (0.3.29: an update left the previous version's folder in the
# store). Never: touches the real store, a service or anything outside its own temp folder – $store points there.
$ErrorActionPreference = 'Stop'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $PWD 'resources/broker/install.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
$fn = $ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Remove-OldVersion' }, $false)
if (-not $fn) { throw 'Remove-OldVersion is missing' }
Invoke-Expression $fn.Extent.Text
function Expect($Actual, $Wanted, [string]$What) { if ($Actual -cne $Wanted) { throw "$What`: expected <$Wanted>, got <$Actual>" } }

$name = 'AutarkDesktopBroker'
$root = Join-Path ([IO.Path]::GetTempPath()) ('autark broker store ' + [guid]::NewGuid().ToString('N'))
$store = Join-Path $root $name
$oldHash = 'A' * 64; $newHash = 'B' * 64
function Version([string]$Hash, [string[]]$Files = @("$name.exe"), [string[]]$Folders = @()) {
  $dir = Join-Path $store $Hash
  $null = New-Item -ItemType Directory -Path $dir -Force
  foreach ($file in $Files) { Set-Content -LiteralPath (Join-Path $dir $file) -Value 'invented broker bytes' }
  foreach ($folder in $Folders) { $null = New-Item -ItemType Directory -Path (Join-Path $dir $folder) }
  return $dir
}
try {
  # (a) The usual update: the old folder holds only the old image – it goes, the new one stays whole.
  $old = Version $oldHash; $new = Version $newHash
  Expect (Remove-OldVersion (Join-Path $old "$name.exe") $new) $true 'old folder removed'
  Expect (Test-Path -LiteralPath $old) $false 'old folder gone'
  Expect (Test-Path -LiteralPath (Join-Path $new "$name.exe")) $true 'new image untouched'
  Write-Output 'PASS: the previous version folder goes after the update'

  # (b) The folder the new broker runs from is never removed, also when named as the old one.
  Expect (Remove-OldVersion (Join-Path $new "$name.exe") $new) $false 'new folder kept'
  Expect (Test-Path -LiteralPath (Join-Path $new "$name.exe")) $true 'new image still there'
  # (c) Anything beside the image, a subfolder, or a path outside the store: nothing is removed.
  $extra = Version $oldHash @("$name.exe", 'notes.txt')
  Expect (Remove-OldVersion (Join-Path $extra "$name.exe") $new) $false 'extra file: kept'
  Expect (@(Get-ChildItem -LiteralPath $extra).Count) 2 'extra file: both files stay'
  Remove-Item -LiteralPath (Join-Path $extra 'notes.txt'), (Join-Path $extra "$name.exe") -Force; Remove-Item -LiteralPath $extra -Force
  $nested = Version $oldHash @("$name.exe") @('inner')
  Expect (Remove-OldVersion (Join-Path $nested "$name.exe") $new) $false 'subfolder: kept'
  Expect (Test-Path -LiteralPath (Join-Path $nested "$name.exe")) $true 'subfolder: image stays'
  $outside = Join-Path $root ('C' * 64); $null = New-Item -ItemType Directory -Path $outside
  Set-Content -LiteralPath (Join-Path $outside "$name.exe") -Value 'invented'
  Expect (Remove-OldVersion (Join-Path $outside "$name.exe") $new) $false 'outside the store: kept'
  Expect (Test-Path -LiteralPath (Join-Path $outside "$name.exe")) $true 'outside the store: file stays'
  Expect (Remove-OldVersion (Join-Path $store "short\$name.exe") $new) $false 'not a version folder: kept'
  Write-Output 'PASS: the new folder and anything unexpected stay'
} finally {
  # Test cleanup of its own temp folder only (invented files).
  if (Test-Path -LiteralPath $root) { Get-ChildItem -LiteralPath $root -Recurse -Force | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }; Remove-Item -LiteralPath $root -Force }
}
