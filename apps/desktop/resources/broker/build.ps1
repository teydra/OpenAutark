# Builds AutarkDesktopBroker.exe next to this script with the csc.exe of .NET Framework 4.x (no SDK).
# The computer-use part is cut out of ../computer/windows-helper.ps1 (between "$source = @'" and "'@"), so the
# broker and the PowerShell helper answer every op from one source. Same inputs give the same exe behaviour; the
# script prints the SHA-256 of the inputs and of the exe. B-080: the exe ships unpacked (package.json asarUnpack) and the
# service runs it from here (install.ps1 beside it), so every app update brings the new broker along.
#   powershell -NoProfile -ExecutionPolicy Bypass -File resources\broker\build.ps1
# 29.12.2026: -ProductVersion writes product name and version into both exes; SignPath signs only files that name them.
# Without it the bytes stay as they were: a new hash would make Windows ask for administrator rights at the next update.
param([string]$ProductVersion = '')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $framework 'csc.exe'
if (-not (Test-Path $csc)) { throw "csc.exe of .NET Framework 4.x not found at $csc" }

$helper = Join-Path $here '..\computer\windows-helper.ps1'
$text = [IO.File]::ReadAllText($helper)
$start = $text.IndexOf("`$source = @'")
$end = $text.IndexOf("`n'@", $start)
if ($start -lt 0 -or $end -lt 0) { throw 'The C# block of windows-helper.ps1 was not found.' }
$body = $text.Substring($start, $end - $start)
$body = $body.Substring($body.IndexOf("`n") + 1)

$obj = Join-Path ([IO.Path]::GetTempPath()) ('autark-broker-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force $obj | Out-Null
$helperCs = Join-Path $obj 'Helper.cs'
[IO.File]::WriteAllText($helperCs, $body, (New-Object Text.UTF8Encoding($false)))

$stamped = @{}
if ($ProductVersion) {
  if ($ProductVersion -notmatch '^(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?$') { throw "Expected a version like 1.2.3 or 1.2.3-beta.4, got: $ProductVersion" }
  $number = "$($Matches[1]).0"
  foreach ($title in 'Autark Desktop Broker', 'Autark Wake Helper') {
    $info = Join-Path $obj "$title.cs"
    $lines = @('using System.Reflection;', "[assembly: AssemblyTitle(`"$title`")]", '[assembly: AssemblyProduct("Autark")]',
      "[assembly: AssemblyFileVersion(`"$number`")]", "[assembly: AssemblyInformationalVersion(`"$ProductVersion`")]")
    [IO.File]::WriteAllLines($info, [string[]]$lines, (New-Object Text.UTF8Encoding($false)))
    $stamped[$title] = $info
  }
}

$out = Join-Path $here 'AutarkDesktopBroker.exe'
$wpf = Join-Path $framework 'WPF'
$references = @(
  (Join-Path $framework 'System.dll'), (Join-Path $framework 'System.Core.dll'), (Join-Path $framework 'System.Drawing.dll'),
  (Join-Path $framework 'System.ServiceProcess.dll'),
  (Join-Path $wpf 'UIAutomationClient.dll'), (Join-Path $wpf 'UIAutomationTypes.dll'), (Join-Path $wpf 'WindowsBase.dll')
) | ForEach-Object { "/reference:$_" }
$sources = @((Join-Path $here 'Broker.cs'), (Join-Path $here 'Worker.cs'), (Join-Path $here 'SignIn.cs'), (Join-Path $here 'Waker.cs'), (Join-Path $here 'ShellJob.cs'), $helperCs)
if ($ProductVersion) { $sources += $stamped['Autark Desktop Broker'] }

& $csc /nologo /target:exe /platform:anycpu /optimize+ /unsafe /warn:4 "/out:$out" $references $sources
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

# Keep the basename for older brokers, but never discover a legacy network helper left beside the broker.
$wakeDir = Join-Path $here 'schedule'
New-Item -ItemType Directory -Force $wakeDir | Out-Null
$wakeOut = Join-Path $wakeDir 'AutarkWakeHelper.exe'
$wakeSource = Join-Path $here 'WakeHelper.cs'
$wakeSources = @($wakeSource)
if ($ProductVersion) { $wakeSources += $stamped['Autark Wake Helper'] }
$wakeReferences = @('System.dll', 'System.Core.dll') | ForEach-Object { '/reference:' + (Join-Path $framework $_) }
& $csc /nologo /target:winexe /platform:anycpu /optimize+ /warn:4 "/out:$wakeOut" $wakeReferences $wakeSources
if ($LASTEXITCODE -ne 0) { throw "csc failed for AutarkWakeHelper.exe with exit code $LASTEXITCODE" }
Remove-Item -Recurse -Force $obj

# 17.12.2026 (0.3.66): this csc (C# 5) has no /deterministic: every build wrote its own PE time stamp, module id (MVID) and
# <PrivateImplementationDetails>{guid} name, so every app update shipped a broker with a new hash and Windows asked for
# administrator rights again (Stanislaus: "Jedes Mal beim Update ... den Desktop-Broker wieder akzeptieren"). These three
# are set to fixed values: the same sources give the same bytes, and the broker is only updated when its code changed.
function Set-Reproducible([string]$file) {
  $b = [IO.File]::ReadAllBytes($file)
  $pe = [BitConverter]::ToInt32($b, 0x3c)
  [Array]::Clear($b, $pe + 8, 4)                                   # COFF TimeDateStamp
  $opt = $pe + 24; $sections = $opt + [BitConverter]::ToUInt16($b, $pe + 20); $count = [BitConverter]::ToUInt16($b, $pe + 6)
  $magic = [BitConverter]::ToUInt16($b, $opt); $dirs = $opt + $(if ($magic -eq 0x20b) { 112 } else { 96 })
  $offset = { param($rva) for ($s = 0; $s -lt $count; $s++) { $h = $sections + 40 * $s; $va = [BitConverter]::ToInt32($b, $h + 12)
      if ($rva -ge $va -and $rva -lt $va + [BitConverter]::ToInt32($b, $h + 8)) { return $rva - $va + [BitConverter]::ToInt32($b, $h + 20) } }
    throw 'RVA outside every section' }
  $cli = & $offset ([BitConverter]::ToInt32($b, $dirs + 14 * 8))
  $root = & $offset ([BitConverter]::ToInt32($b, $cli + 8))
  $at = $root + 16 + [BitConverter]::ToInt32($b, $root + 12) + 2
  $streams = [BitConverter]::ToUInt16($b, $at); $at += 2
  for ($i = 0; $i -lt $streams; $i++) {
    $start = $root + [BitConverter]::ToInt32($b, $at); $at += 8; $name = ''
    while ($b[$at] -ne 0) { $name += [char]$b[$at]; $at++ }
    $at = ($at + 4) -band -bnot 3
    if ($name -eq '#GUID') { [Array]::Clear($b, $start, 16) }      # the MVID (Module row 1)
  }
  $ascii = [Text.Encoding]::ASCII
  $mark = $ascii.GetBytes('<PrivateImplementationDetails>{')
  $at = $ascii.GetString($b).IndexOf($ascii.GetString($mark))
  if ($at -ge 0) { $zero = $ascii.GetBytes('00000000-0000-0000-0000-000000000000'); [Array]::Copy($zero, 0, $b, $at + $mark.Length, $zero.Length) }
  [IO.File]::WriteAllBytes($file, $b)
}
Set-Reproducible $out
Set-Reproducible $wakeOut

foreach ($file in @($helper, (Join-Path $here 'Broker.cs'), (Join-Path $here 'Worker.cs'), (Join-Path $here 'SignIn.cs'), (Join-Path $here 'Waker.cs'), (Join-Path $here 'ShellJob.cs'), $out, $wakeSource, $wakeOut)) {
  '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 $file).Hash.ToLowerInvariant(), (Split-Path -Leaf $file)
}
