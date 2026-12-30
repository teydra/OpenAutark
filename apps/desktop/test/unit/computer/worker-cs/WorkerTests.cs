// The broker worker's connections (resources/broker/Worker.cs, Listen), compiled by test/unit/computer/broker-worker.test.ts
// through run.ps1 and run on a pipe name of its own: the installed broker is never touched. Prints "PASS <name>" or
// "FAIL <name>: <why>" per case and exits 1 on any failure. No request is sent, so nothing reaches the screen.

using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Security.Principal;
using System.Threading;

namespace AutarkBroker
{
    /// Broker.cs's Program.Log, which the worker calls (the tests compile it without the service).
    public static class Program { public static void Log(string line) { } }

    public static class WorkerTests
    {
        static int failed;
        static volatile string ended;

        static void Case(string name, Func<string> body)
        {
            string why;
            try { why = body(); } catch (Exception e) { why = e.GetType().Name + ": " + e.Message; }
            if (ended != null) why = "the worker ended: " + ended;
            if (why == null) Console.WriteLine("PASS " + name);
            else { failed++; Console.WriteLine("FAIL " + name + ": " + why); }
        }

        static NamedPipeClientStream Connect(string name)
        {
            NamedPipeClientStream client = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
            client.Connect(5000);
            return client;
        }

        static bool Greeted(NamedPipeClientStream client)
        {
            string line = new StreamReader(client).ReadLine();
            return line != null && line.Contains("\"nonce\"");
        }

        public static int Main()
        {
            string name = "AutarkBrokerTest-" + Guid.NewGuid().ToString("N");
            Thread worker = new Thread(() =>
            {
                try { Worker.Listen(name, WindowsIdentity.GetCurrent().User); ended = "without an error"; }
                catch (Exception e) { ended = e.GetType().Name + ": " + e.Message; }
            });
            worker.IsBackground = true;
            worker.Start();

            Case("eight companies are connected at once and each is greeted", () =>
            {
                List<NamedPipeClientStream> clients = new List<NamedPipeClientStream>();
                try
                {
                    for (int i = 1; i <= 8; i++)
                    {
                        NamedPipeClientStream client = Connect(name);
                        clients.Add(client);
                        if (!Greeted(client)) return "company " + i + " got no greeting";
                    }
                    return null;
                }
                finally { foreach (NamedPipeClientStream client in clients) client.Dispose(); }
            });
            Case("clients that leave at once do not end it for the next one", () =>
            {
                for (int i = 0; i < 400; i++) Connect(name).Dispose();
                using (NamedPipeClientStream client = Connect(name)) return Greeted(client) ? null : "no greeting";
            });

            Console.WriteLine(failed == 0 ? "ALL PASS" : failed + " FAILED");
            return failed == 0 ? 0 : 1;
        }
    }
}
