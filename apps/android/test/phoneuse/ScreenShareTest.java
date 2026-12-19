// Owns: host checks of the phone's screen shared in a call (19.12.2026): ScreenSize – the pictures keep the screen's shape, at
// most SHORT px on the short side, never larger than the screen, even sides, and a buffer row's padding is counted; and the
// wiring read from the sources (the page's messages, every end of a share, the callback before the display, KeepAlive's type
// let go only by its holder, and its notice while a screen is shared). Never: a device test (the question, the capture and the pictures run on a phone).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class ScreenShareTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        size(1440, 2960, 720, 1480); // the S9
        size(2960, 1440, 1480, 720); // turned
        size(1080, 2340, 720, 1560);
        size(540, 961, 540, 962); // a small screen stays, its sides even
        check(ScreenSize.rowPixels(2944, 4) == 736, "a row's padding counts as pixels to cut off");
        wiring();
        System.out.println("ScreenShareTest: " + assertions + " assertions passed");
    }

    private static void size(int width, int height, int wide, int high) {
        int[] got = ScreenSize.of(width, height);
        check(got[0] == wide && got[1] == high, width + "x" + height + " became " + got[0] + "x" + got[1]);
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/" + path)), StandardCharsets.UTF_8);
    }

    private static void wiring() throws Exception {
        String port = source("NativePort.java");
        for (String step : new String[] { "start", "next", "stop" })
            check(port.contains("case \"screen." + step + "\": screen." + step + "(text(in, \"id\")); break;"), "the page's screen." + step);
        check(port.contains(".put(\"screenShare\", true)"), "the page knows the app can share its screen");
        check(port.contains("screen.stop(null);\n        mixStop(null);"), "the page's end stops the share");
        check(port.contains("main.removeCallbacks(voiceGone);\n        if (!on) main.postDelayed(voiceGone, VOICE_GONE_MS);") && port.contains("voiceGone = () -> screen.stop(null);"), "the call's end stops the share, a voice away for a moment does not");
        String share = source("phoneuse/ScreenShare.java");
        check(share.indexOf("projection.registerCallback(watch, main)") > 0 && share.indexOf("projection.registerCallback(watch, main)") < share.indexOf("projection.createVirtualDisplay("), "Android 14+ wants the callback before the display");
        check(share.contains("if (mine != round) { release(projection, end); return; }"), "a share that went while Android asked lets its projection go");
        check(share.contains("if (asked == null && gone != null) send.to(\"screen.stopped\", gone, null, null);"), "a share the phone ends, also one still asking, is answered");
        check(share.contains("onReceive(Context context, Intent off) { ended(Capture.this.id); }") && share.contains("registerReceiver(dark, new IntentFilter(Intent.ACTION_SCREEN_OFF))") && share.contains("unregisterReceiver(dark)"), "the screen going off ends the share");
        check(share.contains("lit.acquire(LIT_MAX_MS)") && share.contains("if (lit.isHeld()) lit.release();"), "the screen stays lit while it is shared, and only then");
        check(share.indexOf("KeepAlive.shares(end)") > 0 && share.indexOf("KeepAlive.shares(end)") < share.indexOf("PhoneAudioAsk.ask("), "the notice knows a share from a take before Android answers");
        String keep = source("KeepAlive.java");
        check(keep.contains("sharing ? \"Sharing your screen\"") && keep.contains("if (sharing) builder.addAction(new Notification.Action.Builder(null, \"Stop sharing\""), "the notice says that the screen is shared, with its own stop");
        check(keep.contains("if (phoneEnd != null && phoneEnd == screenEnd) phoneEnd.run();"), "Stop sharing ends the share, never a take or the call");
        check(keep.contains("boolean voiceSame = on == live && Objects.equals(what, kind) && phone == phoneCallWanted;"), "a share leaves the call's audio alone");
        check(share.contains("KeepAlive.phoneAudioEnded(activity, end)") && keep.contains("if (phoneEnd == end) phoneAudio(context, null)"), "a share lets go only of a type it still holds");
    }
}
