package com.teydralab.autark.android.shell;

// Pairs Autark with Android's debugging while the person is on Android's own page for it: the six digits and the port stand in
// a window that closes when the page is left, so phone use reads them there instead of the person carrying them over.
// Owns: that one look (five minutes at most, only after the person's switch in ShellSetup), the pairing and the first start
// of the helper, and bringing ShellSetup back to the front once that is done.
// Never: reads a window of another app than Android's Settings, keeps or logs the digits, or taps anything there.

import android.content.Context;
import android.content.pm.ResolveInfo;
import android.os.SystemClock;
import android.util.Log;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import com.teydralab.autark.android.phoneuse.UseService;
import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class ShellPairing {
    private static final long LOOK_MS = 5 * 60_000;
    private static final String WAITING = "Waiting for the pairing code on Android's page…";
    /** "192.168.1.20:37215", an IPv6 address in brackets, or a name as "Android_EVO8L6OI.local:46297" (Android 17). */
    private static final Pattern CODE = Pattern.compile("[0-9]{6}"), ADDRESS = Pattern.compile("[0-9A-Za-z._:%\\[\\]-]+:([0-9]{4,5})");
    private static volatile Thread looking;
    /** What ShellSetup shows meanwhile, and when it did not work; or null. */
    private static volatile String doing, failed;

    private String code;
    private int port;

    private ShellPairing() { }

    static String doing() { return looking == null ? null : doing; }

    /** No code yet: whoever is back in Autark by now still needs the steps (Android closes its page when developer options are off). */
    static boolean waiting() { return WAITING.equals(doing()); }

    static String failed() { return failed; }

    static synchronized void begin(Context context, String device) {
        stop();
        doing = WAITING;
        Context app = context.getApplicationContext();
        Thread thread = looking = new Thread(() -> look(app, device), "full-access-pairing");
        thread.setDaemon(true);
        thread.start();
    }

    static synchronized void stop() {
        Thread was = looking;
        looking = null;
        failed = null;
        if (was != null) was.interrupt();
    }

    private static void look(Context context, String device) {
        String tried = null;
        boolean paired = false;
        Runnable rest = AdbPort.awake(context);
        try {
            ShellReturn.pairing(context);
            ResolveInfo page = context.getPackageManager().resolveActivity(ShellSetup.debuggingPage(), 0);
            String settings = page == null ? "com.android.settings" : page.activityInfo.packageName;
            for (long end = SystemClock.elapsedRealtime() + LOOK_MS; SystemClock.elapsedRealtime() < end && ShellState.granted(context, device); Thread.sleep(500)) {
                ShellPairing seen = read(settings);
                if (seen.code == null || seen.code.equals(tried)) continue;
                int port = seen.port != 0 ? seen.port : AdbPort.find(context, AdbPort.PAIR, 3_000);
                if (port == 0) continue;
                tried = seen.code;
                try { AdbPairing.pair(port, seen.code, AdbKey.of()); }
                catch (AdbFailure again) {
                    if (again.kind != AdbFailure.Kind.WRONG_CODE && again.kind != AdbFailure.Kind.NOT_THERE) throw again;
                    continue; // the window was closed, or shows another code by now
                }
                paired = true;
                doing = "Connecting…";
                ShellReturn.paired(context);
                ShellReturn.connect(context);
                return;
            }
        } catch (InterruptedException stopped) {
            return;
        } catch (IOException | RuntimeException broken) {
            Log.w("AutarkFullAccess", "the pairing did not work", broken);
            if (looking == Thread.currentThread()) failed = ShellWords.failed(broken);
        } finally {
            rest.run();
            boolean mine = looking == Thread.currentThread();
            if (mine) looking = null;
            if (mine && (paired || failed != null)) ShellSetup.front(context, device); // not before: leaving the page closes the window with the code
        }
    }

    private static ShellPairing read(String settings) {
        UseService service = UseService.current();
        if (service != null) for (AccessibilityWindowInfo window : service.getWindows()) {
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || !settings.contentEquals(String.valueOf(root.getPackageName()))) continue;
            ShellPairing here = new ShellPairing();
            here.read(root, 0);
            if (here.code != null) return here;
        }
        return new ShellPairing();
    }

    private void read(AccessibilityNodeInfo node, int depth) {
        if (node == null || depth > 40) return;
        String text = String.valueOf(node.getText()).trim();
        if (CODE.matcher(text).matches()) code = text;
        Matcher address = ADDRESS.matcher(text);
        if (address.matches()) port = Integer.parseInt(address.group(1));
        for (int i = 0; i < node.getChildCount(); i++) read(node.getChild(i), depth + 1);
    }
}
