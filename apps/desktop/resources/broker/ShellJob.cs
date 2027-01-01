// Standalone role of the signed resource. Same token as its caller; no service or IPC.
// It also keeps a command from using up the PC's memory (31.12.2026: a test took 13 GB within seconds and Autark's runtime
// died with it): the job may only grow while Windows has more than `keep` bytes of commit left, and past half of the PC's RAM
// only into RAM that is free. Commit alone is not enough: the page file grows with the command, and until it is full every
// program stands still (measured: two minutes). Windows holds the limit itself, for the whole tree and between two readings;
// the command's next allocation then fails, not the runtime's.
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace AutarkBroker
{
    internal static class ShellJob
    {
        internal const string Role = "shell-job-v2"; // <role> <least> <keep> <program> [arguments]
        internal const string Capability = "autark-shell-job-v2";
        const uint KillOnClose = 0x2000, JobMemoryLimit = 0x200, WaitTimeout = 258;

        internal static int Run(string[] args)
        {
            ulong least, keep;
            if (args.Length < 4 || !ulong.TryParse(args[1], out least) || !ulong.TryParse(args[2], out keep) || !Path.IsPathRooted(args[3])) return 2;
            try { return Launch(args, least, keep); }
            catch (Win32Exception e)
            {
                Console.Error.WriteLine("Could not start or wait for the Windows shell job (Win32 " + e.NativeErrorCode + ").");
                return 1;
            }
        }

        static int Launch(string[] args, ulong least, ulong keep)
        {
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw LastError();
            var jobGate = new object();
            var child = new ProcessInfo();
            IntPtr port = IntPtr.Zero, attributes = IntPtr.Zero, jobs = IntPtr.Zero, handles = IntPtr.Zero;
            bool initialized = false;
            IntPtr input = new IntPtr(-1), output = IntPtr.Zero, error = IntPtr.Zero;
            try
            {
                var limits = new ExtendedLimits();
                limits.Basic.Flags = KillOnClose; // no breakaway
                if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits))) throw LastError();
                LimitMemory(job, ref limits, least, keep, false);
                port = CreateIoCompletionPort(new IntPtr(-1), IntPtr.Zero, IntPtr.Zero, 1);
                var link = new JobPort { Key = job, Port = port };
                bool listening = port != IntPtr.Zero && SetInformationJobObject(job, 7, ref link, (uint)Marshal.SizeOf(link));

                // The shell receives NUL, never this lifetime pipe. EOF means our runtime disappeared.
                var parent = Console.OpenStandardInput();
                var watch = new Thread(() =>
                {
                    try { while (parent.ReadByte() != -1) { } }
                    catch (IOException) { }
                    lock (jobGate)
                    {
                        if (job == IntPtr.Zero) return; // the root already finished and the job is closed
                        TerminateJobObject(job, 1);
                        Environment.Exit(1); // KILL_ON_JOB_CLOSE also covers failure to terminate explicitly
                    }
                });
                watch.IsBackground = true;
                watch.Start();

                var security = new SecurityAttributes {
                    Length = Marshal.SizeOf(typeof(SecurityAttributes)), InheritHandle = 1
                };
                input = CreateFile("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero);
                if (input == new IntPtr(-1)) throw LastError();
                output = InheritableStdHandle(-11);
                error = InheritableStdHandle(-12);

                // Keep buffers alive through CreateProcess. Only the three stdio handles are inherited.
                jobs = Marshal.AllocHGlobal(IntPtr.Size);
                Marshal.WriteIntPtr(jobs, job);
                handles = Marshal.AllocHGlobal(3 * IntPtr.Size);
                Marshal.WriteIntPtr(handles, 0, input);
                Marshal.WriteIntPtr(handles, IntPtr.Size, output);
                Marshal.WriteIntPtr(handles, 2 * IntPtr.Size, error);
                IntPtr size = IntPtr.Zero;
                InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
                if (size == IntPtr.Zero) throw LastError();
                attributes = Marshal.AllocHGlobal(size);
                if (!InitializeProcThreadAttributeList(attributes, 2, 0, ref size)) throw LastError();
                initialized = true;
                if (!UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x2000D), jobs, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero)
                    || !UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x20002), handles, new IntPtr(3 * IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                    throw LastError(); // PROC_THREAD_ATTRIBUTE_JOB_LIST and HANDLE_LIST

                var startup = new StartupInfoEx { List = attributes };
                startup.Info.Size = Marshal.SizeOf(startup);
                startup.Info.Flags = 0x100; // STARTF_USESTDHANDLES
                startup.Info.Input = input;
                startup.Info.Output = output;
                startup.Info.Error = error;
                var command = new StringBuilder();
                for (int i = 3; i < args.Length; i++)
                {
                    if (i > 3) command.Append(' ');
                    Quote(command, args[i]);
                }
                // EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW. Job membership is atomic with
                // creation, even if the owner is killed during startup. Inherit cwd and environment.
                if (!CreateProcess(args[3], command, IntPtr.Zero, IntPtr.Zero, true, 0x08080000,
                    IntPtr.Zero, null, ref startup, out child)) throw LastError();
                uint waited;
                bool refused = false;
                do
                {
                    waited = WaitForSingleObject(child.Process, 250);
                    if (listening && !refused && MemoryRefused(port)) { refused = true; TellRefused(job); }
                    if (waited == WaitTimeout) LimitMemory(job, ref limits, least, keep, refused);
                } while (waited == WaitTimeout);
                if (waited != 0) throw LastError();
                uint code;
                if (!GetExitCodeProcess(child.Process, out code)) throw LastError();
                // Normal completion releases intentionally backgrounded children. Until this point
                // an abrupt broker death (cancel/timeout) closes the job and kills everything.
                // A shell that crashed, or failed once memory was refused, left nothing running on purpose: what it still
                // waited for would keep its memory with no limit any more (1.1.2027: a type check, 2.9 GB for 20 minutes).
                lock (jobGate)
                {
                    if (Crashed(code) || (refused && code != 0)) TerminateJobObject(job, code);
                    limits.Basic.Flags = 0;
                    if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits))) throw LastError();
                    CloseHandle(job);
                    job = IntPtr.Zero;
                }
                return unchecked((int)code);
            }
            finally
            {
                lock (jobGate)
                {
                    if (job != IntPtr.Zero) CloseHandle(job);
                    job = IntPtr.Zero;
                }
                if (child.Thread != IntPtr.Zero) CloseHandle(child.Thread);
                if (child.Process != IntPtr.Zero) CloseHandle(child.Process);
                if (initialized) DeleteProcThreadAttributeList(attributes);
                if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
                if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
                if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
                if (input != new IntPtr(-1)) CloseHandle(input);
                if (output != IntPtr.Zero) CloseHandle(output);
                if (error != IntPtr.Zero) CloseHandle(error);
                if (port != IntPtr.Zero) CloseHandle(port);
            }
        }

        // What the job holds plus what Windows still has, less `keep`: of commit, and of RAM once the job holds half of it.
        // Never under `least`, so a small command always runs. Once refused it gets no such half any more: when one of its processes
        // dies, the others would fill that again and again, and the PC stands still each time.
        // A reading that fails leaves the command without a memory limit, as before.
        static void LimitMemory(IntPtr job, ref ExtendedLimits limits, ulong least, ulong keep, bool refused)
        {
            var use = new MemoryUse();
            var pc = new MemoryStatus { Length = (uint)Marshal.SizeOf(typeof(MemoryStatus)) };
            bool known = QueryInformationJobObject(job, 28, ref use, (uint)Marshal.SizeOf(use), IntPtr.Zero) && GlobalMemoryStatusEx(ref pc);
            ulong commit = use.Now + pc.AvailableCommit, ram = use.Now + pc.AvailableRam;
            commit = commit > keep ? commit - keep : 0;
            ram = Math.Max(refused ? 0 : pc.TotalRam / 2, ram > keep ? ram - keep : 0);
            limits.JobMemory = new UIntPtr(Math.Max(least, Math.Min(commit, ram)));
            limits.Basic.Flags = known ? KillOnClose | JobMemoryLimit : KillOnClose;
            SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits));
        }

        // An NTSTATUS error, a failed HRESULT (.NET's FailFast) or an unhandled .NET exception; `exit -1` is none.
        static bool Crashed(uint code) { return code >= 0x80000000 && code < 0xF0000000; }

        static bool MemoryRefused(IntPtr port)
        {
            uint message;
            IntPtr key, process;
            while (GetQueuedCompletionStatus(port, out message, out key, out process, 0))
                if (message == 10) return true; // JOB_OBJECT_MSG_JOB_MEMORY_LIMIT
            return false;
        }

        // Said at once: the command may hang after it, and the turn that started it reads this either way.
        static void TellRefused(IntPtr job)
        {
            var use = new MemoryUse();
            QueryInformationJobObject(job, 28, ref use, (uint)Marshal.SizeOf(use), IntPtr.Zero);
            Console.Error.WriteLine("[Autark] Windows refused this command more memory: this PC is almost out of it, and Autark and other programs would fail next. The command held up to "
                + use.Peak / (1024 * 1024) + " MB. Its own error may follow or be missing. Run it in smaller pieces, or again when memory is free.");
        }

        // Backslashes before a quote (including the closing quote) must be doubled.
        static void Quote(StringBuilder result, string arg)
        {
            result.Append('"');
            int slashes = 0;
            foreach (char c in arg)
            {
                if (c == '\\') { slashes++; continue; }
                result.Append('\\', c == '"' ? 2 * slashes + 1 : slashes);
                result.Append(c);
                slashes = 0;
            }
            result.Append('\\', 2 * slashes);
            result.Append('"');
        }

        static IntPtr InheritableStdHandle(int id)
        {
            IntPtr self = GetCurrentProcess(), copy;
            if (!DuplicateHandle(self, GetStdHandle(id), self, out copy, 0, true, 2)) throw LastError();
            return copy;
        }

        static Win32Exception LastError() { return new Win32Exception(Marshal.GetLastWin32Error()); }

        [StructLayout(LayoutKind.Sequential)]
        struct SecurityAttributes { internal int Length; internal IntPtr Descriptor; internal int InheritHandle; }

        [StructLayout(LayoutKind.Sequential)]
        struct BasicLimits
        {
            internal long ProcessTime, JobTime;
            internal uint Flags;
            internal UIntPtr MinimumWorkingSet, MaximumWorkingSet;
            internal uint ActiveProcessLimit;
            internal UIntPtr Affinity;
            internal uint Priority, Scheduling;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimits
        {
            internal BasicLimits Basic;
            internal ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
            internal ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
            internal UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MemoryUse { internal ulong Now, Peak; } // JOBOBJECT_MEMORY_USAGE_INFORMATION, Windows 10 and later
        [StructLayout(LayoutKind.Sequential)]
        struct JobPort { internal IntPtr Key, Port; }
        [StructLayout(LayoutKind.Sequential)]
        struct MemoryStatus
        {
            internal uint Length, Load;
            internal ulong TotalRam, AvailableRam, TotalCommit, AvailableCommit, TotalVirtual, AvailableVirtual, AvailableExtended;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct StartupInfo
        {
            internal int Size;
            internal IntPtr Reserved, Desktop, Title;
            internal uint X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
            internal ushort Show, ReservedSize;
            internal IntPtr Reserved2, Input, Output, Error;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct StartupInfoEx { internal StartupInfo Info; internal IntPtr List; }
        [StructLayout(LayoutKind.Sequential)]
        struct ProcessInfo { internal IntPtr Process, Thread; internal uint ProcessId, ThreadId; }

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern IntPtr CreateJobObject(IntPtr security, string name);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits info, uint length);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool SetInformationJobObject(IntPtr job, int kind, ref JobPort info, uint length);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool QueryInformationJobObject(IntPtr job, int kind, ref MemoryUse info, uint length, IntPtr returned);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern IntPtr CreateIoCompletionPort(IntPtr file, IntPtr port, IntPtr key, uint threads);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool GetQueuedCompletionStatus(IntPtr port, out uint message, out IntPtr key, out IntPtr process, uint ms);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool TerminateJobObject(IntPtr job, uint code);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, IntPtr key, IntPtr value, IntPtr size, IntPtr prev, IntPtr retSize);
        [DllImport("kernel32.dll")]
        static extern void DeleteProcThreadAttributeList(IntPtr list);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern IntPtr CreateFile(string name, uint access, uint share, ref SecurityAttributes security, uint disposition, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        static extern bool CreateProcess(string image, StringBuilder command, IntPtr procAttributes, IntPtr threadAttributes,
            bool inherit, uint flags, IntPtr env, string cwd, ref StartupInfoEx startup, out ProcessInfo child);
        [DllImport("kernel32.dll")]
        static extern IntPtr GetCurrentProcess();
        [DllImport("kernel32.dll")]
        static extern IntPtr GetStdHandle(int id);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool DuplicateHandle(IntPtr sourceProcess, IntPtr source, IntPtr targetProcess, out IntPtr target, uint access, bool inherit, uint options);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern uint WaitForSingleObject(IntPtr handle, uint ms);
        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool GetExitCodeProcess(IntPtr process, out uint code);
        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);
    }
}
