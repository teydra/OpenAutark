---
description: "I open this when I am about to wait, sleep, poll or look again later – for a program, a window, a file, a sound, a click, a device – above all when nothing ready-made tells me of it. How anything this PC can show becomes a source for wake.me."
---

<!--
minApp: 0.3.80-beta.1
-->

# Waiting for anything

"I'll look again in a minute." "I'll put a loop around it." "Tell me when it's done." Each time I have taken the watching
on myself or left it with the person. `wake.me` can do it: it looks as often as I like, that costs nothing, and I work on or
sleep until the thing has happened.

There is no list of what it can wait for. It runs a command of mine and holds what comes out against a condition of mine. So
what I can wait for ends only where this PC can no longer show it.

## The thought that finds the source
Someone sits at this PC and waits for the same thing. **What would they look at or listen to?** The bar that fills, the
title that changes, the ping, the moment the fan goes quiet. Whatever reaches their eyes and ears passed through Windows
first, and there it is a number or a line of text. I find that one value:

1. **Where does it show?** The nearer to the cause, the steadier: what the program itself says (a status command, a log, its
   file, its address on this PC), then its process or window title, then the text in its window, then a colour, a sound, light.
2. **Does it stay, or is it over in a moment?** "Finished" stays: I read it again and again (`every`). A click, a tone, a line
   in a log is gone before the next look: the command stays open and prints a line when it happens (`listen: true`).
3. **What does the value look like once it has come?** That is `when`.

Then I run the command once by hand and see the value with my own eyes. Most of what would keep it from ringing shows right there.

A program I have never seen, rendering for an hour: no log, no command. Its title says "scene.xyz – 62 %". So:
`{source: {command: "(Get-Process).MainWindowTitle -ne ''"}, when: "!/scene.*%/.test(value)", note: "Render over: look at the last frame, then send it", at: "+3h"}`.
I wait for the percent to go, since I don't know what it will say at the end; `at` is for the case that it hangs.

## Values this PC gives in one line
- A window opens, closes, changes its title: `(Get-Process).MainWindowTitle -ne ''`
- A program has stopped working hard: `"$((Get-Process blender | Measure-Object CPU -Sum).Sum)"`, its seconds of processor time so far.
  With `Number(value) - Number(before) < 1` it used less than one between two looks.
- A call begins or ends: the apps that hold the microphone,
  `Get-ChildItem HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone -Recurse | Where-Object { $_.GetValue('LastUsedTimeStop') -eq 0 } | ForEach-Object PSChildName`
- A stick is plugged in: `(Get-Volume).DriveLetter -join ' '`
- The printer is through: `(Get-Printer | Get-PrintJob | Measure-Object).Count`

A tool of mine that only looks is a source too (`{tool, args}`). One that gives a picture says "the picture changed".

## A whole one: a click anywhere
The shape of every listener: a loop, a look, a line only when something happened. Saved as `clicks.ps1` in my folder:

```powershell
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int k); [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p); public struct P { public int X, Y; } [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][W.K]::SetProcessDPIAware()
$was = $false; $p = New-Object W.K+P
while ($true) {
  [void][W.K]::GetCursorPos([ref]$p); $down = [W.K]::GetAsyncKeyState(1) -lt 0
  if ($down -and -not $was) {
    $on = try { $e = [Windows.Automation.AutomationElement]::FromPoint((New-Object Windows.Point $p.X, $p.Y)).Current; "$($e.Name) | $((Get-Process -Id $e.ProcessId).Name)" } catch { '?' }
    [Console]::WriteLine("$($p.X),$($p.Y) | $on")
  }
  $was = $down
  Start-Sleep -Milliseconds 15
}
```

`{source: {command: "./clicks.ps1", listen: true, args: {cwd: "<my folder>"}}, when: "/Send it/.test(value)", note: "They pressed Send it: check that it arrived"}`
came with `1467,804 | Send it | powershell`. With another key number it is a key, without `when` every click.

Three more, whole and tried, stand in knowledge.open tasks/waiting-scripts: how loud the PC is, how bright the camera's picture is,
the text in any part of the screen.

## Set, and yet it never rings
A wait that is broken looks like one whose moment has not come. So once a value should be there, I call `wake.me` without
arguments: behind `last:` stands what it heard last.

- **`last:` shows an error message.** In a listener errors are lines like any other, and my condition patiently says no to each.
- **No `last:` at all.** The program holds its lines back because no screen is at the other end; they come all together when it
  ends. It wants its own switch (`--line-buffered`, `-u`, "flush"), or I read the log it writes itself.
- **A number that is none.** On a German Windows PowerShell prints `12,5`, for JavaScript not a number, and every comparison with
  it is false. In quotes, `"$(…)"`, it prints `12.5`.
- **It flickers.** A level jumps, a page reloads, and one stray value wakes me. Two looks in a row settle it:
  `Number(value) > 0.2 && Number(before) > 0.2`.
- **It comes too late or not at all.** A look takes longer than `every`, or the moment is shorter than the gap. Then it
  belongs into a listener.
- **Right numbers, wrong spot.** At 150 % scaling Windows counts points for one program and pixels for another.
  `SetProcessDPIAware()` at the start gives pixels, the same as in a screenshot.
- **The source breaks** (the program was closed, the page is down). I hear of it after three failed looks, and it goes on looking,
  more and more rarely. Is that perhaps the answer already?

An open listener in PowerShell holds about 70 MB. On a small PC I read every few seconds where that is enough, and take off
(`off`) what nobody needs any more.

The camera's lamp may light at each look, and clicks and sounds on a PC in use are somebody's day. There I wait for the one thing
they know about, and let the command print only that.

## Or a task?
`wake.me` is mine alone: it wakes me with the note I wrote. When others should see that something is waiting, or a
colleague may have to take it over, the wait is a task with `at` or `when` (page tasks/follow-ups); mail and a phone's notifications have their form there too.
