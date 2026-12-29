// Host checks of LateLink: a move between the person's screen and an agents' that Android reports late. An agent's link leaves
// nothing on the person's pairing screen, the person's own link and code always do; and that MainActivity asks it on both ways.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public final class LateLinkTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String source(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/" + file)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        long came = 50_000;
        LateLink late = new LateLink();
        check("123456782".equals(late.own("123456782", came)) && late.own(null, came) == null && late.back(came) == null, "no link came: what the person has is theirs");

        // it opened on the person's screen, and only then the app went to the agents'
        late.opened("482913076", null, came);
        check(late.own("482913076", came + 600) == null, "an agent's link does not wait for the person");
        check("123456782".equals(late.own("123456782", came + 600)), "a code the person typed since does");
        check("482913076".equals(late.own("482913076", came + LateLink.MS + 1)), "a move long after it is another matter: the code stays the person's");
        late.opened("482913076", "123456782", came);
        check("123456782".equals(late.own("482913076", came + 600)), "the person's code it stood over waits for them again");

        // a link names its company's key too: what stands on the screen is compared as a whole (PairScreens.held)
        String link = "A".repeat(43) + "#482913076";
        LateLink withKey = new LateLink();
        withKey.opened(link, null, came);
        check(withKey.own(link, came + 600) == null && "482913076".equals(withKey.own("482913076", came + 600)), "an agent's link with a key goes as well; the same digits, typed since, stay");
        check(source("pair/PairScreens.java").contains("return opened.link(ConnectionAddress.code(entered.getText().toString()));"), "the pairing screen says the link as it came");

        // it lay on an agents' screen, and only then the app came to the person's
        late.left("482913076", came);
        check("482913076".equals(late.back(came + 600)) && "482913076".equals(late.back(came + 600)), "the person's own link opens after all; asking changes nothing");
        check(late.back(came + LateLink.MS + 1) == null, "long after it the app came for another reason");
        late.over();
        check(late.back(came + 600) == null, "as it did when something else opened it since");
        check("123456782".equals(late.own("482913076", came + 700)), "which says nothing about a link that stands on the person's screen");

        String main = source("MainActivity.java");
        check(main.contains("private String ownCode() { return late.own(atHome() ? HomePage.waiting() : PairScreens.held(this), SystemClock.elapsedRealtime()); }")
                && main.contains("            String code = ownCode();\n            if (code != null) CompanyLink.waitingLink(this).keep(code, System.currentTimeMillis());"), "asked when the app leaves the person's screen");
        String back = "        } else if (sign == null) {\n            String code = late.back(SystemClock.elapsedRealtime());\n            if (code != null) CompanyLink.waitingLink(this).keep(code, System.currentTimeMillis());";
        String moved = main.substring(main.indexOf("private void screenMoved() {"));
        check(moved.contains(back) && moved.indexOf(back) < moved.indexOf("followWaiting();"), "and when it comes to it, before the waiting link opens there");
        check(main.contains("if (intent == sent && intent != shells) late.left(linked, came);") && main.contains("if (followed && intent == shells) {"), "only a link Android's shell opened counts as an agent's here; a browser's or a camera's never does");
        String brought = main.substring(main.indexOf("@Override protected void onNewIntent(Intent intent) {"), main.indexOf("private void screenMoved() {"));
        check(brought.indexOf("Intent.CATEGORY_LAUNCHER") > 0 && brought.indexOf("Intent.CATEGORY_LAUNCHER") < brought.indexOf("late.over();") && brought.indexOf("late.over();") < brought.indexOf("arrivals.came(intent, "), "the next thing that opens the app ends it, its icon does not: a person taps it to get to their link");
        check(main.contains("if (state != null && state.getBoolean(SHELLS)) shells = first;") && main.contains("out.putBoolean(SHELLS, waits == shells);"), "a screen Android makes anew still knows who opened it");
        System.out.println(assertions + " late link assertions passed.");
    }
}
