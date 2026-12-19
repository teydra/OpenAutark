# Which programs on a Windows PC stand unused, and the normal close request to one (19.12.2026; runtime/computer/programs.ts).
# One short-lived Windows PowerShell 5.1 process per look, not the shared helper: it is asked only when memory is short or an
# agent asks, and an installed desktop broker of an older version needs no update for it.
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File windows-programs.ps1 -Request <base64 JSON>
# - {} looks: {"idleMs":n,"front":pid,"windows":[{"hwnd","pid","title","enabled"}],"sound":[pid,…]|null,"cpu":[{"pid","ms"},…]}
#   windows: visible ones with a title and no owner; enabled false = a dialog of its own holds it. sound: programs that play
#   or record now, null when Windows did not say. cpu: processor time each process of this session took in SampleMs; one
#   that may not be read (it runs as administrator) is missing.
# - {"close":[hwnd,…],"pids":[pid,…],"idleMs":n} looks once more and then asks these windows to close, as their own X does:
#   {"result":"used"} nothing was asked – somebody used the PC, or the program is in front, plays sound or shows a dialog;
#   {"result":"closed"} the windows are gone and the processes that held them ended; {"result":"hidden"} the windows are gone,
#   the program runs on without one, e.g. beside the clock; {"result":"open"} one stayed, it may ask something.
# It writes one JSON line (ASCII) and exits; a failure is {"result":"error","message":"…"}.
# Never: ends a process, sends keys or clicks, or brings a window to the front.

param([string]$Request = '')

$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AutarkPrograms
{
    public class Win { public long hwnd; public int pid; public string title; public bool enabled; }
    public class Cpu { public int pid; public long ms; }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] public class DeviceEnumerator { }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow, int states, out IDeviceCollection devices); }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IDeviceCollection { [PreserveSig] int GetCount(out int count); [PreserveSig] int Item(int index, out IDevice device); }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IDevice { [PreserveSig] int Activate(ref Guid id, int context, IntPtr options, [MarshalAs(UnmanagedType.IUnknown)] out object found); }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ISessionManager { int GetAudioSessionControl(); int GetSimpleAudioVolume(); [PreserveSig] int GetSessionEnumerator(out ISessionEnumerator sessions); }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ISessionEnumerator { [PreserveSig] int GetCount(out int count); [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session); }

    // IAudioSessionControl2: only GetState and GetProcessId are called, the others keep their place in the table.
    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface ISession
    {
        [PreserveSig] int GetState(out int state);
        int GetDisplayName(); int SetDisplayName(); int GetIconPath(); int SetIconPath(); int GetGroupingParam(); int SetGroupingParam();
        int RegisterAudioSessionNotification(); int UnregisterAudioSessionNotification(); int GetSessionIdentifier(); int GetSessionInstanceIdentifier();
        [PreserveSig] int GetProcessId(out int pid);
    }

    public static class Programs
    {
        public const int SampleMs = 2000;
        const uint WM_CLOSE = 0x0010;
        const uint GW_OWNER = 4;
        delegate bool EnumProc(IntPtr hwnd, IntPtr data);
        [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size; public uint Time; }
        [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
        [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
        [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint which);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
        [DllImport("user32.dll", SetLastError = true)] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll", SetLastError = true)] static extern bool GetLastInputInfo(ref LastInput info);

        public static long Idle()
        {
            LastInput info = new LastInput();
            info.Size = (uint)Marshal.SizeOf(typeof(LastInput));
            if (!GetLastInputInfo(ref info)) throw new InvalidOperationException("The last input could not be read.");
            return (long)unchecked((uint)Environment.TickCount - info.Time);
        }

        public static int PidOf(IntPtr hwnd) { int pid; GetWindowThreadProcessId(hwnd, out pid); return pid; }
        public static int Front() { IntPtr hwnd = GetForegroundWindow(); return hwnd == IntPtr.Zero ? 0 : PidOf(hwnd); }

        public static List<Win> Windows()
        {
            List<Win> found = new List<Win>();
            EnumWindows(delegate(IntPtr hwnd, IntPtr data)
            {
                if (!IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return true;
                StringBuilder title = new StringBuilder(301);
                if (GetWindowText(hwnd, title, title.Capacity) == 0) return true;
                Win one = new Win();
                one.hwnd = hwnd.ToInt64(); one.pid = PidOf(hwnd); one.title = title.ToString(); one.enabled = IsWindowEnabled(hwnd);
                found.Add(one);
                return true;
            }, IntPtr.Zero);
            return found;
        }

        static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }

        /// The processes with an active sound session on any active speaker or microphone.
        public static List<int> Sound()
        {
            List<int> pids = new List<int>();
            IDeviceCollection devices; int count;
            Check(((IDeviceEnumerator)new DeviceEnumerator()).EnumAudioEndpoints(2, 1, out devices));
            Check(devices.GetCount(out count));
            for (int i = 0; i < count; i++)
            {
                IDevice device; object made; ISessionEnumerator sessions; int many;
                Check(devices.Item(i, out device));
                Guid id = typeof(ISessionManager).GUID;
                Check(device.Activate(ref id, 23, IntPtr.Zero, out made));
                Check(((ISessionManager)made).GetSessionEnumerator(out sessions));
                Check(sessions.GetCount(out many));
                for (int j = 0; j < many; j++)
                {
                    object one; int state; int pid;
                    Check(sessions.GetSession(j, out one));
                    ISession session = (ISession)one;
                    Check(session.GetState(out state));
                    if (state != 1) continue;
                    Check(session.GetProcessId(out pid));
                    if (pid != 0 && !pids.Contains(pid)) pids.Add(pid);
                }
            }
            return pids;
        }

        static Dictionary<int, double> Times()
        {
            Dictionary<int, double> times = new Dictionary<int, double>();
            int session = Process.GetCurrentProcess().SessionId;
            foreach (Process one in Process.GetProcesses())
            {
                using (one)
                {
                    try { if (one.SessionId == session) times[one.Id] = one.TotalProcessorTime.TotalMilliseconds; }
                    catch (Exception) { } // ended meanwhile, or not ours to read: it stays missing
                }
            }
            return times;
        }

        public static List<Cpu> Busy()
        {
            Dictionary<int, double> before = Times();
            Thread.Sleep(SampleMs);
            List<Cpu> found = new List<Cpu>();
            foreach (KeyValuePair<int, double> now in Times())
            {
                double then;
                Cpu one = new Cpu();
                one.pid = now.Key; one.ms = (long)(now.Value - (before.TryGetValue(now.Key, out then) ? then : 0));
                found.Add(one);
            }
            return found;
        }

        static bool Runs(int pid)
        {
            try { using (Process one = Process.GetProcessById(pid)) return !one.HasExited; }
            catch (ArgumentException) { return false; } // it ended
            catch (System.ComponentModel.Win32Exception) { return true; } // it is there, but not ours to read
        }

        public static string Close(long[] windows, int[] pids, long idleMs)
        {
            List<int> own = new List<int>(pids);
            List<int> asked = new List<int>();
            if (windows.Length == 0 || Idle() < idleMs || own.Contains(Front())) return "used";
            foreach (int pid in Sound()) if (own.Contains(pid)) return "used";
            foreach (long hwnd in windows)
            {
                IntPtr window = new IntPtr(hwnd);
                if (!IsWindow(window)) continue;
                int pid = PidOf(window);
                if (!own.Contains(pid) || !IsWindowEnabled(window)) return "used";
                if (!asked.Contains(pid)) asked.Add(pid);
            }
            // Its windows went before the ask, e.g. beside the clock: whether one of its processes runs tells which.
            if (asked.Count == 0) return own.Exists(Runs) ? "hidden" : "closed";
            foreach (long hwnd in windows) PostMessage(new IntPtr(hwnd), WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            bool left = true;
            for (int waited = 0; waited < 15000; waited += 250)
            {
                left = false;
                foreach (long hwnd in windows) if (IsWindow(new IntPtr(hwnd)) && IsWindowVisible(new IntPtr(hwnd))) left = true;
                if (!left && !asked.Exists(Runs)) return "closed";
                Thread.Sleep(250);
            }
            return left ? "open" : "hidden";
        }
    }
}
'@

try {
  $req = if ($Request) { ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Request))) } else { $null }
  Add-Type -TypeDefinition $source -Language CSharp
  if ($req -and $req.close) {
    $answer = @{ result = [AutarkPrograms.Programs]::Close([long[]]@($req.close), [int[]]@($req.pids), [long]$req.idleMs) }
  } else {
    $sound = $null
    try { $sound = @([AutarkPrograms.Programs]::Sound()) } catch { $sound = $null }
    $answer = @{
      idleMs = [AutarkPrograms.Programs]::Idle(); front = [AutarkPrograms.Programs]::Front(); sound = $sound
      windows = @([AutarkPrograms.Programs]::Windows()); cpu = @([AutarkPrograms.Programs]::Busy())
    }
  }
} catch {
  $answer = @{ result = 'error'; message = [string]$_.Exception.Message }
}
$json = ConvertTo-Json -InputObject $answer -Compress -Depth 4
$json = [regex]::Replace($json, '[^\x20-\x7e]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
[Console]::Out.WriteLine($json)
[Console]::Out.Flush()
