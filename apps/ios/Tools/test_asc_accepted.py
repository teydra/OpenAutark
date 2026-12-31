#!/usr/bin/env python3
"""Offline test of asc_accepted.py against a fake API and a fake clock. Run: python3 apps/ios/Tools/test_asc_accepted.py"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import asc_accepted as a  # noqa: E402
from asc_preflight import ApiError  # noqa: E402

REFUSED = {"state": "FAILED", "errors": [{"code": "90626", "description": 'Invalid Siri Support. It cannot contain "siri"'}]}


def upload_of(version, state):
    return {"attributes": {"cfBundleVersion": "18", "cfBundleShortVersionString": version, "state": state}}


def api(upload=None, build=None, uploads_error=None):
    def get(path, params):
        if path == "/v1/apps/60/buildUploads":
            if uploads_error:
                raise ApiError(uploads_error, "{}")
            return {"data": [upload_of("0.3.77", REFUSED)] + ([upload_of("0.3.78", upload)] if upload else [])}
        assert path == "/v1/builds" and params["filter[version]"] == "18", path
        return {"data": [{"attributes": {"processingState": build}}] if build else []}
    return get


class Verdict(unittest.TestCase):
    def ask(self, **kw):
        return a.verdict(api(**kw), "60", "0.3.78", "18")

    def test_only_valid_counts_as_accepted(self):
        self.assertIs(self.ask(upload={"state": "COMPLETE"}, build="VALID")[0], True)
        for upload, build in [(None, None), ({"state": "PROCESSING"}, None), ({"state": "COMPLETE"}, None),
                              ({"state": "COMPLETE"}, "PROCESSING")]:
            self.assertIsNone(self.ask(upload=upload, build=build)[0], (upload, build))

    def test_refusal_carries_apples_words(self):
        self.assertEqual(self.ask(upload=REFUSED), (False, ['90626: Invalid Siri Support. It cannot contain "siri"']))
        self.assertIs(self.ask(upload={"state": "COMPLETE"}, build="INVALID")[0], False)

    def test_a_key_that_may_not_read_uploads_still_sees_the_build(self):
        self.assertIs(self.ask(uploads_error=403, build="VALID")[0], True)
        self.assertIsNone(self.ask(uploads_error=403)[0])


class Wait(unittest.TestCase):
    def run_wait(self, answers, minutes=2):
        now, answers = [0.0], list(answers)

        def ask():
            answer = answers.pop(0) if len(answers) > 1 else answers[0]
            if isinstance(answer, Exception):
                raise answer
            return answer
        return a.wait(ask, minutes, clock=lambda: now[0], sleep=lambda s: now.__setitem__(0, now[0] + s))

    def test_goes_on_over_errors_until_the_answer(self):
        answers = [OSError("down"), ApiError(500, "{}"), (None, ["x"]), (True, ["build VALID"])]
        self.assertEqual(self.run_wait(answers), (True, ["build VALID"]))

    def test_no_answer_in_time_is_red(self):
        accepted, lines = self.run_wait([(None, ["build PROCESSING"])])
        self.assertIs(accepted, False)
        self.assertIn("within 2 minutes (build PROCESSING)", lines[0])


if __name__ == "__main__":
    unittest.main()
