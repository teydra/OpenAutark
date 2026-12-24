// Owns: CodeSwitch against a disk that cannot be written: what the page shows is what holds after the app's next start.
// Run with python3 apps/android/test/code/kept/run.py --java <java> --javac <javac> from the repository root.
package com.teydralab.autark.android.code;

import android.content.Context;
import android.content.SharedPreferences;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

public final class CodeSwitchTest {
    private static final Context app = new Context();
    private static int checks;

    public static void main(String[] args) {
        begin();
        check(CodeSwitch.set(app, "a", true) && holds("a", true), "On is kept");
        check(CodeSwitch.set(app, "a", false) && holds("a", false), "Off is kept");

        begin("a", "b");
        SharedPreferences.full = true;
        check(CodeSwitch.set(app, "a", false) && holds("a", false), "Off is kept without room on the disk");
        check(holds("b", false), "with it goes the other company's yes, never the other way round");
        begin("a", "b");
        AgentCode.runs = "b";
        check(CodeSwitch.set(app, "a", false) && "b".equals(AgentCode.runs), "Off leaves alone what runs for another company");
        check(CodeSwitch.set(app, "a", true), "the test's own beginning");
        SharedPreferences.full = true;
        check(CodeSwitch.set(app, "a", false) && AgentCode.runs == null, "unless that company's yes went with it");

        begin("a");
        SharedPreferences.stuck = true;
        check(!CodeSwitch.set(app, "a", false) && holds("a", true), "an Off that cannot be kept at all is not shown as one");
        SharedPreferences.stuck = false;
        check(CodeSwitch.set(app, "a", false) && holds("a", false), "and can be tried again");

        begin("b");
        SharedPreferences.full = true;
        check(!CodeSwitch.set(app, "a", true) && holds("a", false), "an On that cannot be kept does not hold");
        check(holds("b", true), "and leaves the other company alone");
        begin("b");
        AgentCode.runs = "a"; // began while the yes was in memory only
        SharedPreferences.full = true;
        check(!CodeSwitch.set(app, "a", true) && AgentCode.runs == null, "and what began on it ends with it");
        begin("b");
        SharedPreferences.stuck = true;
        check(!CodeSwitch.set(app, "a", true) && holds("a", false) && holds("b", true), "nor on a disk that takes nothing");

        begin("a", "b");
        AgentCode.runs = "b";
        check(CodeSwitch.asks(app, "a") && !CodeSwitch.asks(app, "a"), "the person is told once");
        SharedPreferences.full = true;
        CodeSwitch.forget(app, "a");
        check(AgentCode.runs == null, "a company that leaves without room on the disk ends what runs on a yes that went too");
        check(holds("a", false), "a company that left has no yes any more");
        SharedPreferences.full = false;
        check(CodeSwitch.asks(app, "a"), "and is told of anew when it comes back");

        Set<String> waits = Arrays.stream(CodeSwitch.class.getDeclaredMethods()).filter(each -> Modifier.isSynchronized(each.getModifiers())).map(Method::getName).collect(Collectors.toSet());
        check(waits.equals(Set.of("allow", "drop", "asks")), "whatever writes waits for the change before it: " + waits);

        System.out.println("CodeSwitchTest: " + checks + " checks passed");
    }

    /** A disk with room, and these companies' yes on it. */
    private static void begin(String... allowed) {
        SharedPreferences.full = SharedPreferences.stuck = false;
        AgentCode.runs = null;
        app.deleteSharedPreferences(CodeSwitch.FILE);
        for (String device : allowed) check(CodeSwitch.set(app, device, true), "the test's own beginning");
    }

    /** Now, and after the app's next start. */
    private static boolean holds(String device, boolean on) {
        boolean now = CodeSwitch.on(app, device);
        Context.restart();
        return now == on && CodeSwitch.on(app, device) == on;
    }

    private static void check(boolean holds, String what) {
        checks++;
        if (!holds) throw new AssertionError(what);
    }
}
