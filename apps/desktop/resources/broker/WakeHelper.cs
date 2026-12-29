// Windows wake helper. Same command line for main and older brokers:
// AutarkWakeHelper.exe <data>\wake.json --app <path to Autark.exe> -- <the app's own start arguments>
// Without a device that could wake us we need only a timer, file watch and the Windows power request.
// With a device the unpacked Node helper owns ALL wakes, including the timer and sleeper.json. We keep
// the mutex and the power request until it exits. No networking or private-key use in this program.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace AutarkWake
{
    // =============================================================== JSON (just enough)

    public static class MiniJson
    {
        const int MaxDepth = 24;

        /// Objects -> Dictionary&lt;string,object&gt;, arrays -> List&lt;object&gt;, numbers -> double, plus string, bool, null. Throws FormatException.
        public static object Parse(string text)
        {
            if (text == null) throw new FormatException("null");
            int i = 0;
            object value = Value(text, ref i, 0);
            Space(text, ref i);
            if (i != text.Length) throw new FormatException("trailing");
            return value;
        }

        static void Space(string s, ref int i) { while (i < s.Length && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++; }

        static object Value(string s, ref int i, int depth)
        {
            if (depth > MaxDepth) throw new FormatException("deep");
            Space(s, ref i);
            if (i >= s.Length) throw new FormatException("end");
            char c = s[i];
            if (c == '{')
            {
                i++;
                Dictionary<string, object> map = new Dictionary<string, object>();
                Space(s, ref i);
                if (i < s.Length && s[i] == '}') { i++; return map; }
                while (true)
                {
                    Space(s, ref i);
                    if (i >= s.Length || s[i] != '"') throw new FormatException("key");
                    string key = Str(s, ref i);
                    Space(s, ref i);
                    if (i >= s.Length || s[i] != ':') throw new FormatException("colon");
                    i++;
                    map[key] = Value(s, ref i, depth + 1);
                    Space(s, ref i);
                    if (i >= s.Length) throw new FormatException("end");
                    if (s[i] == ',') { i++; continue; }
                    if (s[i] == '}') { i++; return map; }
                    throw new FormatException("object");
                }
            }
            if (c == '[')
            {
                i++;
                List<object> list = new List<object>();
                Space(s, ref i);
                if (i < s.Length && s[i] == ']') { i++; return list; }
                while (true)
                {
                    list.Add(Value(s, ref i, depth + 1));
                    Space(s, ref i);
                    if (i >= s.Length) throw new FormatException("end");
                    if (s[i] == ',') { i++; continue; }
                    if (s[i] == ']') { i++; return list; }
                    throw new FormatException("array");
                }
            }
            if (c == '"') return Str(s, ref i);
            if (Word(s, ref i, "true")) return true;
            if (Word(s, ref i, "false")) return false;
            if (Word(s, ref i, "null")) return null;
            int start = i;
            if (i < s.Length && s[i] == '-') i++;
            while (i < s.Length && ((s[i] >= '0' && s[i] <= '9') || s[i] == '.' || s[i] == 'e' || s[i] == 'E' || s[i] == '+' || s[i] == '-')) i++;
            double number;
            if (i == start || !double.TryParse(s.Substring(start, i - start), NumberStyles.Float, CultureInfo.InvariantCulture, out number)) throw new FormatException("value");
            return number;
        }

        static bool Word(string s, ref int i, string word)
        {
            if (string.CompareOrdinal(s, i, word, 0, word.Length) != 0) return false;
            i += word.Length;
            return true;
        }

        static string Str(string s, ref int i)
        {
            i++; // the opening quote
            StringBuilder sb = new StringBuilder();
            while (true)
            {
                if (i >= s.Length) throw new FormatException("string");
                char c = s[i++];
                if (c == '"') return sb.ToString();
                if (c < ' ') throw new FormatException("control");
                if (c != '\\') { sb.Append(c); continue; }
                if (i >= s.Length) throw new FormatException("escape");
                char e = s[i++];
                switch (e)
                {
                    case '"': sb.Append('"'); break;
                    case '\\': sb.Append('\\'); break;
                    case '/': sb.Append('/'); break;
                    case 'b': sb.Append('\b'); break;
                    case 'f': sb.Append('\f'); break;
                    case 'n': sb.Append('\n'); break;
                    case 'r': sb.Append('\r'); break;
                    case 't': sb.Append('\t'); break;
                    case 'u':
                        if (i + 4 > s.Length) throw new FormatException("unicode");
                        int code;
                        if (!int.TryParse(s.Substring(i, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out code)) throw new FormatException("unicode");
                        sb.Append((char)code);
                        i += 4;
                        break;
                    default: throw new FormatException("escape");
                }
            }
        }

        public static string Quote(string s)
        {
            StringBuilder sb = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"') sb.Append("\\\"");
                else if (c == '\\') sb.Append("\\\\");
                else if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }

        /// A parsed value back to text.
        public static string Write(object value)
        {
            if (value == null) return "null";
            string text = value as string;
            if (text != null) return Quote(text);
            if (value is bool) return (bool)value ? "true" : "false";
            if (value is double) return Number((double)value);
            return "null";
        }

        /// A number the way JavaScript prints it for the integers that matter here (no exponent, no fraction).
        public static string Number(double d)
        {
            if (double.IsNaN(d) || double.IsInfinity(d)) return "null";
            if (d == Math.Floor(d) && Math.Abs(d) < 9e15) return ((long)d).ToString(CultureInfo.InvariantCulture);
            return d.ToString("R", CultureInfo.InvariantCulture);
        }

        public static string Str(Dictionary<string, object> map, string key)
        {
            object v;
            return map != null && map.TryGetValue(key, out v) ? v as string : null;
        }

        public static double? Num(Dictionary<string, object> map, string key)
        {
            object v;
            if (map != null && map.TryGetValue(key, out v) && v is double) return (double)v;
            return null;
        }
    }

    public static class Digest
    {
        [DllImport("bcrypt.dll", CharSet = CharSet.Unicode)] static extern uint BCryptOpenAlgorithmProvider(out IntPtr alg, string id, string impl, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptCloseAlgorithmProvider(IntPtr alg, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptCreateHash(IntPtr alg, out IntPtr hash, IntPtr hashObject, int hashObjectSize, byte[] secret, int secretSize, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptHashData(IntPtr hash, byte[] input, int size, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptFinishHash(IntPtr hash, byte[] output, int size, uint flags);
        [DllImport("bcrypt.dll")] static extern uint BCryptDestroyHash(IntPtr hash);

        static byte[] Run(string algorithm, int size, byte[] key, byte[] data)
        {
            IntPtr alg;
            if (BCryptOpenAlgorithmProvider(out alg, algorithm, null, key != null ? 8u : 0u) != 0) throw new CryptographicException("hash");
            IntPtr hash = IntPtr.Zero;
            try
            {
                byte[] secret = key == null ? null : key.Length == 0 ? new byte[size] : key; // an empty HMAC key is the same as zeros
                if (BCryptCreateHash(alg, out hash, IntPtr.Zero, 0, secret, secret == null ? 0 : secret.Length, 0) != 0) throw new CryptographicException("hash");
                if (BCryptHashData(hash, data, data.Length, 0) != 0) throw new CryptographicException("hash");
                byte[] output = new byte[size];
                if (BCryptFinishHash(hash, output, size, 0) != 0) throw new CryptographicException("hash");
                return output;
            }
            finally
            {
                if (hash != IntPtr.Zero) BCryptDestroyHash(hash);
                BCryptCloseAlgorithmProvider(alg, 0);
            }
        }

        public static byte[] Sha1(byte[] data) { return Run("SHA1", 20, null, data); }
    }

    // =============================================================== the helper's own life (sleeper-life.ts)

    public sealed class RunStateFile
    {
        public string State;
        public double? At, Pid;
        public string By;
        public double? Fails; // unexpected ends in a row the app counted at its starts
        public bool Awake; // a rest on a PC the person set to stay awake

        public static RunStateFile Parse(string text)
        {
            Dictionary<string, object> map;
            try { map = MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; }
            if (map == null) return null;
            RunStateFile state = new RunStateFile();
            state.State = MiniJson.Str(map, "state");
            state.At = MiniJson.Num(map, "at");
            state.Pid = MiniJson.Num(map, "pid");
            state.By = MiniJson.Str(map, "by");
            state.Fails = MiniJson.Num(map, "fails");
            object flag;
            state.Awake = map.TryGetValue("awake", out flag) && flag is bool && (bool)flag;
            return state;
        }
    }

    /// When to start the company (now or later) and why: "open" work or a "due" time.
    public sealed class Need
    {
        public readonly double At;
        public readonly string Why;
        public Need(double at, string why) { At = at; Why = why; }
    }

    public static class Life
    {
        /// The longest single timer: timers stand still while the PC sleeps and the clock does not, so the helper looks at the clock
        /// again this often and a time that came during the sleep starts the company at most this long after it.
        public const long DueTickMs = 60000;
        public const long PersonSettleMs = 5 * 60000;
        public const long UpdateGraceMs = 10 * 60000;
        public const int CrashEnds = 3;
        public const long CrashWindowMs = 30 * 60000;
        public const long ClockSlipMs = 24 * 60 * 60000;

        /// run-state.json says 'running' and its process is alive (no pid at all counts as running).
        public static bool AppRunning(RunStateFile state, Func<long, bool> alive)
        {
            if (state == null || state.State != "running") return false;
            return state.Pid == null || alive((long)state.Pid.Value);
        }

        /// The app ended because its company stands still (sleeper-life.ts resting); an unreadable run state is no rest.
        public static bool Resting(RunStateFile run) { return run != null && run.State == "quit" && run.By == "rest"; }

        /// This PC is held awake for a resting company: the person set it to stay awake, and it is not on battery (`acLine`: 0 = battery,
        /// 1 = mains, anything else = unknown and counts as mains, as in runtime/day/keep-awake.ts).
        public static bool HoldAwake(RunStateFile run, int acLine) { return Resting(run) && run.Awake && acLine != 0; }

        /// sleeper.json names another live helper.
        public static bool OtherHelper(long? markPid, long self, Func<long, bool> alive) { return markPid != null && markPid.Value != self && alive(markPid.Value); }

        static double? Time(double? value) { return value != null && !double.IsNaN(value.Value) && !double.IsInfinity(value.Value) ? value : null; }
        static double Count(double? value) { return Math.Max(0, Math.Floor(Time(value) ?? 0)); }

        /// How long the start after `fails` unexpected ends in a row (CrashEnds or more) waits, from the last start on.
        public static double CrashHoldMs(double fails) { return CrashWindowMs * Math.Pow(2, Math.Min(fails - CrashEnds, 4)); }

        /// The unexpected ends in a row, the one just found among them (failsOf in company-need.ts).
        public static double FailsOf(RunStateFile run, double? stopped, long since)
        {
            if (run == null || stopped == null || stopped.Value < since) return 0; // it ended with the PC or the session
            if (run.State == "running") return Count(run.Fails) + 1;
            return run.State == "quit" && run.By == "launcher" ? Math.Max(Count(run.Fails), CrashEnds) : 0; // the launcher's own cap
        }

        /// When this company is needed, null = it stays closed: word for word needOf in shared/model/company-need.ts, where the reasons stand
        /// (the same cases run against both: company-need.test.ts and WakeHelperTests.cs). The caller has already seen that the app does not
        /// run. `work` is work-state.json, `nextDue` next-due.json's at (only without a work state), `since` when the person signed in or
        /// this PC started.
        public static Need NeedOf(Dictionary<string, object> work, double? nextDue, RunStateFile run, long now, long since)
        {
            double? marked = Time(run == null ? null : run.At);
            double? stopped = marked != null && marked.Value <= now ? marked : null; // a mark from the future (a clock set back) is no time to count from
            bool held = run != null && run.State == "quit" && run.By == "person" && marked != null && marked.Value >= since && marked.Value - now < ClockSlipMs;
            double from = Math.Max(now, HoldUntil(run, stopped, since));

            object flag;
            if (work != null && work.TryGetValue("open", out flag) && flag is bool && (bool)flag && !held) return new Need(from, "open");
            double? next = Time(work != null ? MiniJson.Num(work, "next") : nextDue);
            // due before the last start or quit: the running app had it already – unless its word is older than that time: it never got to it
            double? word = Time(work != null ? MiniJson.Num(work, "at") : null);
            bool fresh = next != null && (stopped == null ? next.Value > now : next.Value > stopped.Value || (word != null && word.Value < next.Value));
            Need due = fresh ? new Need(Math.Max(Math.Max(next.Value, from), held && stopped != null ? stopped.Value + PersonSettleMs : 0), "due") : null;
            if (!Resting(run) || work == null || (work.TryGetValue("removed", out flag) && flag is bool && (bool)flag)) return due;
            double? filesAt = Time(MiniJson.Num(work, "filesAt"));
            if (filesAt == null) return due;
            double at = Math.Max(filesAt.Value, from);
            return due != null && due.At <= at ? due : new Need(at, "files");
        }

        /// Until when nothing starts it: an update still installing, or too many unexpected ends in a row.
        static double HoldUntil(RunStateFile run, double? stopped, long since)
        {
            if (run == null || stopped == null) return 0;
            if (run.State == "quit" && run.By == "update") return stopped.Value + UpdateGraceMs;
            double fails = FailsOf(run, stopped, since);
            return fails < CrashEnds ? 0 : stopped.Value + CrashHoldMs(fails);
        }

        public static long DueDelay(double startAt, long now) { return (long)Math.Max(0, Math.Min(startAt - now, DueTickMs)); }

        /// The mark "Remove company" writes into a company's folder before it goes to the recycle bin (shared/model/companies.ts REMOVED_FILE).
        public const string RemovedFile = "company-removed.json";

        /// The company this helper waits for is gone: its data folder or its wake file is missing, or it is marked removed.
        public static bool CompanyGone(string dir, string wakeName, Func<string, bool> dirExists, Func<string, bool> fileExists)
        {
            if (string.IsNullOrEmpty(dir) || !dirExists(dir)) return true;
            return !fileExists(Path.Combine(dir, wakeName)) || fileExists(Path.Combine(dir, RemovedFile));
        }

        /// One command-line argument by the CommandLineToArgvW rules.
        public static string Quote(string arg)
        {
            if (arg == null) arg = "";
            if (arg.Length > 0 && arg.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0) return arg;
            StringBuilder sb = new StringBuilder("\"");
            int i = 0;
            while (i < arg.Length)
            {
                int backslashes = 0;
                while (i < arg.Length && arg[i] == '\\') { backslashes++; i++; }
                if (i == arg.Length) { sb.Append('\\', backslashes * 2); break; }
                if (arg[i] == '"') { sb.Append('\\', backslashes * 2 + 1); sb.Append('"'); }
                else { sb.Append('\\', backslashes); sb.Append(arg[i]); }
                i++;
            }
            return sb.Append('"').ToString();
        }
    }

    // =============================================================== processes (Win32)

    static class Procs
    {
        const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
        const uint STILL_ACTIVE = 259;
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder name, ref int size);
        [DllImport("kernel32.dll")] static extern bool SetProcessWorkingSetSize(IntPtr process, IntPtr min, IntPtr max);
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();

        /// The process lives and its image is one of `images` (file names); an image that cannot be read counts as a match (like kill(pid, 0)).
        public static bool Alive(long pid, params string[] images)
        {
            if (pid <= 0 || pid > uint.MaxValue) return false;
            IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, (uint)pid);
            if (process == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5; // access denied: it lives
            try
            {
                uint code;
                if (!GetExitCodeProcess(process, out code) || code != STILL_ACTIVE) return false;
                StringBuilder name = new StringBuilder(1024);
                int size = name.Capacity;
                if (!QueryFullProcessImageName(process, 0, name, ref size)) return true;
                string image = Path.GetFileName(name.ToString());
                foreach (string wanted in images) if (string.Equals(image, wanted, StringComparison.OrdinalIgnoreCase)) return true;
                return false;
            }
            finally { CloseHandle(process); }
        }

        [DllImport("wtsapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int what, out IntPtr buffer, out int bytes);
        [DllImport("wtsapi32.dll")] static extern void WTSFreeMemory(IntPtr buffer);
        [DllImport("kernel32.dll")] static extern ulong GetTickCount64();

        /// When the person signed in to this Windows session (epoch ms), else when the PC started. With Fast Startup a shutdown only ends the
        /// session and the system's uptime runs on through it, so the sign-in is the better word for "since the PC was switched on".
        public static long Since(long now)
        {
            try
            {
                IntPtr buffer;
                int bytes;
                // 24 = WTSSessionInfo: a WTSINFOW of 216 bytes, its LogonTime (a FILETIME) at 200; -1 = this process's own session
                if (WTSQuerySessionInformationW(IntPtr.Zero, -1, 24, out buffer, out bytes))
                {
                    try
                    {
                        long signedIn = bytes >= 216 ? (Marshal.ReadInt64(buffer, 200) - 116444736000000000L) / 10000 : 0;
                        if (signedIn > 0 && signedIn <= now) return signedIn;
                    }
                    finally { WTSFreeMemory(buffer); }
                }
            }
            catch (Exception) { /* not told: the uptime below */ }
            return now - (long)GetTickCount64();
        }

        // REASON_CONTEXT with a simple string (Flags 1); 32 bytes with the larger half of its union
        [StructLayout(LayoutKind.Sequential, Size = 32)]
        struct ReasonContext
        {
            public uint Version, Flags;
            [MarshalAs(UnmanagedType.LPWStr)] public string Reason;
        }
        const int SystemRequired = 1; // PowerRequestSystemRequired: the PC does not fall asleep by itself, its screen still turns off
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr PowerCreateRequest(ref ReasonContext reason);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool PowerSetRequest(IntPtr request, int type);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool PowerClearRequest(IntPtr request, int type);
        [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus([Out] byte[] status);
        static IntPtr request = IntPtr.Zero;

        /// The power line as Windows tells it: 0 = battery, 1 = mains, 255 = unknown (also when it cannot say).
        public static int AcLine()
        {
            byte[] status = new byte[12]; // SYSTEM_POWER_STATUS, its first byte is ACLineStatus
            return GetSystemPowerStatus(status) ? status[0] : 255;
        }

        /// Holds this PC awake, or lets it sleep again; false = Windows refused the request. One caller at a time (Program.StayAwake).
        public static bool StayAwake(bool on)
        {
            if (on && request == IntPtr.Zero)
            {
                ReasonContext reason = new ReasonContext();
                reason.Flags = 1;
                reason.Reason = "Autark keeps this device awake"; // what `powercfg /requests` shows, the app's own words (keep-awake.ts)
                IntPtr made = PowerCreateRequest(ref reason);
                if (made == IntPtr.Zero || made == (IntPtr)(-1)) return false;
                if (!PowerSetRequest(made, SystemRequired)) { CloseHandle(made); return false; }
                request = made;
            }
            else if (!on && request != IntPtr.Zero)
            {
                PowerClearRequest(request, SystemRequired);
                CloseHandle(request);
                request = IntPtr.Zero;
            }
            return true;
        }

        /// Hands back the pages this process does not need right now (they come back from the standby list when touched).
        public static void Trim()
        {
            GC.Collect(2, GCCollectionMode.Forced, true);
            SetProcessWorkingSetSize(GetCurrentProcess(), (IntPtr)(-1), (IntPtr)(-1));
        }
    }

    // =============================================================== the program

    public static class Program
    {
        const string AppImage = "Autark.exe";
        static string dir = "", appExe = "", ownImage = "AutarkWakeHelper.exe", wakeName = "wake.json";
        static List<string> appArgs = new List<string>();
        static volatile bool ended;
        static readonly ManualResetEvent endSignal = new ManualResetEvent(false);
        static string markFile = "";
        static long startedAt, since;
        static Mutex single;
        static FileSystemWatcher watcher;
        const int ChangedMs = 200; // one change of a file comes as several events
        static readonly object lookGate = new object();
        static System.Threading.Timer lookTimer;
        static Need armed;
        static string armedWhat = "", planned = "";
        static bool starting;
        static long retryFilesAt;
        static readonly object awakeGate = new object(); // taken last: nothing below it takes another
        static bool awake, refused;

        static long NowMs() { return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }

        static string Read(string name)
        {
            try
            {
                string file = Path.Combine(dir, name);
                FileInfo info = new FileInfo(file);
                if (!info.Exists || info.Length > 64 * 1024) return "";
                using (FileStream stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (StreamReader reader = new StreamReader(stream, Encoding.UTF8)) return reader.ReadToEnd();
            }
            catch (Exception) { return ""; }
        }

        static Dictionary<string, object> Map(string text)
        {
            try { return MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateDirectoryW(string path, IntPtr security);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool MoveFileExW(string from, string to, uint flags);

        /// A file of <data> written whole: a reader sees the old one or the new one.
        static void Write(string name, string text)
        {
            string file = Path.Combine(dir, name), temp = file + "." + Process.GetCurrentProcess().Id + ".tmp";
            try
            {
                File.WriteAllText(temp, text, new UTF8Encoding(false));
                if (!MoveFileExW(temp, file, 1)) throw new IOException("rename " + Marshal.GetLastWin32Error()); // 1 = in place of the old one
            }
            catch (Exception) { try { File.Delete(temp); } catch (Exception) { } throw; }
        }

        /// The company is gone (Life.CompanyGone): nothing is logged, started or waited for any more.
        static bool Gone() { return Life.CompanyGone(dir, wakeName, Directory.Exists, File.Exists); }

        static void Log(string line)
        {
            try
            {
                if (Gone()) return;
                string folder = Path.Combine(dir, "logs");
                // one level only (not Directory.CreateDirectory): a <data> moved to the recycle bin meanwhile is never made again
                if (!Directory.Exists(folder) && !CreateDirectoryW(folder, IntPtr.Zero) && !Directory.Exists(folder)) return;
                string file = Path.Combine(folder, "sleeper.log");
                FileInfo info = new FileInfo(file);
                if (info.Exists && info.Length > 256 * 1024) File.Delete(file);
                File.AppendAllText(file, DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) + " " + line + "\n", new UTF8Encoding(false));
            }
            catch (Exception) { }
        }

        static bool AppAlive(long pid) { return Procs.Alive(pid, Path.GetFileName(appExe), AppImage); }
        static bool HelperAlive(long pid) { return Procs.Alive(pid, ownImage, AppImage); }
        static RunStateFile RunState() { return RunStateFile.Parse(Read("run-state.json")); }
        static bool Running() { return Life.AppRunning(RunState(), AppAlive); }

        /// Holds this PC awake, or lets go, as the run state and the power line say now (Life.HoldAwake). A change is logged, a refusal once.
        static void StayAwake()
        {
            lock (awakeGate)
            {
                bool want = !ended && Life.HoldAwake(RunState(), Procs.AcLine());
                if (want == awake) return;
                if (Procs.StayAwake(want)) { awake = want; refused = false; Log(want ? "keeping this PC awake" : "this PC may sleep again"); }
                else if (!refused) { refused = true; Log("Windows did not let this PC be kept awake"); }
            }
        }

        static long? MarkPid()
        {
            return (long?)MiniJson.Num(Map(Read("sleeper.json")), "pid");
        }

        static void Unmark()
        {
            try
            {
                long? pid = MarkPid();
                if (markFile.Length > 0 && pid != null && pid.Value == Process.GetCurrentProcess().Id) File.Delete(markFile);
            }
            catch (Exception) { }
        }

        /// True only for an unconditional start: the caller can then end this helper.
        static bool StartApp(bool restOnly)
        {
            lock (lookGate)
            {
                if (ended || starting) return false;
                if (Running() || Gone()) { End(); return false; }
                if (restOnly)
                {
                    long now = NowMs();
                    if (now < retryFilesAt) return false;
                    retryFilesAt = now + Life.DueTickMs;
                    lookTimer.Change(ChangedMs, Timeout.Infinite); // Quit can decline this start: re-arm for the next task or retry
                }
                else starting = true;
            }
            try
            {
                StringBuilder args = new StringBuilder();
                foreach (string arg in appArgs) args.Append(Life.Quote(arg)).Append(' ');
                args.Append("--background");
                if (restOnly) args.Append(" --rest-only"); // Quit may replace rest before the app gets the single-instance lock
                var info = StartInfo(args.ToString());
                info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                Process.Start(info).Dispose();
            }
            catch (Exception e) { Log("app launch failed: " + e.GetType().Name); }
            return !restOnly;
        }

        static void End()
        {
            if (ended) return;
            ended = true;
            StayAwake();
            Log("ending");
            endSignal.Set();
        }

        public static int Main(string[] argv)
        {
            try { return Run(argv); }
            catch (Exception e) { Log("failed: " + e.GetType().Name); return 1; }
        }

        static int Run(string[] argv)
        {
            string file = argv.Length > 0 ? argv[0] : "";
            for (int i = 1; i < argv.Length; i++)
            {
                if (argv[i] == "--") { for (int j = i + 1; j < argv.Length; j++) appArgs.Add(argv[j]); break; }
                if (argv[i] == "--app" && i + 1 < argv.Length) appExe = argv[++i];
            }
            if (file.Length == 0 || !Path.IsPathRooted(file)) return 0;
            dir = Path.GetDirectoryName(Path.GetFullPath(file));
            wakeName = Path.GetFileName(file);
            if (Gone()) return 0;
            ownImage = Path.GetFileName(Process.GetCurrentProcess().MainModule.FileName);
            startedAt = NowMs();
            since = Procs.Since(startedAt);
            var wake = Map(Read(wakeName));
            bool appOk = appExe.Length >= 7 && appExe[1] == ':' && (appExe[2] == '\\' || appExe[2] == '/') && appExe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(appExe);
            if (wake == null || MiniJson.Num(wake, "v") != 1 || !(wake.ContainsKey("pins") && wake["pins"] is List<object>) || !appOk || Running()) return 0;
            bool created;
            string tag = BitConverter.ToString(Digest.Sha1(Encoding.UTF8.GetBytes(dir.ToLowerInvariant()))).Replace("-", "").ToLowerInvariant().Substring(0, 16);
            single = new Mutex(true, "Local\\AutarkWakeHelper-" + tag, out created);
            if (!created || Life.OtherHelper(MarkPid(), Process.GetCurrentProcess().Id, HelperAlive)) return 0;
            // Same choice as wake-sign.ts wakeable; the Node script validates the file before it listens.
            if ((MiniJson.Str(wake, "relay") != null || (wake.ContainsKey("find") && true.Equals(wake["find"]))) && ((List<object>)wake["pins"]).Count > 0) return Direct(file);
            markFile = Path.Combine(dir, "sleeper.json");
            try { Write("sleeper.json", "{\"pid\":" + Process.GetCurrentProcess().Id + ",\"at\":" + startedAt + "}\n"); }
            catch (Exception) { /* no mark: the broker may start a second helper, which the mutex ends */ }
            AppDomain.CurrentDomain.ProcessExit += (s, a) => Unmark();

            lookTimer = new System.Threading.Timer(delegate { Look(); }, null, Timeout.Infinite, Timeout.Infinite);
            WatchFiles(Seen);
            Log("started (pid " + Process.GetCurrentProcess().Id + ")");
            Look();
            Watch();
            Unmark();
            return 0;
        }

        static void WatchFiles(Action<string> changedFile)
        {
            try
            {
                // run-state.json (the app starts), work-state.json (what is needed), the wake file and the removal mark (the company goes): one
                // watch on <data> itself
                watcher = new FileSystemWatcher(dir);
                watcher.NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size;
                FileSystemEventHandler changed = (s, a) => changedFile(a.Name);
                watcher.Changed += changed; watcher.Created += changed; watcher.Deleted += changed;
                watcher.Renamed += (s, a) => { changedFile(a.OldName); changedFile(a.Name); };
                watcher.Error += (s, a) => { changedFile(wakeName); };
                watcher.EnableRaisingEvents = true;
            }
            catch (Exception) { /* no watch: the helper waits on; a wake while the app runs changes nothing (single instance, in the background) */ }
        }

        /// A file in <data> changed: the app's run state ends the helper while the app runs, a new run or work state is looked at, and the wake
        /// file or the mark ends it once the company is gone.
        static void Seen(string name)
        {
            if (string.IsNullOrEmpty(name)) return;
            bool run = string.Equals(name, "run-state.json", StringComparison.OrdinalIgnoreCase);
            if (run && Running()) End();
            else if (run || string.Equals(name, "work-state.json", StringComparison.OrdinalIgnoreCase)) lookTimer.Change(ChangedMs, Timeout.Infinite);
            else if (string.Equals(name, wakeName, StringComparison.OrdinalIgnoreCase) || string.Equals(name, Life.RemovedFile, StringComparison.OrdinalIgnoreCase)) { if (Gone()) End(); }
        }

        static string Iso(double at)
        {
            if (!(Math.Abs(at) < 2.5e14)) return at.ToString("R", CultureInfo.InvariantCulture); // no date (DateTime ends with the year 9999)
            return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(at).ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
        }

        /// Is the company needed (Life.NeedOf)? Only an unconditional start ends the wait without a running mark.
        static void Look()
        {
            bool restOnly;
            lock (lookGate)
            {
                if (ended || starting) return;
                if (Running() || Gone()) { End(); return; }
                StayAwake();
                long now = NowMs();
                // a start whose time has come is kept: without a run state the rule takes a time that just passed for an old one
                if (armed == null || now < armed.At || armed.Why == "files") // recheck rest even at the file slot: Quit cancels it
                {
                    Dictionary<string, object> work = Map(Read("work-state.json"));
                    // Hold back only the file slot in this snapshot: earlier scheduled work must still win.
                    if (now < retryFilesAt && MiniJson.Num(work, "filesAt") < retryFilesAt) work["filesAt"] = (double)retryFilesAt;
                    double? nextDue = MiniJson.Num(Map(Read("next-due.json")), "at");
                    armed = Life.NeedOf(work, nextDue, RunState(), now, since);
                    if (armed == null)
                    {
                        // A missed change or failed read after a conditional start need not be followed by another change.
                        if (retryFilesAt > 0) lookTimer.Change(Life.DueTickMs, Timeout.Infinite);
                        return;
                    }
                    armedWhat = armed.Why == "open" ? "open work" : armed.Why == "files" ? "files" : "scheduled work of " + Iso((work != null ? MiniJson.Num(work, "next") : nextDue).Value);
                }
                if (now < armed.At)
                {
                    string plan = armedWhat + " starts the app at " + Iso(armed.At);
                    if (plan != planned) Log(plan);
                    planned = plan;
                    lookTimer.Change(Life.DueDelay(armed.At, now), Timeout.Infinite);
                    return;
                }
                restOnly = armed.Why == "files";
                Log(armedWhat + ": starting the app");
            }
            if (!StartApp(restOnly)) return;
            Thread.Sleep(1000);
            End();
        }

        /// A timing in ms from the environment (tests shorten it), else `fallback`; only 200 ms to 1 h are taken.
        static int TimingSwitch(string name, int fallback)
        {
            int value;
            string text = Environment.GetEnvironmentVariable(name);
            return text != null && int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out value) && value >= 200 && value <= 3600000 ? value : fallback;
        }


        static ProcessStartInfo StartInfo(string args)
        {
            ProcessStartInfo info = new ProcessStartInfo(appExe, args);
            info.UseShellExecute = false;
            info.WorkingDirectory = Path.GetDirectoryName(appExe);
            // the helper's own GC settings (set by whoever started it) are not the app's: its .NET children (PowerShell …) keep their defaults
            if (info.EnvironmentVariables["COMPlus_gcConcurrent"] == "0") info.EnvironmentVariables.Remove("COMPlus_gcConcurrent");
            if (info.EnvironmentVariables["COMPlus_GCgen0size"] == "100000") info.EnvironmentVariables.Remove("COMPlus_GCgen0size");
            return info;
        }

        static int Direct(string file)
        {
            string script = Path.Combine(Path.GetDirectoryName(appExe), "resources", "app.asar.unpacked", "app", "sleeper.mjs");
            if (!File.Exists(script)) throw new FileNotFoundException();
            var args = new StringBuilder(Life.Quote(script)).Append(' ').Append(Life.Quote(file)).Append(" --");
            foreach (string arg in appArgs) args.Append(' ').Append(Life.Quote(arg));
            var info = StartInfo(args.ToString());
            info.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
            info.CreateNoWindow = true;
            using (var child = Process.Start(info))
            {
                // Node owns the pid mark and the only schedule. Windows needs us just for power;
                // while resting on battery keep checking in case the person plugs this PC in.
                WatchFiles(name => { if (string.Equals(name, "run-state.json", StringComparison.OrdinalIgnoreCase)) StayAwake(); });
                Procs.Trim();
                try
                {
                    do { StayAwake(); } while (!child.WaitForExit(60000));
                    return child.ExitCode;
                }
                finally { ended = true; StayAwake(); }
            }
        }

        /// Work that is due has its own timer (Look). Also check for missed changes.
        static void Watch()
        {
            int probeMs = TimingSwitch("AUTARK_WAKE_PROBE_MS", 60000);
            Procs.Trim();
            while (!endSignal.WaitOne(probeMs)) Look();
        }

    }
}
