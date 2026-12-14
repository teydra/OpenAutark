// Owns: host checks that the bubble's call never waits on the chat's title (Sara's S23 test of 9.12.2026: the chat list was
// open with a chat ticked, the line "Der Chat für den Anruf lädt noch – gleich noch mal." stayed under the input and the call
// never started – the title comes from an async chats.get or a stored name and may never arrive). A chosen chat starts the
// call by its id; only no chat or a gone chat says why. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class BubbleCallHeadTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String method(String text, String head) {
        int at = text.indexOf(head);
        check(at >= 0, "method present: " + head);
        int end = text.indexOf("\n    }\n", at);
        return text.substring(at, end < 0 ? text.length() : end);
    }

    public static void main(String[] args) throws Exception {
        // a chosen chat calls, whatever its title is
        check(BubbleTarget.callProblem("ch_a", false) == null, "a chosen chat can be called (English)");
        // no chat and a gone chat still say why
        check(BubbleTarget.callProblem(null, false).contains("No chat"), "no chat says so in English");
        check(BubbleTarget.callProblem("ch_a", true).contains("is gone"), "a gone chat says so in English");

        // the wiring: the head's problem comes from callProblem and no line waits for a title
        String todo = source("app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java");
        String problem = method(todo, "private String headProblem()");
        check(problem.contains("BubbleTarget.callProblem(headId, headGone)"), "headProblem asks callProblem");
        check(!problem.contains("headTitle"), "headProblem never reads the title");
        check(!todo.contains("lädt noch") && !todo.contains("still loading"), "no 'still loading' line is left for the call");
        String call = method(todo, "private void call()");
        check(call.contains("headProblem()") && call.contains("PhoneRoutes.call(headId)"), "the call goes by headId");
        System.out.println("BubbleCallHeadTest ok (" + assertions + " checks)");
    }
}
