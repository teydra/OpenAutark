# Shared clipboard, Windows side (runtime/clipboard/system.ts): says each new copy on stdout and puts what comes on stdin into
# the clipboard. One line each way, the text as base64, a picture as "*" and base64; out also "." (listening) and "-"
# (something else was copied). Text beside a picture wins (Word, Excel).
# Windows tells this window about a new copy, nothing is polled. A copy marked as not to be kept (password programs) and our
# own writes are never read. Nothing is logged. Ends when stdin does.
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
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

  const uint Text = 13, Picture = 2, Dib = 8; // CF_UNICODETEXT, CF_BITMAP (Windows makes it from a DIB too), CF_DIB
  const int Most = 360 * 1024, Edge = 2000; // of a picture sent: its bytes (one line of My ID), its longest side
  const int Update = 0x031D, Write = 0x8001, End = 0x8002;
  static readonly uint Ours = RegisterClipboardFormat("AutarkClipboard");
  static readonly uint Excluded = RegisterClipboardFormat("ExcludeClipboardContentFromMonitorProcessing");
  static readonly uint History = RegisterClipboardFormat("CanIncludeInClipboardHistory");
  static readonly uint Cloud = RegisterClipboardFormat("CanUploadToCloudClipboard");
  static readonly uint Png = RegisterClipboardFormat("PNG");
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
      else if (message.Msg == Write) { string line; while (incoming.TryDequeue(out line)) Put(line.Trim()); }
      else if (message.Msg == End) Application.ExitThread();
    } catch (Exception) { /* one copy is lost; its content goes nowhere */ }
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
    var text = IsClipboardFormatAvailable(Text);
    var picture = !text && (IsClipboardFormatAvailable(Png) || IsClipboardFormatAvailable(Picture));
    if (IsClipboardFormatAvailable(Excluded) || !(text || picture) || !Open()) { Say("-"); return; }
    var line = "-";
    var allowed = false;
    byte[] png = null;
    try {
      allowed = !SaysNo(History) && !SaysNo(Cloud);
      if (allowed && picture) png = Bytes(Png);
      var copy = allowed && text ? Bytes(Text) : null;
      if (copy != null && copy.Length <= 262144) {
        var said = Encoding.Unicode.GetString(copy).Split('\0')[0];
        if (said.Length > 0) line = Convert.ToBase64String(Encoding.UTF8.GetBytes(said));
      }
    } finally { CloseClipboard(); }
    if (allowed && picture) line = Fitted(png); // without a PNG, .NET opens the clipboard itself
    Say(line);
  }

  static byte[] Bytes(uint format) {
    var data = IsClipboardFormatAvailable(format) ? GetClipboardData(format) : IntPtr.Zero;
    var at = data == IntPtr.Zero ? IntPtr.Zero : GlobalLock(data);
    if (at == IntPtr.Zero) return null;
    var size = (ulong)GlobalSize(data);
    var bytes = size <= 64 << 20 ? new byte[size] : null;
    if (bytes != null) Marshal.Copy(at, bytes, 0, bytes.Length);
    GlobalUnlock(data);
    return bytes;
  }

  // The picture as the other devices get it: the PNG as it is when it fits, else drawn smaller on white – PNG, then JPEG.
  static string Fitted(byte[] png) {
    using (var image = png != null ? Image.FromStream(new MemoryStream(png)) : Clipboard.GetImage()) {
      if (image == null) return "-";
      var longest = Math.Max(image.Width, image.Height);
      if (png != null && png.Length <= Most && longest <= Edge) return "*" + Convert.ToBase64String(png);
      foreach (var edge in new[] { Edge, 1600, 1280, 960, 640 }) {
        var scale = Math.Min(1.0, (double)edge / longest);
        using (var small = Drawn(image, (int)(image.Width * scale), (int)(image.Height * scale))) {
          var bytes = edge == Edge ? Saved(small, ImageFormat.Png) : null;
          if (bytes == null || bytes.Length > Most) bytes = Saved(small, ImageFormat.Jpeg);
          if (bytes.Length <= Most) return "*" + Convert.ToBase64String(bytes);
        }
      }
      return "-";
    }
  }

  static Bitmap Drawn(Image image, int width, int height) {
    var flat = new Bitmap(Math.Max(1, width), Math.Max(1, height), PixelFormat.Format24bppRgb);
    using (var draw = Graphics.FromImage(flat)) {
      draw.Clear(Color.White);
      draw.InterpolationMode = InterpolationMode.HighQualityBicubic;
      draw.PixelOffsetMode = PixelOffsetMode.HighQuality;
      draw.DrawImage(image, 0, 0, flat.Width, flat.Height);
    }
    return flat;
  }

  static byte[] Saved(Image image, ImageFormat format) {
    var stream = new MemoryStream();
    image.Save(stream, format);
    return stream.ToArray();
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
  void Put(string line) {
    var picture = line.StartsWith("*");
    var data = Convert.FromBase64String(picture ? line.Substring(1) : line);
    byte[] png = null, dib = null;
    if (picture) using (var image = Image.FromStream(new MemoryStream(data))) using (var flat = Drawn(image, image.Width, image.Height)) {
      png = Saved(image, ImageFormat.Png);
      var file = Saved(flat, ImageFormat.Bmp); // a DIB is a BMP file without its first 14 bytes
      dib = new byte[file.Length - 14];
      Array.Copy(file, 14, dib, 0, dib.Length);
    }
    if (!Open()) return;
    try {
      EmptyClipboard();
      Set(Ours, new byte[] { 1 });
      if (picture) { Set(Png, png); Set(Dib, dib); }
      else Set(Text, Encoding.Unicode.GetBytes(Encoding.UTF8.GetString(data) + "\0"));
    } finally { CloseClipboard(); }
    seen = GetClipboardSequenceNumber();
  }
}
'@
[AutarkClipboard]::Run()
