"""The timer of the brake: what it writes down and when it raises an alarm. No network.   python -I test/timer_test.py"""
import datetime
import importlib.util
import os
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("timer", os.path.join(os.path.dirname(os.path.abspath(__file__)), "../guard/timer.py"))
timer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(timer)
START = datetime.datetime(2026, 12, 24, 10, 0, tzinfo=datetime.timezone.utc)


class Timer(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.asked, self.minute = [], 0

    def run_with(self, code, text="open: 5 calls", after=5):
        self.minute += after

        def fake(command, **_):
            self.asked.append(command[-1])
            if isinstance(code, Exception):
                raise code
            return subprocess.CompletedProcess(command, code, text.encode())
        return timer.one_run(self.dir.name, ["x"], run=fake, now=START + datetime.timedelta(minutes=self.minute))

    def alarms(self):
        return [f.split("-", 3)[3][:-4] for f in sorted(os.listdir(os.path.join(self.dir.name, "alarm")))]

    def test_quiet_runs_only_leave_lines(self):
        for _ in range(4):
            self.run_with(0)
        self.assertEqual(self.alarms(), [])
        with open(os.path.join(self.dir.name, "log.txt"), encoding="utf-8") as f:
            self.assertEqual(len(f.readlines()), 4)

    def test_failures_are_counted_told_and_ended(self):
        for code in (1, OSError("no wsl"), subprocess.TimeoutExpired("x", 200), 12, 0, 0):
            self.run_with(code)
        self.assertEqual(self.asked, ["0", "1", "2", "3", "4", "0"])
        self.assertEqual(self.alarms(), ["failing", "works-again"])

    def test_a_long_failure_is_told_again(self):
        for _ in range(144):
            self.run_with(1, "FAILED: x")
        self.assertEqual(len(self.alarms()), 4)  # 2, 12, 72, 144

    def test_switches_blind_closing_and_gaps_are_told(self):
        self.run_with(10, "RESTS (changed now): 30000")
        self.run_with(0, after=41)
        for text in ("FAILED", "FAILED", "RESTS (changed now): not read"):
            self.run_with(12 if "RESTS" in text else 1, text)
        self.assertEqual(self.alarms(), ["switched", "missing-runs", "failing", "closed-blind"])

    def test_a_torn_state_counts_as_failed(self):
        with open(os.path.join(self.dir.name, "state.json"), "w", encoding="utf-8") as f:
            f.write("{")
        self.run_with(0)
        self.assertEqual(self.asked, ["2"])


if __name__ == "__main__":
    unittest.main()
