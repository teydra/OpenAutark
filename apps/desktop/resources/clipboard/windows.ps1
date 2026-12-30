# Shared clipboard, Windows side (runtime/clipboard/system.ts): says each new copy on stdout and puts what comes on stdin into
# the clipboard. One line each way, the text as base64; out also "." (listening) and "-" (something else was copied).
# Windows tells this window about a new copy, nothing is polled. A copy marked as not to be kept (password programs) and our
# own writes are never read. Nothing is logged. Ends when stdin does.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class AutarkClipboard : NativeWindow {
  [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr window);
  [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr window);
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  [DllImport("user32.dll")] static extern bool EmptyClipboard();
  [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
  [DllImport("user32.dll")] static extern IntPtr GetClipboardData(uint format);
  [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr memory);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalFree(IntPtr memory);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr memory);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr memory);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr memory);

  const uint Text = 13; // CF_UNICODETEXT
  const int Update = 0x031D, Write = 0x8001, End = 0x8002;
  static readonly uint Ours = RegisterClipboardFormat("AutarkClipboard");
  static readonly uint Excluded = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
  static readonly uint History = RegisterClipboardFormat("CanIncludeInClipboardHistory");
  static readonly uint Cloud = RegisterClipboardFormat("CanUploadToCloudClipboard");
  readonly ConcurrentQueue<string> incoming = new ConcurrentQueue<string>();
  uint seen = GetClipboardSequenceNumber();

  public static void Run() {
    var window = new AutarkClipboard();
    window.CreateHandle(new CreateParams { Parent = new IntPtr(-3) }); // a window for messages only
    if (!AddClipboardFormatListener(window.Handle)) return;
    var handle = window.Handle;
    var reader = new Thread(() => {
      var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
      string line;
      while ((line = input.ReadLine()) != null) { window.incoming.Enqueue(line); PostMessage(handle, Write, IntPtr.Zero, IntPtr.Zero); }
      PostMessage(handle, End, IntPtr.Zero, IntPtr.Zero);
    });
    reader.IsBackground = true;
    reader.Start();
    Say(".");
    Application.Run();
  }

  static void Say(string line) {
    try { Console.Out.Write(line + "\n"); Console.Out.Flush(); } catch (IOException) { Application.ExitThread(); }
  }

  protected override void WndProc(ref Message message) {
    try {
      if (message.Msg == Update) Copied();
      else if (message.Msg == Write) { string line; while (incoming.TryDequeue(out line)) Put(Encoding.UTF8.GetString(Convert.FromBase64String(line.Trim()))); }
      else if (message.Msg == End) Application.ExitThread();
    } catch (Exception) { /* one copy is lost; its text goes nowhere */ }
    base.WndProc(ref message);
  }

  // Another program may hold the clipboard for a moment.
  bool Open() {
    for (var tries = 0; tries < 20; tries++) { if (OpenClipboard(Handle)) return true; Thread.Sleep(25); }
    return false;
  }

  static bool SaysNo(uint format) {
    if (!IsClipboardFormatAvailable(format)) return false;
    var data = GetClipboardData(format);
    var at = data == IntPtr.Zero ? IntPtr.Zero : GlobalLock(data);
    if (at == IntPtr.Zero) return true;
    var no = (ulong)GlobalSize(data) < 4 || Marshal.ReadInt32(at) == 0;
    GlobalUnlock(data);
    return no;
  }

  void Copied() {
    var now = GetClipboardSequenceNumber();
    if (now == seen) return;
    seen = now;
    if (IsClipboardFormatAvailable(Ours)) return;
    // What a copy is comes first; a marked one is not read at all.
    if (IsClipboardFormatAvailable(Excluded) || !IsClipboardFormatAvailable(Text) || !Open()) { Say("-"); return; }
    var line = "-";
    try {
      if (!SaysNo(History) && !SaysNo(Cloud)) {
        var data = GetClipboardData(Text);
        var at = data == IntPtr.Zero ? IntPtr.Zero : GlobalLock(data);
        if (at != IntPtr.Zero) {
          var bytes = (ulong)GlobalSize(data);
          if (bytes <= 262144) {
            var text = Marshal.PtrToStringUni(at, (int)(bytes / 2));
            var end = text.IndexOf('\0');
            if (end >= 0) text = text.Substring(0, end);
            if (text.Length > 0) line = Convert.ToBase64String(Encoding.UTF8.GetBytes(text));
          }
          GlobalUnlock(data);
        }
      }
    } finally { CloseClipboard(); }
    Say(line);
  }

  static bool Set(uint format, byte[] bytes) {
    var memory = GlobalAlloc(2, (UIntPtr)bytes.Length); // GMEM_MOVEABLE
    if (memory == IntPtr.Zero) return false;
    var at = GlobalLock(memory);
    Marshal.Copy(bytes, 0, at, bytes.Length);
    GlobalUnlock(memory);
    if (SetClipboardData(format, memory) != IntPtr.Zero) return true;
    GlobalFree(memory);
    return false;
  }

  // No "keep out of history" marks: what arrives stands in Win+V like any copy. Only our own mark, so it is not sent back.
  void Put(string text) {
    if (!Open()) return;
    try {
      EmptyClipboard();
      Set(Ours, new byte[] { 1 });
      Set(Text, Encoding.Unicode.GetBytes(text + "\0"));
    } finally { CloseClipboard(); }
    seen = GetClipboardSequenceNumber();
  }
}
'@
[AutarkClipboard]::Run()
