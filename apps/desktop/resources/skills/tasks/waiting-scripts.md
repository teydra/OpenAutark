---
description: "I open this when wake.me should hear how loud this PC is, see how bright it is before the camera, or read text or a colour in any part of the screen – whole scripts for Windows that ran, to take as they are or to build my own from."
---

<!--
minApp: 0.3.80-beta.1
-->

# Three sources for wake.me, whole

What they share: page tasks/waiting. Each needs only what Windows brings. I save one in my folder, run it once by hand, then
set it with `args: {cwd: "<my folder>"}`.

PowerShell 7 no longer reaches Windows' own camera and text recognition; the older `powershell.exe` on every Windows does. That
is why two of them start through it.

## How loud the PC is
One line a second: the loudest moment of what it plays, 0 to 1. No microphone is opened.

```powershell
Add-Type @'
using System; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Devices {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevices { int skip(); [PreserveSig] int GetDefault(int flow, int role, out IDevice d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice { [PreserveSig] int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMeter { [PreserveSig] int Peak(out float v); }
public static class Sound { static IMeter m;
  public static float Peak() { if (m == null) { IDevice d; object o; var id = typeof(IMeter).GUID; ((IDevices)new Devices()).GetDefault(0, 1, out d); d.Activate(ref id, 23, IntPtr.Zero, out o); m = (IMeter)o; } float v; m.Peak(out v); return v; } }
'@
while ($true) {
  $top = 0; foreach ($i in 1..20) { $top = [Math]::Max($top, [Sound]::Peak()); Start-Sleep -Milliseconds 50 }
  [Console]::WriteLine($top.ToString('0.000', [cultureinfo]::InvariantCulture))
}
```

- It plays: `{source: {command: "./sound.ps1", listen: true}, when: "Number(value) > 0.02 && Number(before) > 0.02"}`
- It has gone quiet: the same with `<`, but then two quiet seconds in a song count too. For a longer silence the loop itself
  counts the quiet seconds and prints that number.

## How bright it is before the camera
One photo, kept only in memory; out comes a number from 0 (black) to 100. A look takes three to four seconds and the lamp may
light; while another program holds the camera it may fail.

```powershell
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime, System.Drawing
$null = [Windows.Media.Capture.MediaCapture, Windows.Media.Capture, ContentType = WindowsRuntime], [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime], [Windows.Media.MediaProperties.ImageEncodingProperties, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
$act = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.ToString() -eq 'System.Threading.Tasks.Task AsTask(Windows.Foundation.IAsyncAction)' }
function Wait-It($a) { $act.Invoke($null, @($a)).Wait() }
$cam = New-Object Windows.Media.Capture.MediaCapture
try {
  $how = New-Object Windows.Media.Capture.MediaCaptureInitializationSettings
  $how.StreamingCaptureMode = 'Video'
  Wait-It $cam.InitializeAsync($how)
  $s = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  Wait-It $cam.CapturePhotoToStreamAsync([Windows.Media.MediaProperties.ImageEncodingProperties]::CreateJpeg(), $s)
  $s.Seek(0)
  $photo = New-Object Drawing.Bitmap ([IO.WindowsRuntimeStreamExtensions]::AsStream($s))
} finally { $cam.Dispose() }
$tiny = New-Object Drawing.Bitmap $photo, 16, 9
$sum = 0; foreach ($x in 0..15) { foreach ($y in 0..8) { $sum += $tiny.GetPixel($x, $y).GetBrightness() } }
[Math]::Round(100 * $sum / 144)
```

- Somebody turned the light on: `{source: {command: "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./camera.ps1"}, every: "1m", when: "Number(value) > 30"}`.
  A dim room gave 8. Where the line lies for this room, two photos tell.

## The text in any part of the screen
For a window that gives nothing away otherwise. X, Y, width and height in pixels, as in a screenshot; the window has to stay
where it is, with nothing in front of it.

```powershell
param([int]$X, [int]$Y, [int]$W, [int]$H)
$ErrorActionPreference = 'Stop'
[void](Add-Type -Name D -Namespace W -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();')::SetProcessDPIAware()
Add-Type -AssemblyName System.Runtime.WindowsRuntime, System.Drawing
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime], [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$of = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' }
function Get-It($a, [type]$t) { $r = $of.MakeGenericMethod($t).Invoke($null, @($a)); $r.Wait(); $r.Result }
$shot = New-Object Drawing.Bitmap $W, $H
[Drawing.Graphics]::FromImage($shot).CopyFromScreen($X, $Y, 0, 0, $shot.Size)
$m = New-Object IO.MemoryStream; $shot.Save($m, 'Bmp')
$d = Get-It ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($m))) ([Windows.Graphics.Imaging.BitmapDecoder])
$b = Get-It ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
(Get-It ([Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages().RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])).Text
```

- The export is through: `{source: {command: "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./read-screen.ps1 1350 660 490 100"}, every: "10s", when: "/finished/i.test(value)"}`
- Single letters get misread. I wait for a short word, not for a sentence.
- Only the colour: in place of everything after `CopyFromScreen`, `"$($shot.GetPixel(0, 0).Name)"` prints it, such as `ffececec`.
