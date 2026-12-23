// Owns: host checks of ShotFail: every way the bubble gets no picture has its own plain sentence (Stanislaus, 18.12.2026: the phone
// only said that it failed), and the window list (BubbleCapture.Windows) says which window lies over the page.
// Never: a device test; which windows a phone really lists only the phone shows.
package com.teydralab.autark.android.phoneuse;

import java.util.HashSet;

public final class ShotFailTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static void sentences() {
        HashSet<String> said = new HashSet<>();
        for (ShotFail.Why why : ShotFail.Why.values()) {
            String text = ShotFail.of(why).say();
            check(text.endsWith(".") && text.length() <= 140, "a whole short sentence: " + why);
            check(!text.toLowerCase(java.util.Locale.ROOT).contains("failed") && !text.contains("safe screenshot"), "it says what is wrong, not that it failed: " + why);
            check(said.add(text), "its own sentence: " + why);
            String send = ShotFail.of(why).atSend();
            check(send.startsWith("Not sent. " + ShotFail.of(why).what() + " ") && send.endsWith(".") && !send.contains("Attach a photo"), "Send says what is wrong and offers itself: " + why);
            check(text.startsWith(ShotFail.of(why).what() + " "), "the reason comes first: " + why);
        }
        check(ShotFail.of(ShotFail.Why.OLD_ANDROID).say().contains("Android 11"), "old Android names the version");
        check(ShotFail.of(ShotFail.Why.TYPED_BEFORE).say().contains("restart"), "typed before: a restart helps");
        check(ShotFail.of(ShotFail.Why.LOCKED).say().contains("Unlock"), "locked: unlock");
        check(ShotFail.refused(6).atSend().contains("Send it without the screenshot."), "a protected app: Send goes without");
        check(ShotFail.covered("Edge panels", "com.samsung.edge").atSend().contains("\"Edge panels\" lies over the app. Close it"), "Send names the cover too");
    }

    private static void refused() {
        check(ShotFail.refused(2).say().contains("Accessibility"), "no access: the switch to use");
        check(ShotFail.refused(3).say().contains("second"), "too soon: one a second");
        check(ShotFail.refused(6).say().contains("does not allow"), "a protected app is named as such");
        for (int code : new int[]{1, 4, 5, 99}) {
            String text = ShotFail.refused(code).say();
            check(text.contains("(" + code + ")"), "any other code stays readable: " + code);
            check(text.contains("Try again") && text.contains("Accessibility") && text.length() <= 140, "and names the switch that helps when trying again does not: " + code);
        }
        for (int code = 1; code <= 6; code++) check(ShotFail.refused(code).log().equals("refused " + code), "the log keeps Android's code");
    }

    /** What the AI reads: the reason, the log's word for it, and a way on; only Android's own limit says to wait a second. */
    private static void forAi() {
        HashSet<String> said = new HashSet<>();
        for (ShotFail.Why why : ShotFail.Why.values()) {
            String text = ShotFail.of(why, "detail").forAi();
            check(text.startsWith("No screenshot: " + ShotFail.of(why).what() + " (") && text.contains(" detail)"), "reason and detail: " + why);
            check(said.add(text), "its own sentence: " + why);
            check(text.contains("second.") == (why == ShotFail.Why.TOO_SOON), "one a second only where that is the reason: " + why);
            check(text.contains("phone.ui_tree") == (why != ShotFail.Why.TOO_SOON), "otherwise the way without a picture: " + why);
        }
        check(ShotFail.refused(4).forAi().contains("(refused 4)"), "Android's own code reaches the AI");
    }

    private static void covered() {
        check(ShotFail.covered("Edge panels", "com.samsung.edge").say().contains("Edge panels"), "the cover's name is in the sentence");
        check(ShotFail.covered("Edge panels", "com.samsung.edge").log().equals("covered com.samsung.edge"), "the log has the package");
        for (String none : new String[]{null, ""}) {
            check(!ShotFail.covered(none, none).say().contains("null") && ShotFail.covered(none, none).say().contains("Another window"), "a cover without a name");
            check(ShotFail.covered(none, none).log().equals("covered unknown"), "and in the log");
        }
    }

    /** The share of the page a cover may hide: a window picture leaves it out, so a small one hides nothing the person needs to judge. */
    private static void small() {
        check(BubbleCapture.small(60, 300, 1080, 2400), "an edge panel's handle");
        check(BubbleCapture.small(180, 180, 1080, 2400), "a floating chat head");
        check(!BubbleCapture.small(1080, 2400, 1080, 2400), "the notification shade over everything");
        check(!BubbleCapture.small(1080, 600, 1080, 2400), "a quarter of the page");
        check(!BubbleCapture.small(0, 0, 1080, 2400) && !BubbleCapture.small(-5, 20, 1080, 2400), "bounds nobody knows are not small");
        check(!BubbleCapture.small(60, 300, 0, 0), "no screen");
        check(!BubbleCapture.small(Integer.MAX_VALUE, Integer.MAX_VALUE, 1080, 2400), "no overflow");
    }

    private static void why() {
        BubbleCapture.Windows list = new BubbleCapture.Windows();
        list.application(1, "page", 2, true, false, true);
        list.other(5, 3, false, true, "com.samsung.edge");
        check(list.page(false, 10, 20, 0) != null, "a harmless cover leaves the page");
        list.other(6, 4, false, false, "com.cover");
        check(list.page(false, 10, 20, 0) == null && list.why().log().equals("covered com.cover"), "the cover is named");

        list = new BubbleCapture.Windows();
        list.other(6, 4, true, true, "com.shade");
        list.application(1, "page", 2, false, false, true);
        check(list.page(false, 10, 20, 0) == null && list.why().log().equals("covered com.shade"), "a focused window is never harmless");

        list = new BubbleCapture.Windows();
        list.other(6, 1, false, false, "com.below");
        list.application(1, "page", 2, true, false, true);
        list.application(2, "other", 3, false, false, true);
        check(list.page(false, 10, 20, 0) == null && list.why().why == ShotFail.Why.TWO_APPS, "two apps; a window below is not the reason");

        list = new BubbleCapture.Windows();
        list.application(1, "page", 2, true, false, false);
        check(list.page(false, 10, 20, 0) == null && list.why().why == ShotFail.Why.TWO_APPS, "an app that does not fill the screen");

        list = new BubbleCapture.Windows();
        check(list.page(false, 10, 20, 0) == null && list.why().why == ShotFail.Why.CHANGED, "no app in front yet");
    }

    private static void routes() {
        BubbleCapture.Session clean = BubbleCapture.Session.connected(3, null);
        check(clean.denied(29).why == ShotFail.Why.OLD_ANDROID, "Android 10");
        check(clean.launch().denied(34).why == ShotFail.Why.TYPING, "the editor is opening");
        check(clean.launch().attached().ended().denied(33).why == ShotFail.Why.TYPED_BEFORE, "typed before on Android 13");
    }

    public static void main(String[] args) {
        sentences();
        refused();
        forAi();
        covered();
        small();
        why();
        routes();
        System.out.println("ShotFailTest: " + assertions + " assertions passed.");
    }
}
