# Input recording on a Windows PC (computer.record_input; owner 06.12.2026: "irgendwas zeichnen oder so, was ich nicht
# will, dass die KI das sieht"). One short-lived Windows PowerShell 5.1 process per recording, started by the runtime
# (runtime/computer/input-record.ts) – not the shared helper, whose other requests would time out behind a 60 s recording:
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File windows-record.ps1 -Request <base64 JSON>
# The request: {"seconds":60,"rect":[x,y,w,h],"german":true} (physical screen pixels of the window to record in; german: the
# Autark profile language is German – Windows' own display language never switches it, as on the phone).
# It shows a red frame around that window (click-through) and a red bar "Enter your code now in the window with the red frame –
# the AI sees none of it." with two buttons that carry their word, "✓ Done" and "✕ Cancel" (Stanislaus 08.12.2026 tapped ✕ on bare
# icons), and records the person's own left-button presses, moves and releases that start inside the
# window, with a low-level mouse hook. Every click still reaches the app as usual (the hook only watches). Input that
# programs inject (flag LLMHF_INJECTED) and clicks on the bar are not recorded.
# It writes one JSON line and exits: {"result":"done"|"cancelled"|"timeout","strokes":[{"t":ms,"d":ms,"p":[[x,y,ms],…]}]}
# – screen pixels; t since the first press, the point's ms since its own press. The check ends it, the x discards, the time limit too.
# Never: blocks or changes a click, records the keyboard, writes anything else to stdout, or keeps running after its answer.

param([string]$Request = '')

$ErrorActionPreference = 'Stop'

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace AutarkRecord
{
    public static class Native
    {
        public delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);
        [StructLayout(LayoutKind.Sequential)]
        public struct MSLL { public int X; public int Y; public uint Data; public uint Flags; public uint Time; public IntPtr Extra; }
        [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
        [DllImport("user32.dll")] public static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandle(string name);
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    }

    /// A topmost window that never takes the focus (the window being recorded keeps it).
    public class Quiet : Form
    {
        readonly bool clickThrough;
        public Quiet(bool clickThrough) { this.clickThrough = clickThrough; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual; }
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x08000000 | 0x00000080 | 0x00000008; // NOACTIVATE | TOOLWINDOW | TOPMOST
                if (clickThrough) cp.ExStyle |= 0x00000020 | 0x00080000; // TRANSPARENT | LAYERED
                return cp;
            }
        }
        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x0021) { m.Result = new IntPtr(3); return; } // WM_MOUSEACTIVATE → MA_NOACTIVATE
            base.WndProc(ref m);
        }
    }

    public static class Recorder
    {
        const int MaxStrokes = 64, MaxPoints = 400, MinMove = 4;
        static readonly List<List<int[]>> strokes = new List<List<int[]>>();
        static readonly List<int[]> times = new List<int[]>(); // per stroke: start (ms since the first), duration
        static List<int[]> current;
        static long currentStart, firstStart = -1;
        static readonly Stopwatch clock = new Stopwatch();
        static Rectangle target, bar;
        static Native.HookProc proc; // kept alive while the hook is set
        static IntPtr hook = IntPtr.Zero;
        static string result = "timeout";

        static IntPtr OnMouse(int code, IntPtr wParam, IntPtr lParam)
        {
            try
            {
                if (code >= 0)
                {
                    Native.MSLL info = (Native.MSLL)Marshal.PtrToStructure(lParam, typeof(Native.MSLL));
                    if ((info.Flags & 1) == 0) Track((int)wParam, info.X, info.Y); // LLMHF_INJECTED: not the person's hand
                }
            }
            catch (Exception) { }
            return Native.CallNextHookEx(hook, code, wParam, lParam); // the click always goes on to the app
        }

        static void Track(int message, int x, int y)
        {
            long now = clock.ElapsedMilliseconds;
            if (message == 0x0201) // WM_LBUTTONDOWN
            {
                current = null;
                if (bar.Contains(x, y) || !target.Contains(x, y) || strokes.Count >= MaxStrokes) return;
                if (firstStart < 0) firstStart = now;
                currentStart = now;
                current = new List<int[]>();
                current.Add(new int[] { x, y, 0 });
                strokes.Add(current);
                times.Add(new int[] { (int)(now - firstStart), 0 });
            }
            else if (message == 0x0200 && current != null) // WM_MOUSEMOVE while pressed
            {
                int[] last = current[current.Count - 1];
                if (current.Count >= MaxPoints || (Math.Abs(x - last[0]) < MinMove && Math.Abs(y - last[1]) < MinMove)) return;
                current.Add(new int[] { x, y, (int)(now - currentStart) });
            }
            else if (message == 0x0202 && current != null) // WM_LBUTTONUP
            {
                int[] last = current[current.Count - 1];
                int dt = (int)(now - currentStart);
                if ((last[0] != x || last[1] != y) && current.Count < MaxPoints) current.Add(new int[] { x, y, dt });
                times[times.Count - 1][1] = Math.Max(1, dt);
                current = null;
            }
        }

        static string Json()
        {
            StringBuilder s = new StringBuilder("{\"result\":\"").Append(result).Append("\",\"strokes\":[");
            if (result == "done")
            {
                for (int i = 0; i < strokes.Count; i++)
                {
                    List<int[]> points = strokes[i];
                    int d = times[i][1] > 0 ? times[i][1] : Math.Max(1, points[points.Count - 1][2]);
                    if (i > 0) s.Append(',');
                    s.Append("{\"t\":").Append(times[i][0]).Append(",\"d\":").Append(d).Append(",\"p\":[");
                    for (int k = 0; k < points.Count; k++)
                    {
                        if (k > 0) s.Append(',');
                        s.Append('[').Append(points[k][0]).Append(',').Append(points[k][1]).Append(',').Append(points[k][2]).Append(']');
                    }
                    s.Append("]}");
                }
            }
            return s.Append("]}").ToString();
        }

        public static string Run(int seconds, int x, int y, int w, int h, bool german)
        {
            try { if (!Native.SetProcessDpiAwarenessContext(new IntPtr(-4))) Native.SetProcessDPIAware(); } catch (Exception) { try { Native.SetProcessDPIAware(); } catch (Exception) { } }
            target = new Rectangle(x, y, Math.Max(1, w), Math.Max(1, h));
            string words = german
                ? "Gib jetzt im rot umrandeten Fenster deinen Code ein \u2013 die KI sieht nichts davon."
                : "Enter your code now in the window with the red frame \u2013 the AI sees none of it.";
            string done = german ? "\u2713 Fertig" : "\u2713 Done", cancel = german ? "\u2715 Abbrechen" : "\u2715 Cancel";

            Screen screen = Screen.FromRectangle(target);
            float scale = 1f;
            Quiet banner = new Quiet(false);
            using (Graphics g = banner.CreateGraphics()) scale = Math.Max(1f, g.DpiX / 96f);
            int pad = (int)(8 * scale), height = (int)(44 * scale), edge = Math.Max(3, (int)(4 * scale));
            Color red = Color.FromArgb(198, 40, 40);
            banner.BackColor = red;
            Font font = new Font("Segoe UI", 11f * scale, FontStyle.Bold, GraphicsUnit.Pixel);
            Label label = new Label { Text = words, ForeColor = Color.White, Font = font, AutoSize = true, BackColor = red };
            Button ok = new Button { Text = done, Font = font, BackColor = Color.White, ForeColor = Color.FromArgb(27, 94, 32), FlatStyle = FlatStyle.Flat, Width = TextRenderer.MeasureText(done, font).Width + 3 * pad, Height = height - 2 * pad };
            Button no = new Button { Text = cancel, Font = font, BackColor = red, ForeColor = Color.White, FlatStyle = FlatStyle.Flat, Width = TextRenderer.MeasureText(cancel, font).Width + 3 * pad, Height = height - 2 * pad };
            no.FlatAppearance.BorderColor = Color.White;
            banner.Controls.Add(label); banner.Controls.Add(ok); banner.Controls.Add(no);
            Size words1 = TextRenderer.MeasureText(words + " 60 s", font);
            int width = Math.Min(screen.WorkingArea.Width - 2 * pad, words1.Width + ok.Width + no.Width + 5 * pad);
            label.Location = new Point(pad, (height - words1.Height) / 2);
            no.Location = new Point(width - pad - no.Width, pad);
            ok.Location = new Point(no.Left - pad - ok.Width, pad);
            bool atTop = true;
            Action place = delegate
            {
                int left = screen.WorkingArea.Left + (screen.WorkingArea.Width - width) / 2;
                int top = atTop ? screen.WorkingArea.Top + pad : screen.WorkingArea.Bottom - height - pad;
                banner.Bounds = new Rectangle(left, top, width, height);
                bar = banner.Bounds;
            };
            place();
            // The bar sits where it covers the least of the window; a click on its words moves it to the other edge.
            if (bar.IntersectsWith(target)) { atTop = false; place(); Rectangle low = bar; atTop = true; place(); if (Rectangle.Intersect(low, target).Height < Rectangle.Intersect(bar, target).Height) { atTop = false; place(); } }
            label.Click += delegate { atTop = !atTop; place(); };

            Quiet[] edges = new Quiet[4];
            Rectangle[] sides = {
                new Rectangle(target.Left, target.Top, target.Width, edge), new Rectangle(target.Left, target.Bottom - edge, target.Width, edge),
                new Rectangle(target.Left, target.Top, edge, target.Height), new Rectangle(target.Right - edge, target.Top, edge, target.Height),
            };
            for (int i = 0; i < 4; i++)
            {
                edges[i] = new Quiet(true) { BackColor = red, Opacity = 0.9 };
                edges[i].Bounds = sides[i];
            }

            ok.Click += delegate { result = "done"; banner.Close(); };
            no.Click += delegate { result = "cancelled"; banner.Close(); };
            int left2 = seconds;
            Timer tick = new Timer { Interval = 1000 };
            tick.Tick += delegate
            {
                left2--;
                label.Text = words + "  " + left2 + " s";
                if (left2 <= 0) { result = "timeout"; banner.Close(); }
            };
            banner.Shown += delegate
            {
                foreach (Quiet e in edges) e.Show();
                proc = OnMouse;
                hook = Native.SetWindowsHookEx(14, proc, Native.GetModuleHandle("user32.dll"), 0); // WH_MOUSE_LL
                if (hook == IntPtr.Zero) { result = "unavailable"; banner.Close(); return; }
                clock.Start();
                tick.Start();
            };
            banner.FormClosed += delegate
            {
                tick.Stop();
                if (hook != IntPtr.Zero) { Native.UnhookWindowsHookEx(hook); hook = IntPtr.Zero; }
                foreach (Quiet e in edges) e.Close();
            };
            Application.Run(banner);
            return Json();
        }
    }
}
'@

try {
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Request))
  $req = ConvertFrom-Json $text
  $seconds = [Math]::Max(5, [Math]::Min(120, [int]$req.seconds))
  $rect = @($req.rect | ForEach-Object { [int]$_ })
  if ($rect.Count -ne 4) { throw 'rect must be [x, y, width, height].' }
  Add-Type -TypeDefinition $source -ReferencedAssemblies @('System.Windows.Forms', 'System.Drawing') -Language CSharp
  $out = [AutarkRecord.Recorder]::Run($seconds, $rect[0], $rect[1], $rect[2], $rect[3], [bool]$req.german)
} catch {
  $message = ([string]$_.Exception.Message) -replace '[^\x20-\x7e]', '?' -replace '["\\]', "'"
  $out = '{"result":"error","message":"' + $message.Substring(0, [Math]::Min(300, $message.Length)) + '"}'
}
[Console]::Out.WriteLine($out)
[Console]::Out.Flush()
