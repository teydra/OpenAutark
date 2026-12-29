// Owns: host checks of the too-old-WebView decision (WebViewAge, 3.1.59): who is stopped, who never is, and where the button leads;
// that MainActivity asks before it creates a WebView or loads the page, and that a phone where no call can start does not ring.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class WebViewAgeTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String agent(String chrome) {
        return "Mozilla/5.0 (Linux; Android 11; sdk_gphone_x86 Build/RSR1; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 " + chrome + " Mobile Safari/537.36 AutarkAndroid/0.3.76";
    }

    public static void main(String[] args) throws Exception {
        check(WebViewAge.tooOld(agent("Chrome/83.0.4103.106")) && WebViewAge.tooOld(agent("Chrome/84.0.4147.125")), "below 85 the page's script cannot be read");
        check(!WebViewAge.tooOld(agent("Chrome/85.0.4183.81")) && !WebViewAge.tooOld(agent("Chrome/91.0.4472.114")), "85 and Android 12's 91 open the page");
        check(!WebViewAge.tooOld(agent("Chrome/143.0.0.0")) && !WebViewAge.tooOld(agent("Chrome/1000.0.0.0")), "a new one, also with four digits");
        check(!WebViewAge.tooOld(null) && !WebViewAge.tooOld("") && !WebViewAge.tooOld(agent("Chrome/beta")) && !WebViewAge.tooOld(agent("Chrome")), "an unknown version never blocks");
        check(!WebViewAge.tooOld(agent("HuaweiBrowser/12.0.4.1 Chrome/99.0.4844.88")) && !WebViewAge.tooOld(agent("SamsungBrowser/28.0 Chrome/130.0.0.0")), "a maker's own count is not the engine's");
        check(WebViewAge.version(agent("Chrome/83.0.4103.106")) == 83 && WebViewAge.version("wv") == 0, "the number the sentence names");

        check(WebViewAge.inPlay("com.google.android.webview") && WebViewAge.inPlay("com.google.android.webview.beta") && WebViewAge.inPlay("com.google.android.webview.dev"), "Google's WebView is updated in Play");
        check(WebViewAge.inPlay("com.android.chrome") && WebViewAge.inPlay("com.chrome.canary"), "Chrome too");
        check(!WebViewAge.inPlay("com.android.webview") && !WebViewAge.inPlay("com.huawei.webview") && !WebViewAge.inPlay(null), "the system's own and a maker's come with the system");

        check(WebViewAge.title("com.google.android.webview", 83).equals("Android System WebView is too old") && WebViewAge.title("com.android.chrome", 83).equals("Chrome is too old"), "the title names what is too old");
        check(WebViewAge.title(WebViewAge.GOOGLE, 0).equals("Android System WebView is missing"), "or that there is none");
        check(WebViewAge.reason("com.android.webview", 83).contains("version 83") && WebViewAge.reason(null, 83).contains("needs 85 or newer"), "both versions stand there");
        check(WebViewAge.step(83, true).contains("Google Play") && !WebViewAge.step(83, false).contains("Google Play") && WebViewAge.step(83, false).contains("system update"), "the step is one this phone can take");
        check(WebViewAge.step(0, false).contains("turn it on under Settings › Apps") && WebViewAge.step(0, false).contains("system update") && !WebViewAge.step(83, false).contains("turn it on"), "without Google Play too, one that is turned off is turned on");
        check(WebViewAge.button(83, true).equals("Update") && WebViewAge.button(83, false).equals("Open system update") && WebViewAge.button(0, true).equals("Open Google Play"), "the button says where it leads");

        java.util.function.Supplier<String> unasked = () -> { throw new AssertionError("a good phone loads nothing for a ring"); };
        check(WebViewAge.takesCalls("143.0.7499.34", unasked) && WebViewAge.takesCalls("85.0.4183.81", unasked), "a good WebView rings, told by its package alone");
        check(!WebViewAge.takesCalls("83.0.4103.106", () -> agent("Chrome/83.0.4103.106")), "too old: no ring");
        check(!WebViewAge.takesCalls(null, () -> null) && !WebViewAge.takesCalls("83.0.4103.106", () -> null), "missing, turned off or not starting: no ring");
        check(WebViewAge.takesCalls(null, () -> agent("Chrome/143.0.0.0")) && !WebViewAge.takesCalls(null, () -> agent("Chrome/83.0.4103.106")), "Android names no package for a moment: the engine decides");
        check(WebViewAge.takesCalls("12.0.4.1", () -> agent("Chrome/99.0.4844.88")) && !WebViewAge.takesCalls("12.0.4.1", () -> agent("Chrome/83.0.4103.106")), "a maker's own count: the engine decides");
        check(WebViewAge.takesCalls("null", () -> agent("Chrome/99.0.4844.88")) && WebViewAge.takesCalls("", () -> ""), "an unknown version rings");
        String notice = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/CallNotice.java")), StandardCharsets.UTF_8);
        String arrives = notice.substring(notice.indexOf("private static void receive("), notice.indexOf("public static void restore("));
        int asked = arrives.indexOf("if (!ring.forThisPhone || !WebViewScreen.takesCalls(app)) {");
        check(asked > 0 && asked < arrives.indexOf("CALLS.add(") && asked < arrives.indexOf("CallConnectionService.ring(") && asked < arrives.indexOf("post(app, in)"), "asked before the card, Telecom and the notice");

        String main = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/MainActivity.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        String start = main.substring(main.indexOf("private void start(Bundle state) {"));
        check(start.indexOf("WebViewScreen.missing(this)") < start.indexOf("port = new NativePort("), "a missing WebView is asked for before anything needs one");
        String load = main.substring(main.indexOf("private void loadPage() {"), main.indexOf("web.loadUrl(origin + path)"));
        check(load.contains("if (tooOld()) return;"), "the page never starts on one too old");
        check(main.contains("private void showPair(String code, boolean adding, Runnable back) {\n        if (tooOld()) return;"), "nor does a pairing, which would only end there");
        check(main.contains("Intent first = state == null ? getIntent() : state.getParcelable(UNHANDLED);") && main.contains("out.putParcelable(UNHANDLED, waits);")
                && main.contains("new Arrivals<>(() -> started && !moving && !WebViewScreen.on(content) && java.util.Objects.equals(AgentScreen.sign(this), companies.screen()), this::arrive)") && start.indexOf("else showStart(null);") > 0 && start.indexOf("else showStart(null);") < start.indexOf("arrivals.pass()"), "a pair link, share or notice waits for a WebView that can show it, and is handled once (Arrivals)");
        check(main.contains("if (intent.hasCategory(Intent.CATEGORY_LAUNCHER)) return;") && main.indexOf("if (intent.hasCategory(Intent.CATEGORY_LAUNCHER)) return;") < main.indexOf("arrivals.came(intent, "), "one that comes in meanwhile waits too; the app's icon does not take its place");
        check(main.contains("if (state != null && state.getBoolean(SENT)) sent = first;") && main.contains("out.putBoolean(SENT, waits == sent);"), "a link just tapped stays a fresh one for ConnectionAddress.follows");
        String look = main.substring(main.indexOf("private void lookAgain() {"), main.indexOf("private void resumed() {"));
        check(look.contains("keys.removeCallbacks(look);\n        if (paused) return;") && look.contains("if (WebView.getCurrentWebViewPackage() != null && WebViewScreen.there(this)) recreate(); else keys.postDelayed(look, 3000);")
                && main.contains("if (viewless) { paused = false; lookAgain(); return; }"), "without a WebView the app in front looks again by itself");
        check(main.contains("if (incoming != null && !WebViewScreen.on(content)) incomingCard.addView("), "no Accept over a screen that cannot take the call");
        String manifest = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/AndroidManifest.xml")), StandardCharsets.UTF_8);
        check(manifest.substring(0, manifest.indexOf("</queries>")).contains("<package android:name=\"com.android.vending\" />"), "Android 11+ lets the app see Google Play, else the button misses it");
        System.out.println(assertions + " WebView age assertions passed.");
    }
}
