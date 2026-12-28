// Owns: host checks of PageHello and its wiring: a page that did not hear the app's hello gets another one, a few times and never for good,
// and what is said only once waits for a page that answers.
// Never: a device test (tools/phonepc/hello.mjs takes the first hello away on a real WebView).
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class PageHelloTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android", file)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    /** A method's source, up to the closing brace on its own level. */
    private static String body(String source, String signature) {
        int from = source.indexOf(signature);
        check(from >= 0, signature + " is there");
        return source.substring(from, source.indexOf("\n    }", from));
    }

    public static void main(String[] args) throws Exception {
        long sum = 0, before = 0;
        int again = 0;
        for (long wait; (wait = PageHello.waitMs(again)) != PageHello.NEVER; again++) {
            check(wait > before, "each wait is longer than the one before");
            before = wait;
            sum += wait;
            check(again < 20, "a page that never answers is left alone");
        }
        check(PageHello.waitMs(0) == 3_000, "soon enough that nobody restarts the app for it");
        check(again == 4 && sum == 45_000, "four more within 45 s: a slow page has loaded by then");
        check(PageHello.waitMs(-1) == PageHello.NEVER && PageHello.waitMs(100) == PageHello.NEVER, "no wait outside that");

        String port = source("NativePort.java"), hello = body(port, "private void hello(");
        check(hello.contains("if (port == mine) { heard(mine); receive(message.getData()); }"), "whatever the page says first is its answer");
        check(hello.contains("if (port == mine && answered != mine) hello(loaded, loaded.getUrl(), again + 1);"), "only the page's newest port asks again, and at the address the page is at by then");
        check(!hello.contains("sendCrash();") && !hello.contains("sendFeedbackOpen();") && !hello.contains("sendShared();"), "a port nobody may hear gets nothing that is said once");
        String heard = body(port, "private void heard(");
        check(heard.contains("sendCrash();") && heard.contains("sendFeedbackOpen();") && heard.contains("sendShared();") && heard.contains("myId.page.answered();"), "the page that answers gets it");
        check(body(port, "void share(").contains("sendShared();") && body(port, "void leave()").contains("shared = null;"), "a share waits for its page and never reaches another company's");
        System.out.println("PageHelloTest: " + assertions + " assertions passed");
    }
}