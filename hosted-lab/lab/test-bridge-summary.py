import runpy
import unittest
from pathlib import Path

render = runpy.run_path(Path(__file__).with_name("bridge-summary.py"))["render"]


class BridgeSummaryTests(unittest.TestCase):
    def report(self, verdict, lines=()):
        return list(render(lines, verdict))[1:]

    def test_strict_failure_even_if_bridges_pass(self):
        lines = ("check=memory_content count=1", "check=settings_content count=1",
                 "check=wake_retained count=0", "check=wake_run_evidence count=1")
        self.assertEqual(self.report("FAIL", lines), [
            "- memory_content: 1", "- settings_content: 1", "- wake_retained: 0",
            "- wake_run_evidence: 1", "- Strict DB verdict: FAIL"])

    def test_db_pass_independent_of_missing_bridge(self):
        lines = ("check=memory_content count=0", "check=settings_content count=1")
        self.assertIn("- memory_content: 0", self.report("PASS", lines))
        self.assertIn("- Strict DB verdict: PASS", self.report("PASS", lines))

    def test_early_failure_is_not_zero_or_a_db_pass(self):
        self.assertEqual(self.report("NOT_RUN")[-1], "- Strict DB verdict: NOT_RUN")
        self.assertEqual(sum("not measured" in line for line in self.report("NOT_RUN")), 4)

    def test_rejects_raw_data_unknown_fields_and_duplicate_markers(self):
        lines = ("sample raw /private/path", "check=memory_content count=1 sample-id",
                 "check=settings_content count=9", "check=wake_retained count=1",
                 "check=wake_retained count=0", "check=sample_id count=1")
        self.assertEqual(self.report("sample-id", lines), [
            "- memory_content: not measured", "- settings_content: not measured",
            "- wake_retained: invalid", "- wake_run_evidence: not measured",
            "- Strict DB verdict: ERROR"])


if __name__ == "__main__":
    unittest.main()
