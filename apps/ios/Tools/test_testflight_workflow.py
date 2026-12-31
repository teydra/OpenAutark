"""Structure rules of .github/workflows/testflight.yml and every script it runs, plus proof that each rule catches a
violation. Offline; needs PyYAML. Run: python3 apps/ios/Tools/test_testflight_workflow.py"""
import copy
import re
import unittest
from pathlib import Path

import yaml

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parents[2]
WORKFLOW = ROOT / ".github/workflows/testflight.yml"

DISTRIBUTION = {"IOS_DISTRIBUTION_P12_BASE64", "IOS_DISTRIBUTION_P12_PASSWORD", "IOS_APP_PROFILE_BASE64",
                "IOS_WIDGET_PROFILE_BASE64", "IOS_SHARE_PROFILE_BASE64"}
ASC = {"ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY_P8_BASE64"}
SIGNING = DISTRIBUTION | {"APPLE_TEAM_ID"}

# which script a step runs -> the only secrets it may receive (every other step receives none)
SECRETS_BY_PURPOSE = [
    ("testflight_material.py --scope all", SIGNING | ASC),
    ("testflight_material.py --scope signing", SIGNING),
    ("asc_preflight.py", ASC),
    ("testflight_signing.py install", SIGNING),
    ("archive-release.sh manual", {"APPLE_TEAM_ID"}),
    ("xcrun altool", ASC),
    ("asc_accepted.py", ASC),
]
FORBIDDEN = {
    "automatic provisioning": r"allowProvisioning|-authenticationKey",
    "signing API": r"/v1/(certificates|profiles|bundleIds|bundleIdCapabilities|devices)|asc_signing",
    "shell trace": r"\bset\s+-[a-z]*x|\bbash\s+-[a-z]*x|xtrace",
    "artifact or cache upload": r"upload-artifact|actions/cache|upload-pages",
    "writing HTTP method": r"[\"'](POST|PUT|PATCH|DELETE)[\"']|--request\s|\bcurl\s",
    "revoking or deleting at Apple": r"\brevoke\(|\bDELETE /v1",
}
# Both jobs hold the ios-release secrets, so every action is pinned to a full commit SHA (as in android-release).
# checkout v4.4.0 is the SHA the other workflows already use; setup-node stays on its v4 line (v4.4.0).
ALLOWED_ACTIONS = {
    "actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
    "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020",
}


def referenced_files(workflow_text):
    """The scripts the workflow runs and, for the Python ones, the local modules they import."""
    names = set(re.findall(r"Tools/([\w.-]+\.(?:py|sh))", workflow_text))
    todo = list(names)
    while todo:
        path = TOOLS / todo.pop()
        if path.suffix != ".py" or not path.exists():
            continue
        for module in re.findall(r"^\s*(?:from|import)\s+(\w+)", path.read_text(encoding="utf-8"), re.M):
            if (TOOLS / f"{module}.py").exists() and f"{module}.py" not in names:
                names.add(f"{module}.py")
                todo.append(f"{module}.py")
    return names


def strings(node):
    if isinstance(node, dict):
        for value in node.values():
            yield from strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from strings(value)
    elif isinstance(node, str):
        yield node


def violations(workflow, scripts):
    """workflow: parsed YAML; scripts: {file name: text}."""
    found = []
    triggers = workflow.get("on", workflow.get(True))
    if set(triggers or {}) != {"workflow_dispatch"}:
        found.append("only workflow_dispatch may start it")
    if workflow.get("permissions") != {"contents": "read"}:
        found.append("permissions must be contents: read only")
    jobs = workflow.get("jobs", {})
    if list(jobs) != ["preflight", "testflight"]:
        return found + ["jobs must be preflight and testflight"]
    if jobs["testflight"].get("needs") != "preflight" or not jobs["preflight"].get("runs-on", "").startswith("ubuntu"):
        found.append("the macOS job must wait for the Linux preflight")
    if "secrets." in str(workflow.get("env", {})):
        found.append("secret in the workflow env")

    texts = dict(scripts)
    texts["testflight.yml"] = "\n".join(strings(workflow))
    for rule, pattern in FORBIDDEN.items():
        for name, text in texts.items():
            if re.search(pattern, text):
                found.append(f"{rule} in {name}")
    paths = set(re.findall(r"/v\d/\w+", "\n".join(texts.values())))
    if paths - {"/v1/apps", "/v1/builds"}:
        found.append(f"App Store Connect paths beyond apps and builds: {sorted(paths - {'/v1/apps', '/v1/builds'})}")

    for job_name, job in jobs.items():
        # Both jobs read the secrets, and they exist only in the environment that main alone may use.
        if job.get("environment") != "ios-release":
            found.append(f"job {job_name} must run in environment ios-release")
        for key in ("if", "continue-on-error", "permissions"):
            if key in job:
                found.append(f"job {job_name} has {key}")
        if "secrets." in str(job.get("env", {})) or "secrets" in job:
            found.append(f"secret in the env of job {job_name}")
        for step in job["steps"]:
            label = step.get("name") or step.get("uses")
            run = step.get("run", "")
            if "continue-on-error" in step:
                found.append(f"{label}: continue-on-error")
            if "uses" in step and step["uses"] not in ALLOWED_ACTIONS:
                found.append(f"{label}: action not on the list")
            if step.get("uses", "").startswith("actions/checkout") and step.get("with", {}).get("persist-credentials") is not False:
                found.append(f"{label}: checkout keeps credentials")
            if "${{" in run:
                found.append(f"{label}: expression expanded inside a script")
            if "secrets." in str(step.get("with", {})) or "secrets." in str(step.get("if", "")):
                found.append(f"{label}: secret outside the step env")
            if re.search(r"^\s*security\s", run, re.M):
                found.append(f"{label}: security belongs in testflight_signing.py")
            used = set()
            for key, value in step.get("env", {}).items():
                match = re.fullmatch(r"\$\{\{ secrets\.(\w+) \}\}", str(value))
                if match:
                    used.add(match.group(1))
                    if match.group(1) != key:
                        found.append(f"{label}: secret renamed to {key}")
                elif "secrets." in str(value):
                    found.append(f"{label}: unusual secret expression")
            allowed = next((names for marker, names in SECRETS_BY_PURPOSE if marker in run), set())
            if used - allowed:
                found.append(f"{label}: receives secrets it does not need: {sorted(used - allowed)}")
            # a secret value in a script: only the .p8 is written to its private file, never anywhere else
            for line in run.splitlines():
                for secret in DISTRIBUTION | {"ASC_KEY_P8_BASE64"}:
                    if re.search(rf"\$\{{?{secret}\b", line) and not re.fullmatch(
                            r"\s*printf '%s' \"\$ASC_KEY_P8_BASE64\" \| base64 --decode > \"\$KEYDIR/[\w.${}]+\"\s*", line):
                        found.append(f"{label}: {secret} used in the script")
            if ".p8\"" in run and "> \"$KEYDIR" in run and not ("umask 077" in run and "chmod 600" in run
                                                              and "trap 'rm -rf \"$KEYDIR\"' EXIT" in run):
                found.append(f"{label}: key file without umask, mode 600 and removal on exit")

    found += order_violations(jobs)
    return found


def order_violations(jobs):
    found = []

    def positions(job, marker):
        return [i for i, step in enumerate(jobs[job]["steps"]) if marker in step.get("run", "") + step.get("uses", "")]

    def one(job, marker):
        hits = positions(job, marker)
        if len(hits) != 1:
            found.append(f"{job}: expected exactly one step with '{marker}'")
        return hits[0] if hits else -1

    check = one("preflight", "testflight_material.py --scope all")
    if not 0 <= check < one("preflight", "asc_preflight.py"):
        found.append("preflight: the material check must come before the App Store Connect query")
    mac = ["testflight_material.py --scope signing", "actions/setup-node", "build-ui.sh", "brew install xcodegen",
           "testflight_signing.py install", "archive-release.sh manual", "-exportArchive", "xcrun altool",
           "asc_accepted.py"]
    order = [one("testflight", marker) for marker in mac]
    if order != sorted(order):
        found.append("testflight: check, third-party tools, install, archive, export, upload, Apple's answer must come in this order")
    steps = jobs["testflight"]["steps"]
    builds = [i for i, s in enumerate(steps) if re.search(r"xcodebuild|archive-release|xcodegen generate", s.get("run", ""))]
    if builds and order[0] >= min(builds):
        found.append("testflight: the material check must come before the first xcodebuild")
    cleanups = positions("testflight", "testflight_signing.py cleanup")
    if not (len(cleanups) == 2 and order[6] < cleanups[0] < order[7] and cleanups[1] == len(steps) - 1):
        found.append("testflight: cleanup must run before the upload and as the last step")
    for job in jobs:
        for index, step in enumerate(jobs[job]["steps"]):
            expected = "always()" if job == "testflight" and index in cleanups else None
            if step.get("if") != expected:
                found.append(f"{job}: wrong condition on step '{step.get('name') or step.get('uses')}'")
    return found


def load():
    text = WORKFLOW.read_text(encoding="utf-8")
    scripts = {name: (TOOLS / name).read_text(encoding="utf-8") for name in referenced_files(text) if (TOOLS / name).exists()}
    return text, yaml.safe_load(text), scripts


class Rules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text, cls.workflow, cls.scripts = load()

    def test_workflow_follows_the_rules(self):
        self.assertEqual(violations(self.workflow, self.scripts), [])

    def test_all_scripts_exist_and_are_covered(self):
        names = referenced_files(self.text)
        self.assertEqual(names, set(self.scripts))
        self.assertTrue({"asc_preflight.py", "testflight_material.py", "testflight_profile_validation.py",
                         "testflight_signing.py", "archive-release.sh", "verify-archive.sh", "build-ui.sh"} <= names)

    def test_every_secret_of_the_pre_check_is_wired_and_no_other(self):
        from testflight_material import REQUIRED
        self.assertEqual(set(re.findall(r"secrets\.(\w+)", self.text)), set(REQUIRED))

    def test_the_old_signing_code_is_gone(self):
        self.assertEqual(sorted(p.name for p in TOOLS.glob("*asc_signing*")), [])

    def test_push_is_claimed_for_a_ring_and_nothing_else(self):
        # The app alone claims push, for Apple's call screen (App/RingPhone.swift); verify-archive.sh checks the signed archive too.
        spec = yaml.safe_load((TOOLS.parent / "project.yml").read_text(encoding="utf-8"))
        for name, target in spec["targets"].items():
            with self.subTest(target=name):
                claimed = (target.get("entitlements") or {}).get("properties", {}).get("aps-environment")
                self.assertEqual(claimed, "$(AUTARK_APS_ENVIRONMENT)" if name == "Autark" else None)
                modes = (target.get("info") or {}).get("properties", {}).get("UIBackgroundModes")
                self.assertEqual(modes, ["voip"] if name == "Autark" else None)
        self.assertEqual({name: config["AUTARK_APS_ENVIRONMENT"] for name, config in spec["settings"]["configs"].items()},
                         {"Release": "production", "Debug": "development"})
        info = spec["targets"]["Autark"]["info"]["properties"]
        self.assertIs(info["AutarkPushEnabled"], False)


class RulesCatch(unittest.TestCase):
    """Each mutation of the real workflow or scripts must be reported."""

    @classmethod
    def setUpClass(cls):
        _, cls.workflow, cls.scripts = load()

    def step(self, workflow, marker, job="testflight"):
        return next(s for s in workflow["jobs"][job]["steps"] if marker in s.get("run", "") + s.get("uses", ""))

    def caught(self, expected, change=None, scripts=None):
        workflow = copy.deepcopy(self.workflow)
        if change:
            change(workflow)
        result = violations(workflow, self.scripts | (scripts or {}))
        self.assertTrue(any(expected in v for v in result), f"{expected!r} not in {result}")

    def append(self, marker, line, job="testflight"):
        def change(workflow):
            self.step(workflow, marker, job)["run"] += "\n" + line
        return change

    def test_forbidden_commands(self):
        for rule, line in [("automatic provisioning", "xcodebuild archive -allowProvisioningUpdates"),
                           ("automatic provisioning", "xcodebuild -authenticationKeyPath k.p8"),
                           ("signing API", "python3 Tools/asc_signing.py prepare"),
                           ("shell trace", "set -x"), ("shell trace", "set -euxo pipefail"),
                           ("writing HTTP method", "curl -X DELETE https://example.invalid"),
                           ("security belongs", "security delete-certificate x")]:
            with self.subTest(line=line):
                self.caught(rule, self.append("-exportArchive", line))

    def test_apple_mutation_in_a_script(self):
        for text, rule in [('call("POST", "/v1/certificates")', "signing API"), ('method="DELETE"', "writing HTTP method"),
                           ('get("/v1/users")', "beyond apps and builds")]:
            with self.subTest(text=text):
                self.caught(rule, scripts={"asc_preflight.py": self.scripts["asc_preflight.py"] + "\n" + text})
        self.caught("automatic provisioning",
                    scripts={"archive-release.sh": self.scripts["archive-release.sh"] + "\nsigning+=(-allowProvisioningUpdates)"})

    def test_artifact_upload(self):
        self.caught("artifact or cache upload", lambda w: w["jobs"]["testflight"]["steps"].insert(
            -1, {"uses": "actions/upload-artifact@v4", "with": {"path": "${{ runner.temp }}"}}))

    def test_secret_scope(self):
        self.caught("env of job", lambda w: w["jobs"]["testflight"]["env"].update(X="${{ secrets.ASC_KEY_ID }}"))
        self.caught("workflow env", lambda w: w["env"].update(X="${{ secrets.ASC_KEY_ID }}"))
        for marker in ("build-ui.sh", "brew install xcodegen", "-exportArchive", "archive-release.sh"):
            with self.subTest(marker=marker):
                self.caught("does not need", lambda w: self.step(w, marker).setdefault("env", {}).update(
                    IOS_DISTRIBUTION_P12_PASSWORD="${{ secrets.IOS_DISTRIBUTION_P12_PASSWORD }}"))
        self.caught("does not need", lambda w: self.step(w, "testflight_signing.py install")["env"].update(
            ASC_KEY_P8_BASE64="${{ secrets.ASC_KEY_P8_BASE64 }}"))
        self.caught("used in the script", self.append("xcrun altool", 'echo "$ASC_KEY_P8_BASE64"'))
        self.caught("used in the script", self.append("testflight_signing.py install", 'echo ${IOS_DISTRIBUTION_P12_PASSWORD}'))
        self.caught("expression expanded", self.append("xcrun altool", "echo ${{ inputs.build_number }}"))
        self.caught("key file without", lambda w: self.step(w, "xcrun altool").update(
            run=self.step(w, "xcrun altool")["run"].replace("umask 077", "true")))

    def test_pre_check_cannot_be_moved_skipped_or_tolerated(self):
        def late(workflow):
            steps = workflow["jobs"]["testflight"]["steps"]
            check = self.step(workflow, "--scope signing")
            steps.remove(check)
            steps.insert(len(steps) - 3, check)
        self.caught("in this order", late)
        self.caught("exactly one step", lambda w: w["jobs"]["testflight"]["steps"].remove(self.step(w, "--scope signing")))
        self.caught("exactly one step", lambda w: w["jobs"]["testflight"]["steps"].remove(self.step(w, "asc_accepted.py")))
        self.caught("continue-on-error", lambda w: self.step(w, "--scope signing").update({"continue-on-error": True}))
        self.caught("wrong condition", lambda w: self.step(w, "archive-release.sh").update({"if": "always()"}))
        self.caught("wrong condition", lambda w: self.step(w, "xcrun altool").update({"if": "always()"}))
        self.caught("wait for the Linux preflight", lambda w: w["jobs"]["testflight"].pop("needs"))

    def test_cleanup_cannot_be_dropped(self):
        self.caught("cleanup must run", lambda w: w["jobs"]["testflight"]["steps"].pop())
        self.caught("wrong condition", lambda w: w["jobs"]["testflight"]["steps"][-1].pop("if"))

    def test_trigger_permissions_actions(self):
        self.caught("only workflow_dispatch", lambda w: w.update({True: {"push": None, "workflow_dispatch": None}, }) or w.pop("on", None))
        self.caught("contents: read", lambda w: w.update(permissions={"contents": "write"}))
        self.caught("not on the list", lambda w: w["jobs"]["testflight"]["steps"].insert(0, {"uses": "someone/action@v1"}))
        self.caught("not on the list", lambda w: w["jobs"]["testflight"]["steps"][0].update(uses="actions/checkout@v4"))
        self.caught("not on the list", lambda w: w["jobs"]["preflight"]["steps"][0].update(uses="actions/checkout@v4"))
        self.caught("keeps credentials", lambda w: w["jobs"]["testflight"]["steps"][0]["with"].pop("persist-credentials"))

    def test_both_jobs_stay_in_the_main_only_environment(self):
        for job in ("preflight", "testflight"):
            self.caught("must run in environment ios-release", lambda w, job=job: w["jobs"][job].pop("environment"))
            self.caught("must run in environment ios-release", lambda w, job=job: w["jobs"][job].update(environment="other"))


if __name__ == "__main__":
    unittest.main()
