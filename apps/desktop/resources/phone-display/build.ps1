# Builds autark-display.jar next to this script from the .java files: javac (JDK 17) and d8 (Android build tools 36.0.0)
# against the Android 16 SDK (platform 36). The same source gives the same bytes. Every SHA-256 goes
# into build.sha256, and test/unit/phone/second-screen.test.ts compares them: a changed source without a new jar fails there.
#   $env:ANDROID_HOME and $env:JAVA_HOME set, then: pwsh -File resources\phone-display\build.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$platform = Join-Path $env:ANDROID_HOME 'platforms/android-36/android.jar'
$d8 = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0/lib/d8.jar'
foreach ($file in $platform, $d8) { if (-not (Test-Path $file)) { throw "$file is missing (sdkmanager `"platforms;android-36`" `"build-tools;36.0.0`")" } }

$names = 'PhoneDisplay.java', 'DeviceDisplay.java', 'PromptInput.java'
$sources = $names | ForEach-Object { Join-Path $here $_ }
$obj = Join-Path ([IO.Path]::GetTempPath()) ('autark-display-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force (Join-Path $obj 'classes'), (Join-Path $obj 'dex') | Out-Null
try {
  & (Join-Path $env:JAVA_HOME 'bin/javac') --release 11 -g:none -encoding UTF-8 -nowarn -Xlint:-options -cp $platform -d (Join-Path $obj 'classes') $sources
  if ($LASTEXITCODE -ne 0) { throw "javac failed with exit code $LASTEXITCODE" }
  $classes = Get-ChildItem -Recurse (Join-Path $obj 'classes') -Filter *.class | Sort-Object FullName | ForEach-Object FullName
  & (Join-Path $env:JAVA_HOME 'bin/java') -cp $d8 com.android.tools.r8.D8 --release --min-api 33 --lib $platform --output (Join-Path $obj 'dex') $classes
  if ($LASTEXITCODE -ne 0) { throw "d8 failed with exit code $LASTEXITCODE" }
  # app_process reads a zip with a classes.dex; its time stamp is fixed, so that the jar only changes with the code.
  Add-Type -AssemblyName System.IO.Compression
  $out = Join-Path $here 'autark-display.jar'
  $stream = [IO.File]::Create($out)
  $zip = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create)
  $entry = $zip.CreateEntry('classes.dex', [IO.Compression.CompressionLevel]::NoCompression)
  $entry.LastWriteTime = [DateTimeOffset]::new(2026, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
  $bytes = [IO.File]::ReadAllBytes((Join-Path $obj 'dex/classes.dex'))
  $to = $entry.Open(); $to.Write($bytes, 0, $bytes.Length); $to.Dispose(); $zip.Dispose(); $stream.Dispose()
} finally { Remove-Item -Recurse -Force $obj }
$sha = [Security.Cryptography.SHA256]::Create()
$hex = { param($b) -join ($sha.ComputeHash($b) | ForEach-Object { $_.ToString('x2') }) }
$sums = "{0}  autark-display.jar`n" -f (& $hex ([IO.File]::ReadAllBytes((Join-Path $here 'autark-display.jar'))))
# Line ends do not count: git may check the source out with either.
foreach ($name in $names) {
  $text = [IO.File]::ReadAllText((Join-Path $here $name)).Replace("`r`n", "`n")
  $sums += "{0}  {1}`n" -f (& $hex ([Text.Encoding]::UTF8.GetBytes($text))), $name
}
[IO.File]::WriteAllText((Join-Path $here 'build.sha256'), $sums)
$sums
