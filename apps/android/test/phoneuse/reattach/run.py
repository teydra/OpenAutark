"""Isolated offline JVM fixture. Keep Android stand-ins out of the regular relay test classpath."""
from argparse import ArgumentParser
from pathlib import Path
from subprocess import PIPE, run
from tempfile import TemporaryDirectory

parser = ArgumentParser(description=__doc__)
parser.add_argument("--java", required=True)
parser.add_argument("--javac", required=True)
args = parser.parse_args()

here = Path(__file__).resolve().parent
app = here.parents[2] / "app/src/main/java/com/teydralab/autark/android"
phone = app / "phoneuse"
package = "com.teydralab.autark.android"

# Compile the production Agree listener and change dispatch without the surrounding
# widget layout or AccessibilityService. Missing boundaries must fail compilation/setup.
disclosure = (phone / "UseDisclosure.java").read_text(encoding="utf-8")
start = disclosure.index("agree.setOnClickListener(")
agree = disclosure[start:disclosure.index("buttons.addView(agree", start)].replace("AgentsHere.", package + ".AgentsHere.").replace("Toast.", "android.widget.Toast.")
service = (phone / "UseService.java").read_text(encoding="utf-8")
start = service.index("public static synchronized void onChange(")
notify = service.index("public static void notifyChanged()", start)
end = service.index("\n    }", notify)
listeners = service[start:service.index("\n", end + 1)].replace("AgentsHere.", package + ".AgentsHere.")

start = service.index("private void startButton()")
button = service[start:service.index("\n    }", start) + len("\n    }")]

stubs = {
    "android.content.Context": """
        public static final int MODE_PRIVATE = 0;
        private static final SharedPreferences prefs = new SharedPreferences();
        public Context getApplicationContext() { return this; }
        public SharedPreferences getSharedPreferences(String name, int mode) {
            if (!name.equals("phone-use-disclosure")) throw new AssertionError(name);
            return prefs;
        }
        public Context getResources() { return this; }
        public android.util.DisplayMetrics getDisplayMetrics() { return new android.util.DisplayMetrics(); }
        public android.content.pm.PackageManager getPackageManager() { return new android.content.pm.PackageManager(); }
    """,
    "android.content.SharedPreferences": """
        private final java.util.Map<String, Integer> data = new java.util.HashMap<>();
        public int getInt(String key, int fallback) { return data.getOrDefault(key, fallback); }
        public Editor edit() { return new Editor(); }
        public class Editor {
            private final java.util.Map<String, Integer> pending = new java.util.HashMap<>(data);
            public Editor putInt(String key, int value) { pending.put(key, value); return this; }
            public Editor remove(String key) { pending.remove(key); return this; }
            public void apply() { data.clear(); data.putAll(pending); }
        }
    """,
    "android.content.ComponentName": "public ComponentName(Context c, Class<?> type) {}",
    "android.content.pm.PackageManager": """
        public static class NameNotFoundException extends Exception {}
        public void getServiceInfo(Object name, int flags) throws NameNotFoundException {}
    """,
    "android.util.DisplayMetrics": "public int widthPixels = 360, heightPixels = 720;",
    "android.util.Log": "public static void w(String tag, String line) { System.err.println(line); }",
    "android.os.SystemClock": "public static long elapsedRealtime() { return System.nanoTime() / 1_000_000; }",
    "android.os.Build": 'public static String MANUFACTURER = "Synthetic", MODEL = "Phone";',
    package + ".AgentsHere": """
        public static volatile Boolean said; // null: nobody touched the phone's own switch
        public static Boolean heard;
        public static class Word { public boolean on, news; }
        public static Word word(Object context, String device) {
            if (said == null) return null;
            Word word = new Word(); word.on = said; word.news = true; return word;
        }
        public static void heard(Object context, String device, Word word, boolean pcOn) { heard = pcOn; }
        public static boolean allowed(Object context) { return !Boolean.FALSE.equals(said); }
        public static boolean screen(Object context) { return allowed(context); }
        public static String refusal(Object context) { return AgentsRule.OFF; }
        public static void link(Runnable listener) {}
        public static void unlink(Runnable listener) {}
        public static void tell() {}
        public static void allowMoon(Object context) { throw new AssertionError("no moon was tapped"); }
    """,
    package + ".AppNotices": "public static void event(Object context, Object data) {}",
    package + ".CallNotice": "public static void restore(Object context, Object link) {}",
    package + ".CallWatch": "public static void linked(Object link) {} public static void request(Object context, Object request, Object reply) {}",
    package + ".PhoneUseUpgrade": """
        public static void prompt(Object context) {}
        public static boolean offered(Object context) { return false; }
    """,
    package + ".relay.PhoneConnection": """
        public static class Pc {}
        public static class Paired {
            public static java.util.List<Pc> pcsOf(Object data) { return java.util.List.of(); }
        }
    """,
    package + ".relay.PeerChannel": """
        public final java.util.concurrent.BlockingQueue<java.util.Map<String,Object>> sent =
            new java.util.concurrent.LinkedBlockingQueue<>();
        public boolean isClosed() { return false; }
        public void send(java.util.Map<String,Object> frame) {
            if (!"events.subscribe".equals(frame.get("method"))) sent.add(frame);
        }
    """,
    package + ".phoneuse.UseDisclosure extends android.content.Context": """
        private java.util.function.Consumer<Object> listener;
        private boolean moon, turnsOn; // opened without the moon
        private final String section = "";
        void setOnClickListener(java.util.function.Consumer<Object> action) { listener = action; }
        void clickAgree() {
            UseDisclosure agree = this;
            """ + agree + """
            listener.accept(null);
        }
        void finish() {}
        void openSettings() { throw new AssertionError("service already connected"); }
    """,
    package + ".phoneuse.BubblePull": "static void moonGoes() {}",
    package + ".phoneuse.DisclosureText": 'static String moonSwitch(String section) { return ""; }',
    "android.widget.Toast": "public static final int LENGTH_LONG = 1; public static Toast makeText(Object context, String words, int length) { return new Toast(); } public void show() {}",
    package + ".phoneuse.TodoButton": """
        static int starts;
        TodoButton(BubbleHost host) {}
        void start() { starts++; }
    """,
    package + ".phoneuse.BubbleHost": "static BubbleHost of(UseService service) { return new BubbleHost(); }",
    package + ".phoneuse.UseService extends android.content.Context": """
        private TodoButton todo;
        """ + button + """
        static final long ASK_MS = 1000;
        static volatile int steps;
        private static final UseService current = new UseService();
        static UseService current() { return current; }
        private static volatile Runnable changed;
        """ + listeners + """
        void link(Object owner, boolean up) {}
        void finished(Object owner, String job) {}
        boolean alive(String job) { return false; }
        void over(String job) {}
        static class UseError extends Exception {
            final String code;
            UseError(String code, String message) { super(message); this.code = code; }
        }
        interface Step { Object run(); }
        Step beginStep(Object owner, String op, Object args, String job, String by) {
            steps++;
            if (!"status".equals(op)) throw new AssertionError(op);
            return () -> "synthetic status";
        }
    """,
    package + ".phoneuse.SharedFiles": """
        SharedFiles(Object context, String device) {}
        void stop() {}
        void request(Object params, Object reply) { throw new AssertionError(); }
    """,
    package + ".shell.FullAccess": """
        public static void request(Object context, String device, Object params, Object reply) { throw new AssertionError(); }
        public static void end(String device) {}
        public static void stopped() {}
    """,
    package + ".code.AgentCode": """
        public static void request(Object context, String device, Object params, Object reply) { throw new AssertionError(); }
        public static void finished(String device, String job) {}
        public static void end(String device) {}
        public static void stopped() {}
    """,
    package + ".phonepc.PhonePc": """
        public static boolean wanted(Object context) { return false; }
        public static java.util.Map<String,Object> state(Object context, Object activity) { return null; }
    """,
    package + ".phoneuse.EnablePrompt": "static void show(Object context) {}",
    package + ".phoneuse.RecordSession": 'static boolean busy() { return false; } static String ALREADY_OPEN = "";',
    package + ".phoneuse.KeptLogins": "static Object of(Object context) { return null; }",
    package + ".phoneuse.PlanHearing": """
        static final long LOGIN_MS = 1, FRESH_MS = 1;
        static class Missed extends Exception { Missed(String message) { super(message); } }
        interface Pc {
            java.util.Map<String,Object> login(String language, boolean fresh) throws Missed, InterruptedException;
            String place();
            String id();
            default java.util.Map<String,Object> live(String language) throws Missed, InterruptedException { return null; }
        }
        static PlanHearing of(Pc pc, Object kept) { return new PlanHearing(); }
        void upToDate() throws InterruptedException {} // each attach asks for it; PlanHearingTest holds what it does
        static java.util.Map<String,Object> loginParams(Object... args) { throw new AssertionError(); }
        static java.util.Map<String,Object> liveParams(Object... args) { throw new AssertionError(); }
    """,
    package + ".phoneuse.FluxPass": "static final long ASK_MS = 1;",
}

with TemporaryDirectory() as out:
    sources = [here / "ConsentReattachTest.java", app / "UpdatePhoneGate.java", app / "AgentsRule.java",
               app / "relay/Json.java", app / "relay/PageLink.java"]
    sources.extend(phone / (name + ".java") for name in
                   ("UseLink", "MoonWay", "UseState", "UseConsent", "ConsentRule", "StepThread", "StepDeadline", "StepOrder"))
    for name, body in stubs.items():
        qualified, _, base = name.partition(" extends ")
        namespace, _, cls = qualified.rpartition(".")
        source = Path(out) / (cls + ".java")
        parent = " extends " + base if base else ""
        source.write_text(f"package {namespace}; public class {cls}{parent} {{\n{body}\n}}", encoding="utf-8")
        sources.append(source)
    run([args.javac, "-encoding", "UTF-8", "-cp", out, "-d", out, *sources], check=True)
    fixture = run([args.java, "-cp", out, package + ".phoneuse.ConsentReattachTest"],
                  check=True, timeout=15, stdout=PIPE, text=True)
    if fixture.stdout != "ConsentReattachTest PASS (1 test, 25 checks)\n":
        raise SystemExit(f"Unexpected ConsentReattachTest output: {fixture.stdout!r}")
    print(fixture.stdout, end="")
