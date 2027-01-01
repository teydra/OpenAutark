"""The part of runner-proof.py that needs the Simulator around the runner (macOS host): its lock, its keys, its own pictures, the
home screen's icons. Mixed into Proof, which brings call, check, find, front_of, jpeg, udid, out, number and probe."""
import json, os, subprocess, time

SPRINGBOARD = "com.apple.springboard"
RUNNER_NAME = "Autark Control"


class SimulatorWalk:
    # ---- the Simulator from outside (macOS host only)

    def run(self, args, timeout=30):
        try:
            done = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
            return done.returncode, (done.stdout + done.stderr).strip()
        except (OSError, subprocess.SubprocessError) as error:
            return -1, str(error)

    def truth(self):
        """The Simulator's own lock state (SpringBoard's Darwin notification read inside the Simulator): 1 locked, 0 not, None unknown."""
        rc, out = self.run(["xcrun", "simctl", "spawn", self.udid, "notifyutil", "-g", "com.apple.springboard.lockstate"])
        try:
            return int(out.split()[-1]) if rc == 0 else None
        except (ValueError, IndexError):
            return None

    def sim_shot(self, name):
        path = os.path.join(self.out, "%02d-sim-%s.png" % (self.number, name))
        rc, out = self.run(["xcrun", "simctl", "io", self.udid, "screenshot", path])
        if rc != 0:
            print("     simctl screenshot failed: %s" % out, flush=True)

    def keys(self, key, modifiers):
        rc, out = self.run(["osascript", "-e", 'tell application "Simulator" to activate', "-e", "delay 1",
                            "-e", 'tell application "System Events" to keystroke "%s" using {%s}' % (key, modifiers)])
        if rc != 0:
            print("     UI scripting refused: %s" % out, flush=True)
        return rc == 0

    def sim_lock(self):
        return self.keys("l", "command down")

    def sim_home(self):
        return self.keys("h", "command down, shift down")

    def runner_name(self, w, h):
        """Konrad #53: the runner's host app shows as "Autark Control" on the home screen (CFBundleDisplayName set after the build)."""
        sb, _, ms = self.call("tree-home-all", "tree", bundle=SPRINGBOARD, all=True, maxNodes=3000)
        nodes = sb.get("nodes", [])
        icons = self.find(nodes, label=RUNNER_NAME)
        old = self.find(nodes, label="AutarkRunnerUITests-Runner")
        self.check("the home screen shows the runner as '%s'" % RUNNER_NAME, bool(icons) and not old,
                   "%s, old name %s, %d nodes in %d ms" % ([(n.get("type"), n.get("frame")) for n in icons], bool(old), len(nodes), ms), required=False)
        if not icons:
            return
        pages = int(icons[0]["frame"][0] // w) if w else 0
        for page in range(min(max(pages, 0), 4)):
            op, fields = self.probe.parse_step("swipe:%s,%s,%s,%s,250" % (round(w * 0.85, 1), round(h * 0.5, 1), round(w * 0.15, 1), round(h * 0.5, 1)))
            self.call("swipe-home-page-%d" % (page + 2), op, **fields)
            time.sleep(1.0)
        self.call("screenshot-home-autark-control", "screenshot", format="jpeg", maxEdge=1300, quality=0.8)
        if pages:
            self.call("button-home-first-page", "button", name="home")
            time.sleep(1.0)

    def lock_walk(self, w, h):
        """Konrad #53: locked -> state.locked true, inputs answer `locked`, nothing typed; home allowed; unlocked again -> false."""
        self.call("lock-open-settings", "open", bundle="com.apple.Preferences")
        time.sleep(1.5)
        st, _, ms = self.call("lock-state-before", "state")
        truth = self.truth()
        self.check("unlocked: state.locked is false", st.get("locked") is False, "simulator lockstate %s, front %s, %d ms" % (truth, json.dumps(st.get("front")), ms))
        attempt = 0
        for attempt in (1, 2):
            self.sim_lock()
            time.sleep(3)
            truth = self.truth()
            self.sim_shot("locked-%d" % attempt)
            st, _, ms = self.call("lock-state-locked-%d" % attempt, "state")
            print("     lock attempt %d: simulator lockstate %s, runner locked %s" % (attempt, truth, json.dumps(st.get("locked"))), flush=True)
            if st.get("locked") is True or truth == 1:
                break
            self.sim_home()  # Siri instead of the lock (seen once in run 44942711486): away with it, then again
            time.sleep(2)
        self.check("after Cmd-L state.locked is true", st.get("locked") is True, "simulator lockstate %s, front %s, %d ms, attempt %d" % (truth, json.dumps(st.get("front")), ms, attempt))
        self.check("the Simulator itself says locked (notifyutil)", truth == 1, "lockstate %s" % truth, required=False)
        self.check("while locked the front is SpringBoard (the lock screen)", self.front_of(st) == SPRINGBOARD, json.dumps(st.get("front")), required=False)
        shot, _, ms = self.call("lock-screenshot", "screenshot", format="jpeg", maxEdge=1300, quality=0.8)
        self.check("a screenshot works while locked", shot.get("ok"), "%d ms" % ms)
        tree, _, ms = self.call("lock-tree", "tree", all=True, maxNodes=3000)
        self.check("the tree while locked is SpringBoard's", tree.get("ok") and self.front_of(tree) == SPRINGBOARD, "%d nodes, %d ms" % (tree.get("count", 0), ms), required=False)

        def refused(name, op, required=True, /, **fields):
            answer, _, took = self.call(name, op, **fields)
            got = answer.get("error", {}).get("code") if not answer.get("ok") else "ok"
            return self.check("while locked %s answers locked" % name, got == "locked", "got %s in %d ms" % (got, took), required=required)

        refused("lock-tap", "tap", x=round(w / 2, 1), y=round(h / 2, 1))
        refused("lock-text", "text", text="1")
        op, fields = self.probe.parse_step("swipe:%s,%s,%s,%s,300" % (round(w / 2, 1), round(h * 0.9, 1), round(w / 2, 1), round(h * 0.3, 1)))
        refused("lock-swipe", op, **fields)
        refused("lock-open-bundle", "open", bundle="com.apple.Preferences")
        refused("lock-open-url", "open", url="https://example.com")
        refused("lock-button-action", "button", False, name="action")
        st, _, _ = self.call("lock-state-after-refusals", "state")
        truth = self.truth()
        self.check("the refused inputs left the Simulator locked", st.get("locked") is True and truth in (1, None), "runner %s, simulator %s" % (json.dumps(st.get("locked")), truth))

        home, _, ms = self.call("lock-button-home", "button", name="home")
        self.check("home is carried out while locked", home.get("ok"), "%d ms" % ms)
        time.sleep(2.5)
        truth = self.truth()
        self.sim_shot("after-home-on-lock-screen")
        self.call("lock-screenshot-after-home", "screenshot", **self.jpeg())
        st, _, _ = self.call("lock-state-after-home", "state")
        agrees = ((st.get("locked") is True) == (truth == 1)) if truth is not None else st.get("locked") is not None
        self.check("home on the lock screen (Simulator without a code): runner locked %s, simulator %s" % (json.dumps(st.get("locked")), truth), agrees, required=False)
        if st.get("locked") is not False:
            self.sim_home()
            time.sleep(3)
        st, _, ms = self.call("lock-state-unlocked", "state")
        truth = self.truth()
        self.check("after unlocking state.locked is false", st.get("locked") is False, "simulator lockstate %s, front %s, %d ms" % (truth, json.dumps(st.get("front")), ms))
        again, _, ms = self.call("lock-open-after-unlock", "open", bundle="com.apple.Preferences")
        self.check("input works again after unlocking (open Settings)", again.get("ok"), "%d ms" % ms)
        time.sleep(1.2)

        # The notification center is the same cover sheet. Xcode 16.4's Simulator itself said 1 (locked) for it (run 52966910827), so the
        # runner is held to what iOS says at that moment; what a real, unlocked iPhone says there only a real iPhone can show.
        op, fields = self.probe.parse_step("swipe:%s,1,%s,%s,450" % (round(w * 0.25, 1), round(w * 0.25, 1), round(h * 0.75, 1)))
        pulled, _, _ = self.call("nc-swipe-down", op, **fields)
        time.sleep(1.5)
        truth = self.truth()
        self.sim_shot("notification-center")
        self.call("nc-screenshot", "screenshot", format="jpeg", maxEdge=1300, quality=0.8)
        st, _, ms = self.call("nc-state", "state")
        self.call("nc-tree", "tree", bundle=SPRINGBOARD, all=True, maxNodes=3000)
        agrees = st.get("locked") is False if truth is None else (st.get("locked") is True) == (truth == 1)
        self.check("the notification center pulled down: the runner says what iOS says about the lock", pulled.get("ok") and agrees,
                   "runner %s, simulator lockstate %s, %d ms" % (json.dumps(st.get("locked")), truth, ms))
        self.call("nc-button-home", "button", name="home")
        time.sleep(1.5)
        st, _, _ = self.call("lock-state-end", "state")
        self.check("after the lock walk: unlocked, SpringBoard in front", st.get("locked") is False and self.front_of(st) == SPRINGBOARD,
                   json.dumps({k: st.get(k) for k in ("front", "locked")}), required=False)
