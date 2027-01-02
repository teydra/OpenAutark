param([int]$ProcId,[int]$Show=0,[long]$Handle=0)
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W { public delegate bool P(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(P p, IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i); [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
[DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder b, int n);
public static List<IntPtr> Of(uint pid){ var r=new List<IntPtr>(); EnumWindows((h,l)=>{ uint p; GetWindowThreadProcessId(h,out p); var b=new StringBuilder(99); GetClassName(h,b,99); if(p==pid && b.ToString()=="Chrome_WidgetWin_1") r.Add(h); return true; }, IntPtr.Zero); return r; } }
"@
foreach($h in [W]::Of($ProcId)){ $was=[W]::IsWindowVisible($h); if($Show -eq 0 -and $was){ [void][W]::ShowWindow($h,0) } elseif($Show -eq 2 -and $h.ToInt64() -eq $Handle){ $x=[W]::GetWindowLong($h,-20); [void][W]::SetWindowLong($h,-20,(($x -bor 0x80) -band (-bnot 0x40000))); [void][W]::ShowWindow($h,4) } elseif($Show -eq 1){ [void][W]::ShowWindow($h,4) }; "$h was=$was now=$([W]::IsWindowVisible($h))" }

