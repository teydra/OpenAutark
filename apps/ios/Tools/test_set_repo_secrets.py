"""Offline test of the one-time setup helper: nothing is written without --apply or when the check fails.
Run: python3 apps/ios/Tools/test_set_repo_secrets.py"""
import io
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import set_repo_secrets as s
from testflight_material import REQUIRED, InvalidMaterial

ENV_URL = "https://api.github.com/repos/teydra/OpenAutark/environments/ios-release"
TEYDRA_ID = 4242  # stand-in; the helper asks GitHub for the real id of the reviewer


class Setup(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.argv = []
        for option in s.FILES:
            path = Path(folder.name, option)
            path.write_bytes(b"canary-file-" + option.encode())
            self.argv += ["--" + option.replace("_", "-"), str(path)]
        environment = mock.patch.dict(os.environ, {"APPLE_TEAM_ID": "ABCDEFGHIJ", "ASC_KEY_ID": "1234567890",
                                                   "ASC_ISSUER_ID": "issuer", s.PASSWORD: "canary-password"})
        environment.start()
        self.addCleanup(environment.stop)

    @staticmethod
    def github(branches=("main",), reviewers=((TEYDRA_ID, "User"),), bypass=False):
        """A stand-in for the GitHub API: the environment as GitHub reports it after the PUT."""
        def answer(method, url, tok, body=None):
            if url == "https://api.github.com/users/teydra":
                return {"id": TEYDRA_ID, "login": "teydra"}
            if url.endswith("/deployment-branch-policies") and method == "GET":
                return {"branch_policies": [{"name": b, "type": "branch"} for b in branches]}
            if url == ENV_URL and method == "GET":
                return {"can_admins_bypass": bypass, "protection_rules": [
                    {"type": "branch_policy"},
                    {"type": "required_reviewers", "prevent_self_review": False,
                     "reviewers": [{"type": kind, "reviewer": {"id": rid}} for rid, kind in reviewers]}]}
            if url.endswith("/public-key"):
                return {"key": "k", "key_id": "1"}
            return {}
        return answer

    def run_main(self, extra=(), validate=lambda values: None, github=None):
        out = io.StringIO()
        with mock.patch.object(s, "call") as call, mock.patch.object(s, "token", return_value="canary-token"), \
                mock.patch.object(s, "seal", return_value="sealed"), redirect_stdout(out):
            call.side_effect = github or self.github()
            code = s.main([*self.argv, *extra], validate=validate)
        return code, call, out.getvalue()

    def refused(self, message, github):
        """The helper stops with message and has not written a single secret."""
        with mock.patch.object(s, "call") as call, mock.patch.object(s, "token", return_value="canary-token"), \
                mock.patch.object(s, "seal", return_value="sealed"), redirect_stdout(io.StringIO()), \
                self.assertRaisesRegex(SystemExit, message):
            call.side_effect = github
            s.main([*self.argv, "--apply"], validate=lambda values: None)
        self.assertFalse(any("/secrets/" in c.args[1] for c in call.call_args_list))

    def test_the_names_are_exactly_what_the_workflow_reads(self):
        self.assertEqual(sorted([*s.FILES.values(), *s.FROM_ENV, s.PASSWORD]), sorted(REQUIRED))

    def test_without_apply_nothing_is_written(self):
        code, call, out = self.run_main()
        self.assertEqual((code, call.call_count), (0, 0))
        self.assertNotIn("canary", out)

    def test_apply_writes_each_secret_once(self):
        code, call, out = self.run_main(["--apply"])
        self.assertEqual(code, 0)
        secret_puts = [c.args[1] for c in call.call_args_list if c.args[0] == "PUT" and "/secrets/" in c.args[1]]
        self.assertEqual(sorted(url.rsplit("/", 1)[1] for url in secret_puts), sorted(REQUIRED))
        for url in secret_puts:  # into the environment, never the repository's Actions secrets
            self.assertTrue(url.startswith("https://api.github.com/repos/teydra/OpenAutark/environments/ios-release/secrets/"), url)
        self.assertNotIn("canary", out)

    def test_apply_limits_the_environment_to_main_before_any_secret(self):
        code, call, _ = self.run_main(["--apply"])
        self.assertEqual(code, 0)
        calls = [(c.args[0], c.args[1]) for c in call.call_args_list]
        put = next(c for c in call.call_args_list if c.args[:2] == ("PUT", ENV_URL))
        self.assertEqual(put.args[3], {
            "reviewers": [{"type": "User", "id": TEYDRA_ID}], "prevent_self_review": False, "can_admins_bypass": False,
            "deployment_branch_policy": {"protected_branches": False, "custom_branch_policies": True}})
        first_secret = next(i for i, (_, url) in enumerate(calls) if "/secrets/" in url)
        self.assertLess(calls.index(("PUT", ENV_URL)), first_secret)
        self.assertLess(calls.index(("GET", ENV_URL)), first_secret)  # the protection is read back before any secret

    def test_main_rule_is_added_when_missing(self):
        code, call, _ = self.run_main(["--apply"], github=self.github(branches=()))
        self.assertEqual(code, 0)
        posts = [(c.args[1], c.args[3]) for c in call.call_args_list if c.args[0] == "POST"]
        self.assertEqual(posts, [(ENV_URL + "/deployment-branch-policies", {"name": "main", "type": "branch"})])

    def test_an_environment_open_to_other_branches_gets_no_secret(self):
        self.refused("also allows feature/x", self.github(branches=("main", "feature/x")))

    def test_an_environment_without_exactly_teydra_as_reviewer_gets_no_secret(self):
        self.refused("exactly teydra as reviewer", self.github(reviewers=()))
        self.refused("exactly teydra as reviewer", self.github(reviewers=((TEYDRA_ID, "User"), (7, "User"))))
        self.refused("exactly teydra as reviewer", self.github(reviewers=((TEYDRA_ID, "Team"),)))

    def test_an_environment_admins_can_bypass_gets_no_secret(self):
        self.refused("admins can still bypass", self.github(bypass=True))
        self.refused("admins can still bypass", self.github(bypass=None))

    def test_failed_check_writes_nothing(self):
        def refuse(values):
            raise InvalidMaterial("static reason")
        with mock.patch.object(s, "call") as call, self.assertRaisesRegex(SystemExit, "not written: static reason"):
            s.main([*self.argv, "--apply"], validate=refuse)
        call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
