// Owns: host checks of the bubble in Autark Lite from the website, read from the sources: only that APK asks to draw over other apps,
// the bubble never opens an accessibility window or a picture there, its words go out all the same, and the question for the
// permission waits for the person's tap. Never: a device test (whether it floats, only a phone shows).
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

public final class LiteBubbleTest {
    private static final String APP = "app/src/main/java/com/teydralab/autark/android/";
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException { return text(Paths.get(System.getProperty("autark.android"), path)); }

    private static String text(Path file) throws java.io.IOException {
        return new String(Files.readAllBytes(file), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** From `head` to the next closing brace at a method's indentation. */
    private static String method(String text, String head) {
        int at = text.indexOf(head);
        check(at >= 0, "method present: " + head);
        int end = text.indexOf("\n    }\n", at);
        return text.substring(at, end < 0 ? text.length() : end);
    }

    public static void main(String[] args) throws Exception {
        permission();
        windows();
        withoutPicture();
        question();
        carrier();
        System.out.println("LiteBubbleTest: " + assertions + " assertions passed");
    }

    /** Google Play's Lite and the whole version must not ask for it: only the folder of flavor site with buildType playLite may. */
    private static void permission() throws Exception {
        List<Path> manifests;
        try (Stream<Path> files = Files.walk(Paths.get(System.getProperty("autark.android"), "app/src"))) {
            manifests = files.filter(file -> file.endsWith("AndroidManifest.xml")).collect(Collectors.toList());
        }
        int asking = 0;
        for (Path manifest : manifests) {
            if (!text(manifest).contains("SYSTEM_ALERT_WINDOW")) continue;
            asking++;
            check(manifest.getParent().getFileName().toString().equals("sitePlayLite"), "only the website's Lite floats by permission: " + manifest);
        }
        check(asking == 1, "the website's Lite asks to draw over other apps");
        String lite = source("app/src/sitePlayLite/AndroidManifest.xml");
        check(lite.split("<uses-permission").length == 2 && !lite.contains("<service") && !lite.contains("<application"), "that permission and nothing else");
    }

    /** Android refuses an accessibility window to an app without the service, and the app would crash on it. */
    private static void windows() throws Exception {
        String host = source(APP + "phoneuse/BubbleHost.java");
        check(host.contains("return whole != null ? WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY : WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;"),
                "the whole version keeps its window, Lite gets the app's");
        check(host.contains("floats = !UseConsent.available(context) && asksToFloat(context)"), "a build with phone use never floats by permission");
        for (String file : new String[] { "TodoButton", "DropBin", "WakeGlow", "ShotFlash", "BubbleCamera" }) {
            String window = source(APP + "phoneuse/" + file + ".java");
            check(!window.contains("TYPE_ACCESSIBILITY_OVERLAY") && window.contains(".windowType()"), "BubbleHost picks the window type of " + file);
        }
        check(source(APP + "phoneuse/UseService.java").contains("todo = new TodoButton(BubbleHost.of(this));"), "phone use carries its bubble itself");
    }

    private static void withoutPicture() throws Exception {
        String host = source(APP + "phoneuse/BubbleHost.java");
        check(host.contains("boolean takesPictures() { return whole != null && Build.VERSION.SDK_INT >= 30; }"), "pictures: phone use on Android 11 and newer");
        check(method(host, "Bitmap capture(").contains("if (whole == null) throw ShotFail.of(ShotFail.Why.LITE);"), "no picture is tried in Lite");
        String send = method(source(APP + "phoneuse/TodoButton.java"), "private TodoPost.Shot requiredPicture(");
        int words = send.indexOf("if (!service.takesPictures()) return null;");
        check(words >= 0 && words < send.indexOf("throw new NoPicture(none);"), "where no picture is possible the words go out alone, not held back");
    }

    private static void question() throws Exception {
        String lite = source(APP + "phoneuse/LiteBubble.java");
        String look = method(lite, "public static void look(");
        check(look.indexOf("if (!BubbleHost.floats(carrier)) return;") >= 0
                && look.indexOf("BubbleHost.floats") < look.indexOf("Settings.canDrawOverlays") && look.indexOf("Settings.canDrawOverlays") < look.indexOf("new TodoButton("),
                "no bubble without the build's and the person's yes");
        check(!look.contains("ask(") && !source(APP + "MainActivity.java").contains("LiteBubble") && !source(APP + "KeepAlive.java").contains("LiteBubble.ask("),
                "the question never comes by itself");
        check(method(lite, "private static void back(").contains("away == null ? null"), "the second hint only after the person went to the list");
        String pull = source(APP + "phoneuse/BubblePull.java");
        String enable = method(pull, "static void enable(");
        check(enable.indexOf("LiteBubble.ask(activity)") >= 0 && enable.indexOf("LiteBubble.ask(activity)") < enable.indexOf("PhoneUseUpgrade.prompt(activity)"),
                "Lite asks for its own permission instead of offering the whole version");
    }

    /** The bubble goes with the service that carries it, and the switch that would listen without a right to the microphone stays away. */
    private static void carrier() throws Exception {
        String keep = source(APP + "KeepAlive.java");
        check(method(keep, "public int onStartCommand(").contains("LiteBubble.look(this);") && method(keep, "public void onDestroy(").contains("LiteBubble.close();"),
                "KeepAlive brings and takes Lite's bubble");
        check(source(APP + "phoneuse/Hotword.java").contains("return supported() && hasMicrophone(context) && !BubbleHost.floats(context);"), "no dead \"Hey Autark\" switch in Lite");
        String service = source(APP + "phoneuse/UseService.java");
        for (String head : new String[] { "public static void callBack()", "public static void microphone()", "public static void voiceChanged()",
                "public static void appFront(boolean front)", "public static void forgetDraft(Context context, String origin)" })
            check(method(service, head).contains("TodoButton button = BubbleHost.todo();"), "the app reaches Lite's bubble too: " + head);
    }
}
