// Windows scheduler: shared need decisions, file parsing, lifetime, command line and power policy.

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using AutarkWake;

namespace AutarkWakeTests
{
    public static class WakeHelperTests
    {
        static int failed;
        const long Now = 1800000000000L;

        static void Case(string name, Func<string> body)
        {
            string why;
            try { why = body(); } catch (Exception e) { why = e.GetType().Name + ": " + e.Message; }
            if (why == null) Console.WriteLine("PASS " + name);
            else { failed++; Console.WriteLine("FAIL " + name + ": " + why); }
        }

        static string Expect(object actual, object expected, string what)
        {
            return Equals(actual, expected) ? null : what + ": expected " + (expected ?? "null") + ", got " + (actual ?? "null");
        }

        static string Ok(bool condition, string what) { return condition ? null : what; }

        // ---- when the company is needed ------------------------------------------------------------------------------------------
        static string Work(string open, long? next = null, long at = Now - 62 * 60000) { return "{\"v\":1,\"at\":" + at + ",\"open\":" + open + ",\"next\":" + (next == null ? "null" : next.ToString()) + "}"; }
        static string Run(string state, string by, long at, string more = "") { return "{\"state\":\"" + state + "\",\"at\":" + at + (by == null ? ",\"pid\":7" : ",\"by\":\"" + by + "\"") + more + "}"; }

        static Need NeedOf(string work, double? nextDue, string run, long now, long since)
        {
            return Life.NeedOf(work == null ? null : MiniJson.Parse(work) as Dictionary<string, object>, nextDue, RunStateFile.Parse(run), now, since);
        }

        static string Shown(Need need) { return need == null ? "closed" : need.Why + " " + need.At.ToString("R", CultureInfo.InvariantCulture); }

        static string Needs(string work, long? nextDue, string run, string why, long at, string what)
        {
            return Expect(Shown(NeedOf(work, nextDue, run, Now, Now - 2 * 60000)), why == null ? "closed" : why + " " + at, what);
        }

        // ---- the meeting server's last address -----------------------------------------------------------------------------------
        static Dictionary<string, object> FileOf(string text) { try { return MiniJson.Parse(text) as Dictionary<string, object>; } catch (Exception) { return null; } }

        /// The same inputs against both twins: each line is [work-state.json, next-due.json's at, run-state.json, now, since, what needOf in
        /// shared/model/company-need.ts answered]; wake-helper.test.ts writes them and run.ps1 hands them in.
        public static int Twins(string[] lines)
        {
            int differ = 0;
            foreach (string line in lines)
            {
                List<object> row = (List<object>)MiniJson.Parse(line);
                string got = Shown(NeedOf((string)row[0], (double?)row[1], (string)row[2], (long)(double)row[3], (long)(double)row[4]));
                if (got != (string)row[5] && ++differ <= 5) Console.WriteLine("FAIL twins: " + line + " but C# says " + got);
            }
            Console.WriteLine("TWINS " + lines.Length + " cases, " + differ + " differ");
            return differ == 0 ? 0 : 1;
        }

        public static int Main()
        {
            // ---- JSON ------------------------------------------------------------------------------------------------------------
            Case("json: objects, arrays, numbers, escapes and unicode", () =>
            {
                Dictionary<string, object> map = MiniJson.Parse("{\"a\":[1,2.5,-3e2,true,false,null],\"s\":\"x\\n\\u00e4\\\"\\\\\",\"o\":{}}") as Dictionary<string, object>;
                List<object> list = (List<object>)map["a"];
                return Expect(list.Count, 6, "count") ?? Expect(list[2], -300.0, "exp") ?? Expect(map["s"], "x\n\u00e4\"\\", "string") ?? Expect(list[5], null, "null");
            });
            Case("json: broken text is refused", () =>
            {
                foreach (string bad in new string[] { "", "{", "{\"a\":}", "[1,]", "{\"a\":1} x", "'a'", "{\"a\":\"\u0001\"}", "nul", "{1:2}" })
                {
                    try { MiniJson.Parse(bad); return "accepted: " + bad; } catch (FormatException) { }
                }
                return null;
            });
            Case("json: nesting is bounded", () =>
            {
                string deep = new string('[', 200) + new string(']', 200);
                try { MiniJson.Parse(deep); return "accepted"; } catch (FormatException) { return null; }
            });
            Case("json: numbers print like JavaScript for integers; strings are quoted", () =>
                Expect(MiniJson.Number(1800000000000.0), "1800000000000", "int") ?? Expect(MiniJson.Number(1.5), "1.5", "fraction") ?? Expect(MiniJson.Quote("a\"b\\c\n"), "\"a\\\"b\\\\c\\u000a\"", "quote"));

            Case("life: the app runs when run-state says running with a live pid (or without a pid)", () =>
            {
                Func<long, bool> alive = pid => pid == 42;
                return Ok(Life.AppRunning(RunStateFile.Parse("{\"state\":\"running\",\"pid\":42}"), alive), "live")
                    ?? Ok(!Life.AppRunning(RunStateFile.Parse("{\"state\":\"running\",\"pid\":43}"), alive), "dead pid after a Task Manager kill")
                    ?? Ok(Life.AppRunning(RunStateFile.Parse("{\"state\":\"running\"}"), alive), "no pid")
                    ?? Ok(!Life.AppRunning(RunStateFile.Parse("{\"state\":\"quit\",\"pid\":42}"), alive), "quit")
                    ?? Ok(!Life.AppRunning(null, alive), "no file") ?? Ok(!Life.AppRunning(RunStateFile.Parse("junk"), alive), "junk");
            });
            Case("life: another helper only counts when it lives and is not this process", () =>
                Ok(!Life.OtherHelper(null, 1, p => true), "no mark") ?? Ok(!Life.OtherHelper(5, 5, p => true), "own mark") ?? Ok(!Life.OtherHelper(6, 5, p => false), "dead") ?? Ok(Life.OtherHelper(6, 5, p => true), "live"));
            Case("life: it holds the PC awake while the company rests and asked for it, on mains power (unknown counts as mains) – not on battery, not once it no longer rests", () =>
            {
                Func<string, int, bool> holds = (run, line) => Life.HoldAwake(run == null ? null : RunStateFile.Parse(run), line);
                string rest = Run("quit", "rest", Now, ",\"awake\":true");
                return Ok(holds(rest, 1), "mains") ?? Ok(holds(rest, 255), "unknown") ?? Ok(holds(rest, -1), "Windows did not say") ?? Ok(!holds(rest, 0), "battery")
                    ?? Ok(!holds(Run("quit", "rest", Now), 1), "a rest that did not ask") ?? Ok(!holds(Run("quit", "rest", Now, ",\"awake\":\"true\""), 1), "a damaged ask")
                    ?? Ok(!holds(Run("quit", "person", Now), 1), "turned into the person's quit") ?? Ok(!holds(Run("quit", "person", Now, ",\"awake\":true"), 1), "the word is 'rest'")
                    ?? Ok(!holds(Run("running", "rest", Now, ",\"awake\":true"), 1), "the app runs") ?? Ok(!holds(null, 1), "no file") ?? Ok(!holds("junk", 1), "junk");
            });
            // ---- when the company is needed: the cases of test/unit/shared/company-need.test.ts, in its order ------------------------
            const long Min = 60000, Boot = Now - 2 * Min; // the PC started two minutes ago
            string killedLong = Run("running", null, Boot - 600 * Min), offLong = Run("quit", "system", Boot - 600 * Min), quitNow = Run("quit", "person", Now - Min);
            Case("need: a company with nothing to do stays closed", () =>
                Needs(null, null, null, null, 0, "no files") ?? Needs(Work("false"), null, Run("running", null, Boot - 60 * Min), null, 0, "killed")
                    ?? Needs(Work("false"), null, Run("quit", "system", Boot - Min), null, 0, "off") ?? Needs(Work("false"), null, Run("quit", "person", Boot - Min), null, 0, "quit"));
            Case("need: open work starts it at once after a restart, a power cut, a kill – and after a quit from before the restart", () =>
                Needs(Work("true"), null, Run("quit", "system", Boot - Min), "open", Now, "restart") ?? Needs(Work("true"), null, killedLong, "open", Now, "power cut")
                    ?? Needs(Work("true"), null, Run("quit", "person", Boot - 60 * Min), "open", Now, "a quit before the restart") ?? Needs(Work("true"), null, Run("running", null, Now - Min), "open", Now, "kill"));
            Case("need: closing has to close – after the person's quit open work waits, a due time comes after the settle time", () =>
                Needs(Work("true"), null, quitNow, null, 0, "open work waits") ?? Needs(Work("true", Now + Min), null, quitNow, "due", Now - Min + Life.PersonSettleMs, "soon")
                    ?? Needs(Work("false", Now + 60 * Min), null, quitNow, "due", Now + 60 * Min, "later"));
            Case("need: a time that passed while the PC was off starts it now; one the running app already had does not", () =>
                Needs(Work("false", Now - 300 * Min), null, offLong, "due", Now, "five hours late") ?? Needs(Work("false", Boot - 601 * Min), null, offLong, null, 0, "before the quit")
                    ?? Needs(Work("false", Now - Min), null, null, null, 0, "no run state"));
            Case("need: a time the app never got to, because it ended while it was starting for it, is still to come – until its runtime wrote a later word", () =>
            {
                long due = Now - 10000, start = due + 2000;
                string missed = Work("false", due), thirdEnd = Run("running", null, start, ",\"fails\":2");
                return Needs(missed, null, Run("running", null, start), "due", Now, "killed") ?? Needs(missed, null, thirdEnd, "due", start + Life.CrashWindowMs, "held, not lost")
                    ?? Expect(Shown(NeedOf(missed, null, thirdEnd, Now, start + 1)), "due " + Now, "the PC restarted meanwhile")
                    ?? Needs(missed, null, Run("quit", "system", start), "due", Now, "off") ?? Needs(missed, null, Run("quit", "person", start), "due", start + Life.PersonSettleMs, "quit")
                    ?? Needs(Work("false", due, due + 1), null, Run("running", null, start), null, 0, "its runtime was up") ?? Needs("{\"open\":false,\"next\":" + due + "}", null, Run("running", null, start), null, 0, "a word without its time");
            });
            Case("need: without a work state next-due.json of an older version counts; with one it does not", () =>
                Needs(null, Now + 9 * Min, offLong, "due", Now + 9 * Min, "older version") ?? Needs(null, null, offLong, null, 0, "no time") ?? Needs(Work("false"), Now + 9 * Min, offLong, null, 0, "a work state"));
            Case("need: an update keeps its time, then open work goes on", () => Needs(Work("true"), null, Run("quit", "update", Now - Min), "open", Now - Min + Life.UpdateGraceMs, "update"));
            Case("need: from the third unexpected end in a row every start waits – 30 minutes, then twice as long each time, at most 8 hours", () =>
            {
                Func<int, string> fails = n => Run("running", null, Now - Min, ",\"fails\":" + n);
                return Needs(Work("true"), null, fails(1), "open", Now, "two ends") ?? Needs(Work("true"), null, fails(2), "open", Now - Min + 30 * Min, "three") ?? Needs(Work("true"), null, fails(3), "open", Now - Min + 60 * Min, "four")
                    ?? Needs(Work("true"), null, fails(6), "open", Now - Min + 480 * Min, "seven") ?? Needs(Work("true"), null, fails(40), "open", Now - Min + 480 * Min, "at most") ?? Needs(Work("false", Now + Min), null, fails(2), "due", Now - Min + Life.CrashWindowMs, "a due time too")
                    ?? Needs(Work("true"), null, Run("quit", "launcher", Now - Min, ",\"capped\":" + (Now - Min)), "open", Now - Min + Life.CrashWindowMs, "capped")
                    ?? Needs(Work("true"), null, Run("running", null, Boot - Min, ",\"fails\":9"), "open", Now, "a restart of the PC begins anew");
            });
            Case("need: damaged values start nothing by mistake", () => Needs("{\"open\":\"yes\",\"next\":\"soon\"}", null, null, null, 0, "damaged"));
            Case("need: a clock set back – the person's quit still holds open work; a mark more than a day ahead holds nothing", () =>
                Needs(Work("true"), null, Run("quit", "person", Now + 60 * Min), null, 0, "an hour ahead") ?? Needs(Work("true", Now + 9 * Min), null, Run("quit", "person", Now + 60 * Min), "due", Now + 9 * Min, "a due time")
                    ?? Needs(Work("true"), null, Run("quit", "person", Now + Life.ClockSlipMs), "open", Now, "a day ahead"));
            Case("life: one timer runs at most a minute, so a time that came while the PC slept starts the app soon after", () =>
                Expect(Life.DueDelay(Now + 3600000.0, Now), 60000L, "the longest single timer") ?? Expect(Life.DueDelay(Now + 10000.0, Now), 10000L, "exact") ?? Expect(Life.DueDelay(Now - 5.0, Now), 0L, "never negative"));
            Case("life: command-line quoting follows CommandLineToArgvW", () =>
                Expect(Life.Quote("--company=company-2"), "--company=company-2", "plain") ?? Expect(Life.Quote("a b"), "\"a b\"", "space") ?? Expect(Life.Quote("a\"b"), "\"a\\\"b\"", "quote")
                    ?? Expect(Life.Quote("a b\\"), "\"a b\\\\\"", "trailing backslash") ?? Expect(Life.Quote(""), "\"\"", "empty"));
            Case("life: the company is gone when its folder or its wake file is missing or it is marked removed – a real company is not", () =>
            {
                string data = "C:\\Data\\company-7";
                Func<string, bool> folder = d => d == data;
                Func<string[], Func<string, bool>> files = names => f => Array.IndexOf(names, f) >= 0;
                string wake = System.IO.Path.Combine(data, "wake.json"), mark = System.IO.Path.Combine(data, "company-removed.json");
                return Ok(!Life.CompanyGone(data, "wake.json", folder, files(new[] { wake })), "a real company")
                    ?? Ok(Life.CompanyGone(data, "wake.json", d => false, files(new[] { wake })), "the folder is gone (moved to the recycle bin)")
                    ?? Ok(Life.CompanyGone(data, "wake.json", folder, files(new string[0])), "the wake file is gone")
                    ?? Ok(Life.CompanyGone(data, "wake.json", folder, files(new[] { wake, mark })), "marked removed")
                    ?? Ok(Life.CompanyGone("", "wake.json", folder, files(new[] { wake })), "no folder at all");
            });

            Console.WriteLine(failed == 0 ? "ALL PASS" : failed + " FAILED");
            return failed == 0 ? 0 : 1;
        }
    }
}
