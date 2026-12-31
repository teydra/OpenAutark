"""How a shared phone screen ends, run on the JVM: the production KeepAlive, ScreenShare, ShareWait and PageLink whole, and NativePort's
page, link and voice parts, PhoneAudioAsk's answer and PhoneAudio's release, against small Android stand-ins with a clock of their own.
Keeps them out of the regular test classpath."""
from argparse import ArgumentParser
from pathlib import Path
from subprocess import PIPE, run
from tempfile import TemporaryDirectory

parser = ArgumentParser(description=__doc__)
parser.add_argument("--java", required=True)
parser.add_argument("--javac", required=True)
parser.add_argument("--app", help="another copy of the app's sources (…/com/teydralab/autark/android), to see the test fail there")
args = parser.parse_args()

here = Path(__file__).resolve().parent
home = here.parents[2] / "app/src/main/java/com/teydralab/autark/android"
app = Path(args.app) if args.app else home
package = "com.teydralab.autark.android"
port = (app / "NativePort.java").read_text(encoding="utf-8")
ask = (app / "phoneuse/PhoneAudioAsk.java").read_text(encoding="utf-8")
sound = (app / "phoneuse/PhoneAudio.java").read_text(encoding="utf-8")


def cut(start: str, end: str, after: str = "", text: str = port) -> str:
    """The production text from `start` to before `end`; a missing boundary fails here."""
    at = text.index(start)
    return text[at:text.index(end, at)] + after


held = cut("    private final ScreenShare screen;\n", "    /** The bubble's state to the page")
made = cut("        this.screen = new ScreenShare(", "\n    }", "\n")
methods = "\n".join(cut(start, "\n    }\n", "\n    }\n") for start in (
    "    void close() {", "    private void attachLink(WebMessagePort mine) {", "    private void sendText(", "    private void voice(boolean on,", "    private boolean friendTalk;\n"))
answer = cut("    static boolean newest(", "\n", "\n", ask) + "\n".join(cut(start, "\n    }\n", "\n    }\n", ask) for start in (
    "    @Override protected void onActivityResult(", "    private void end("))
release = cut("    public static void release(", "\n    }\n", "\n    }\n", sound)

# name -> body; "X extends Y" names a parent. Only what the code above reaches for, with what Android does where a test needs it.
stubs = {
    "android.Manifest": "public static class permission { public static final String WAKE_LOCK = \"WAKE_LOCK\"; }",
    "android.app.Activity extends android.content.Context": """
        public static final int RESULT_CANCELED = 0, RESULT_OK = -1;
        protected void onActivityResult(int code, int result, android.content.Intent data) {}
        public boolean isFinishing() { return false; }
        public void finish() {}
    """,
    "android.app.Notification": """
        public static final int VISIBILITY_SECRET = -1, VISIBILITY_PUBLIC = 1;
        public static final String CATEGORY_SERVICE = "service", CATEGORY_CALL = "call";
        public String title = "", text = "";
        public final java.util.List<String> actions = new java.util.ArrayList<>();
        public static class Action {
            String title;
            public static class Builder {
                private final Action made = new Action();
                public Builder(Object icon, String title, PendingIntent does) { made.title = title; }
                public Action build() { return made; }
            }
        }
        public static class Builder {
            private final Notification made = new Notification();
            public Builder(Object context, String channel) {}
            public Builder setContentTitle(String title) { made.title = title; return this; }
            public Builder setContentText(String text) { made.text = text; return this; }
            public Builder setContentIntent(PendingIntent tap) { return this; }
            public Builder setOngoing(boolean on) { return this; }
            public Builder setShowWhen(boolean on) { return this; }
            public Builder setWhen(long at) { return this; }
            public Builder setUsesChronometer(boolean on) { return this; }
            public Builder setSortKey(String key) { return this; }
            public Builder setVisibility(int to) { return this; }
            public Builder setCategory(String to) { return this; }
            public Builder setOnlyAlertOnce(boolean on) { return this; }
            public Builder addAction(Action action) { made.actions.add(action.title); return this; }
            public Notification build() { return made; }
        }
    """,
    "android.app.NotificationChannel": """
        public NotificationChannel(String id, String name, int importance) {}
        public void setShowBadge(boolean on) {}
        public void setSound(Object sound, Object attributes) {}
        public void enableVibration(boolean on) {}
        public void setLockscreenVisibility(int to) {}
    """,
    "android.app.NotificationManager": """
        public static final int IMPORTANCE_MIN = 1, IMPORTANCE_LOW = 2;
        public void createNotificationChannel(NotificationChannel channel) {}
        public void deleteNotificationChannel(String id) {}
        public void notify(int id, Notification notice) { Service.notice = notice; }
        public android.service.notification.StatusBarNotification[] getActiveNotifications() { return new android.service.notification.StatusBarNotification[0]; }
    """,
    "android.service.notification.StatusBarNotification": "public int getId() { return 0; }",
    "android.app.PendingIntent": """
        public static final int FLAG_UPDATE_CURRENT = 1, FLAG_IMMUTABLE = 2;
        public static PendingIntent getActivity(Object context, int code, Object intent, int flags) { return new PendingIntent(); }
        public static PendingIntent getService(Object context, int code, Object intent, int flags) { return new PendingIntent(); }
    """,
    # A refused startForeground throws and leaves the types and the notice Android had before.
    "android.app.Service extends android.content.Context": """
        public static final int START_NOT_STICKY = 2, MANIFEST = -1;
        public static java.util.function.IntPredicate refuses = (types) -> false;
        public static int types;
        public static Notification notice;
        public boolean stopped;
        public void onCreate() {}
        public void onDestroy() {}
        public void onConfigurationChanged(android.content.res.Configuration now) {}
        public int onStartCommand(android.content.Intent intent, int flags, int id) { return START_NOT_STICKY; }
        public android.os.IBinder onBind(android.content.Intent intent) { return null; }
        public void stopSelf() { stopped = true; }
        public void startForeground(int id, Notification now) { startForeground(id, now, MANIFEST); }
        public void startForeground(int id, Notification now, int wanted) {
            if (refuses.test(wanted)) throw new SecurityException("refused " + wanted);
            types = wanted;
            notice = now;
        }
    """,
    "android.content.BroadcastReceiver": "public void onReceive(Context context, Intent intent) {}",
    "android.content.Context": """
        public static final String DISPLAY_SERVICE = "display";
        public static final java.util.List<BroadcastReceiver> receivers = new java.util.ArrayList<>();
        private static final java.util.Map<Class<?>, Object> services = new java.util.HashMap<>();
        public Context getApplicationContext() { return this; }
        public String getPackageName() { return "synthetic"; }
        public Object startService(Intent intent) { return null; }
        public Object startForegroundService(Intent intent) { return null; }
        public boolean stopService(Intent intent) { return true; }
        public int checkSelfPermission(String name) { return 0; }
        public Object getSystemService(String name) { return getSystemService(android.hardware.display.DisplayManager.class); }
        public <T> T getSystemService(Class<T> type) {
            return type.cast(services.computeIfAbsent(type, (made) -> {
                try { return made.getDeclaredConstructor().newInstance(); } catch (ReflectiveOperationException error) { throw new AssertionError(error); }
            }));
        }
        public Intent registerReceiver(BroadcastReceiver receiver, IntentFilter filter) { receivers.add(receiver); return null; }
        public void unregisterReceiver(BroadcastReceiver receiver) { if (!receivers.remove(receiver)) throw new IllegalArgumentException("not registered"); }
    """,
    "android.content.Intent": """
        public static final int FLAG_ACTIVITY_NEW_TASK = 1;
        public static final String ACTION_SCREEN_OFF = "SCREEN_OFF";
        private String action;
        public Intent() {}
        public Intent(String action) { this.action = action; }
        public Intent(Context context, Class<?> type) {}
        public Intent setAction(String to) { action = to; return this; }
        public String getAction() { return action; }
        public Intent putExtra(String key, String value) { return this; }
        public Intent putExtra(String key, boolean value) { return this; }
        public boolean hasExtra(String key) { return false; }
        public Intent addFlags(int flags) { return this; }
    """,
    "android.content.IntentFilter": "public IntentFilter(String action) {}",
    "android.content.pm.PackageManager": "public static final int PERMISSION_GRANTED = 0;",
    "android.content.res.Configuration": "",
    "android.content.pm.ServiceInfo": """
        public static final int FOREGROUND_SERVICE_TYPE_PHONE_CALL = 4, FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION = 32,
            FOREGROUND_SERVICE_TYPE_MICROPHONE = 128, FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING = 512;
    """,
    "android.graphics.Bitmap": """
        public enum Config { ARGB_8888 }
        public enum CompressFormat { JPEG }
        public static Bitmap createBitmap(int width, int height, Config config) { return new Bitmap(); }
        public static Bitmap createBitmap(Bitmap from, int x, int y, int width, int height) { return new Bitmap(); }
        public int getWidth() { return 0; }
        public int getHeight() { return 0; }
        public void copyPixelsFromBuffer(Object buffer) {}
        public boolean compress(CompressFormat format, int quality, java.io.OutputStream out) { return true; }
        public void recycle() {}
    """,
    "android.graphics.PixelFormat": "public static final int RGBA_8888 = 1;",
    "android.hardware.display.DisplayManager": """
        public static final int VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR = 16;
        public android.view.Display getDisplay(int id) { return new android.view.Display(); }
    """,
    "android.hardware.display.VirtualDisplay": """
        public boolean released;
        public void release() { released = true; }
        public void resize(int width, int height, int dpi) {}
        public void setSurface(Object surface) {}
    """,
    "android.media.AudioAttributes": """
        public static final int USAGE_VOICE_COMMUNICATION = 2, CONTENT_TYPE_SPEECH = 1;
        public static class Builder {
            public Builder setUsage(int to) { return this; }
            public Builder setContentType(int to) { return this; }
            public AudioAttributes build() { return new AudioAttributes(); }
        }
    """,
    "android.media.AudioFocusRequest": """
        public static class Builder {
            public Builder(int gain) {}
            public Builder setAudioAttributes(AudioAttributes to) { return this; }
            public AudioFocusRequest build() { return new AudioFocusRequest(); }
        }
    """,
    "android.media.AudioManager": """
        public static final int AUDIOFOCUS_GAIN_TRANSIENT = 2;
        public int requestAudioFocus(AudioFocusRequest request) { return 1; }
        public int abandonAudioFocusRequest(AudioFocusRequest request) { return 1; }
    """,
    "android.media.Image": """
        public static class Plane {
            public int getRowStride() { return 4; }
            public int getPixelStride() { return 4; }
            public Object getBuffer() { return null; }
        }
        public Plane[] getPlanes() { return new Plane[] { new Plane() }; }
        public int getWidth() { return 1; }
        public int getHeight() { return 1; }
        public void close() {}
    """,
    "android.media.ImageReader": """
        public interface OnImageAvailableListener { void onImageAvailable(ImageReader from); }
        public static ImageReader newInstance(int width, int height, int format, int images) { return new ImageReader(); }
        public void setOnImageAvailableListener(OnImageAvailableListener to, android.os.Handler on) {}
        public Object getSurface() { return this; }
        public Image acquireLatestImage() { return null; }
        public void close() {}
    """,
    "android.media.projection.MediaProjection": """
        public static class Callback { public void onStop() {} }
        private Callback callback;
        private android.os.Handler handler;
        public android.hardware.display.VirtualDisplay display;
        public boolean stopped;
        public void registerCallback(Callback to, android.os.Handler on) { callback = to; handler = on; }
        public void unregisterCallback(Callback gone) { callback = null; }
        public android.hardware.display.VirtualDisplay createVirtualDisplay(String name, int width, int height, int dpi, int flags, Object surface, Object to, android.os.Handler on) {
            return display = new android.hardware.display.VirtualDisplay();
        }
        public void stop() {
            if (stopped) return;
            stopped = true;
            if (callback != null) handler.post(callback::onStop);
        }
    """,
    # Android runs one projection at a time: a new one ends the one before.
    "android.media.projection.MediaProjectionManager": """
        public static MediaProjection given;
        public MediaProjection getMediaProjection(int result, android.content.Intent data) {
            if (given != null) given.stop();
            return given = new MediaProjection();
        }
    """,
    "android.os.Build": "public static class VERSION { public static int SDK_INT = 34; }",
    # One clock and one queue for all threads: time passes only when the test lets it (pass).
    "android.os.Handler": """
        private static final class Due {
            final Handler on; final Runnable run; final long at;
            Due(Handler on, Runnable run, long at) { this.on = on; this.run = run; this.at = at; }
        }
        private static final java.util.List<Due> queue = new java.util.ArrayList<>();
        static long now = 1_000_000;
        public Handler(Looper looper) {}
        public boolean post(Runnable run) { return postDelayed(run, 0); }
        public boolean postDelayed(Runnable run, long ms) { queue.add(new Due(this, run, now + ms)); return true; }
        public void removeCallbacks(Runnable run) { queue.removeIf((due) -> due.on == this && due.run == run); }
        public void removeCallbacksAndMessages(Object token) { queue.removeIf((due) -> due.on == this); }
        public static void pass(long ms) {
            long until = now + ms;
            while (true) {
                Due next = null;
                for (Due due : queue) if (due.at <= until && (next == null || due.at < next.at)) next = due;
                if (next == null) break;
                queue.remove(next);
                now = Math.max(now, next.at);
                next.run.run();
            }
            now = until;
        }
    """,
    "android.os.HandlerThread": """
        public HandlerThread(String name) {}
        public void start() {}
        public Looper getLooper() { return null; }
        public boolean quitSafely() { return true; }
    """,
    "android.os.IBinder": "",
    "android.os.Looper": "public static Looper getMainLooper() { return null; }",
    "android.os.PowerManager": """
        public static final int PARTIAL_WAKE_LOCK = 1, SCREEN_DIM_WAKE_LOCK = 6;
        /** The newest lit screen, and whether Android refuses one. */
        public static WakeLock lit;
        public static boolean refusesLit;
        public WakeLock newWakeLock(int level, String tag) {
            WakeLock made = new WakeLock(level);
            if (level == SCREEN_DIM_WAKE_LOCK) lit = made;
            return made;
        }
        public static class WakeLock {
            private final int level;
            private boolean held;
            public long ms;
            WakeLock(int level) { this.level = level; }
            public void setReferenceCounted(boolean on) {}
            public void acquire(long ms) {
                if (level == SCREEN_DIM_WAKE_LOCK && refusesLit) throw new SecurityException("no lock");
                held = true;
                this.ms = ms;
            }
            public boolean isHeld() { return held; }
            public void release() { if (!held) throw new RuntimeException("under-locked"); held = false; }
        }
    """,
    "android.os.SystemClock": "public static long uptimeMillis() { return Handler.now; }",
    "android.provider.Settings": """
        public static final String ACTION_CHANNEL_NOTIFICATION_SETTINGS = "a", EXTRA_APP_PACKAGE = "p", EXTRA_CHANNEL_ID = "c";
    """,
    "android.util.Base64": "public static final int NO_WRAP = 2; public static String encodeToString(byte[] data, int flags) { return \"\"; }",
    "android.util.DisplayMetrics": "public int widthPixels = 1440, heightPixels = 2960, densityDpi = 560;",
    "android.util.Log": """
        public static final java.util.List<String> lines = new java.util.ArrayList<>();
        public static int w(String tag, String line) { lines.add(line); return 0; }
        public static int w(String tag, String line, Throwable error) { lines.add(line); return 0; }
    """,
    "android.view.Display": "public static final int DEFAULT_DISPLAY = 0; public void getRealMetrics(android.util.DisplayMetrics out) {}",
    "android.webkit.WebMessage": "public final String data; public WebMessage(String data) { this.data = data; }",
    "android.webkit.WebMessagePort": """
        public final java.util.List<String> got = new java.util.ArrayList<>();
        public void postMessage(WebMessage message) { got.add(message.data); }
        public void close() {}
    """,
    package + ".AppNotices": "static android.app.Notification.Builder branded(android.app.Notification.Builder builder) { return builder; }",
    package + ".CallAudioRoute": "static void begin(Object on) { CallSound.did.add(\"mode\"); } static void reset(Object on) { CallSound.did.add(\"reset\"); } static void unwatch(Object on, Object watch) {}",
    package + ".CallSession": "static void end(Object context) {}",
    package + ".CallSound": """
        /** What the service did with the phone's sound, in order, CallAudioRoute's part with it. */
        static final java.util.List<String> did = new java.util.ArrayList<>();
        static void start(Object on) { did.add("focus"); }
        static void stop() { did.add("stop"); }
        static void connected() { did.add("connected"); }
        static void unlisten(Object to) {}
    """,
    package + ".CallVoiceNote": 'static final String TEXT = "machine voice";',
    package + ".MainActivity": """
        static int voiceStops;
        static MainActivity shown() { return new MainActivity(); }
        boolean voiceStop() { voiceStops++; return true; }
    """,
    package + ".relay.PeerChannel": "public boolean isClosed() { return false; } public void send(java.util.Map<String, Object> frame) {}",
    package + ".relay.PhoneConnection": """
        public final PeerChannel channel = new PeerChannel();
        private PeerChannel used;
        private final PageLink link = new PageLink(() -> used, Runnable::run);
        public PageLink pageLink() { return link; }
        public PageTexts texts() { return null; }
        public void held(String chat) {}
        public void up() { used = channel; link.linked(channel, "pc", false); }
        public void down() { used = null; link.unlinked(); }
    """,
    package + ".relay.PageTexts": "public void page(java.util.function.Consumer<java.util.Map<String, Object>> to) {}",
    # My ID runs beside a held link; how is PersonRunningTest's matter.
    package + ".person.Start": """
        public static final String KEEP = "keep";
        public static void hold(android.content.Context context, String who, com.teydralab.autark.android.LoadedCompanies companies, java.util.function.Consumer<String> rings) {}
        public static void let(String who) {}
    """,
    package + ".LoadedCompanies": "",
    package + ".person.Parts": "public static final boolean ON = true;",
    package + ".MyIdNotice": "static java.util.function.Consumer<String> at(android.content.Context app) { return kind -> {}; }",
    package + ".MyIdScreen": "void close() {}",
    package + ".phoneuse.Hotword": "public static void off(Object context) {}",
    # The listener's side: what it finds each time it is told that a voice began or ended.
    package + ".phoneuse.UseService": """
        public static final java.util.List<Boolean> voices = new java.util.ArrayList<>();
        public static void voiceChanged() { voices.add(com.teydralab.autark.android.KeepAlive.voiceLive()); }
    """,
    # The bubble that floats by permission has no part in a share.
    package + ".phoneuse.FloatBubble": "public static void look(android.app.Service carrier) {} public static void close() {} public static void screenTurned() {}",
    package + ".phoneuse.PhoneAudio": release,
    # The question itself is Android's; the person's answer goes through the production code.
    package + ".phoneuse.PhoneAudioAsk extends android.app.Activity": """
        public interface Done { void got(MediaProjection projection, String why); }
        private static final int ASK = 71;
        private static Done waiting;
        private static Runnable waitingEnd;
        private static MediaProjection newest;
        private Done done;
        private Runnable takeEnd;
        public static void ask(Context from, Runnable end, Done to) { waiting = to; waitingEnd = end; }
        public static void askFresh(Context from, Runnable end, Done to) { ask(from, end, to); }
        public static void answer(boolean yes) {
            PhoneAudioAsk asked = new PhoneAudioAsk();
            asked.done = waiting;
            asked.takeEnd = waitingEnd;
            waiting = null;
            waitingEnd = null;
            asked.onActivityResult(ASK, yes ? Activity.RESULT_OK : Activity.RESULT_CANCELED, yes ? new Intent() : null);
        }
""" + answer,
    package + ".FindSetup": "static final class Beat { Beat(Object service) {} void close() {} }",
    package + ".NativePort": """
        interface Listener { void voiceLive(boolean on, String kind, boolean connected, boolean starting); default boolean inFront() { return true; }
            default void friendTalk(boolean on) { KeepAlive.friendTalk(new Activity(), on); } }
        static final class Quiet { void stop() {} void cancel() {} }
        private final Activity activity = new Activity();
        private final Supplier<PhoneConnection> connection;
        private final Listener listener = (on, kind, connected, starting) -> KeepAlive.voice(new Activity(), on, kind, connected, starting);
        private PageLink attached;
        private PageLink.Page sink;
        private final Handler main = new Handler(Looper.getMainLooper());
        private final Quiet speech = new Quiet(), downloads = new Quiet();
        private WebMessagePort port;
        private int syncGeneration;
        private Object view, routeWatch, callSound;
        private String ridden;
        private boolean voice;
        /** As in the app: My ID stands beside the share and closes with the page. */
        private final MyIdScreen myId = new MyIdScreen();
        private boolean capability() { return false; }
        /** What the page was told, in order. */
        final java.util.List<String> sent = new java.util.ArrayList<>();
        private static String message(String... parts) { return String.join(" ", parts); }
        private void send(String text) { sent.add(text); }
        private void mixStop(String id) {}
""" + held + """
        NativePort(PhoneConnection connection) {
            this.connection = () -> connection;
""" + made + """
        }
        /** A new document of the page. */
        void newPage() { close(); port = new WebMessagePort(); attachLink(port); Handler.pass(0); }
        void live(boolean on) { voice(on, "call", true, false, on ? "ch_1" : null); }
        /** What a page says of its voice before it is connected: its `kind`, null when it is over. */
        void says(String kind, boolean starting) { voice(kind != null, kind, false, starting, null); }
        /** The page's call with a friend by My ID has its sound, or ended. */
        void friend(boolean on) { friendTalk(on); }
        ScreenShare screen() { return screen; }
""" + methods,
}
takes = f"""import android.app.Activity; import android.content.Context; import android.content.Intent; import {package}.KeepAlive;
import android.media.projection.MediaProjection; import android.media.projection.MediaProjectionManager;"""
imports = {package + ".phoneuse.PhoneAudio": takes, package + ".phoneuse.PhoneAudioAsk": takes, package + ".NativePort": """
import android.app.Activity; import android.os.Handler; import android.os.Looper; import android.os.SystemClock;
import android.webkit.WebMessage; import android.webkit.WebMessagePort; import com.teydralab.autark.android.phoneuse.*;
import com.teydralab.autark.android.relay.*; import java.util.function.Supplier;"""}

with TemporaryDirectory() as out:
    sources = [here / "ShareEndsTest.java", app / "KeepAlive.java", app / "relay/Json.java", app / "relay/PageLink.java"]
    sources.extend((app if (app / name).exists() else home) / name for name in
                   ("phoneuse/ScreenShare.java", "phoneuse/ShareWait.java", "phoneuse/ScreenSize.java", "phoneuse/PhoneAudioText.java"))
    for name, body in stubs.items():
        qualified, _, base = name.partition(" extends ")
        namespace, _, cls = qualified.rpartition(".")
        source = Path(out) / (qualified + ".java").replace(".", "/", qualified.count("."))
        source.parent.mkdir(parents=True, exist_ok=True)
        parent = " extends " + base if base else ""
        head = imports.get(qualified, "")
        source.write_text(f"package {namespace}; {head}\npublic class {cls}{parent} {{\n{body}\n}}", encoding="utf-8")
        sources.append(source)
    run([args.javac, "-encoding", "UTF-8", "-cp", out, "-d", out, *map(str, sources)], check=True)
    fixture = run([args.java, "-cp", out, package + ".ShareEndsTest"], timeout=30, stdout=PIPE, text=True)
    print(fixture.stdout, end="")
    if fixture.returncode or not fixture.stdout.splitlines()[-1:] or not fixture.stdout.splitlines()[-1].startswith("ShareEndsTest PASS"):
        raise SystemExit("ShareEndsTest failed.")
