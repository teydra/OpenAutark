// Owns: CodeAttempt on a plain Java – whose attempt it is to turn "Code from agents" on – and, read from the sources, that CodeSetup
// turns it on by that way alone.
// Never: Android's question for the fingerprint or the lock; that is proven on emulators.
package com.teydralab.autark.android.code;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.stream.Stream;

public final class CodeAttemptTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        attempts();
        page();
        System.out.println("CodeAttemptTest: " + checks + " checks passed");
    }

    private static void attempts() {
        CodeAttempt attempt = new CodeAttempt();
        check(!attempt.person(0), "a yes without an attempt turns nothing on");

        check(attempt.begin(10_000, 0) && attempt.person(0), "no agent ever touched the phone");
        check(!attempt.person(0), "one yes for one attempt");

        check(attempt.begin(10_000, 8_000) && attempt.person(8_000), "the agent's last step was over two seconds before the tap");
        check(!attempt.begin(10_000, 8_001) && !attempt.person(8_001), "a tap right after an agent's step may be the agent's");
        check(!attempt.begin(10_000, 10_000) && !attempt.person(10_000), "and so may one while its step runs");

        check(attempt.begin(10_000, 0) && !attempt.person(12_000), "an agent touched the phone while Android asked");
        check(!attempt.person(0), "that attempt is over");
        check(attempt.begin(10_000, 0) && !attempt.person(10_000), "in the very moment it began, too");
        check(attempt.begin(20_000, 12_000) && attempt.person(12_000), "the next one begins anew");

        attempt.begin(10_000, 0);
        attempt.end();
        check(!attempt.person(0), "a yes after Android's no turns nothing on");
    }

    private static void page() throws Exception {
        Path code = Paths.get(System.getProperty("autark.android"), "app/src/site/java/com/teydralab/autark/android/code");
        String page = read(code.resolve("CodeSetup.java"));
        String approve = between(page, "private void approve() {", "private void older("), verified = between(page, "private void verified() {", "@Override protected void onDestroy()");
        int asked = approve.indexOf("if (!attempt.begin(SystemClock.elapsedRealtime(), UseService.acted())) { failed(CodeAttempt.AGENT); return; }");
        check(asked > 0 && asked < approve.indexOf("older(lock)") && asked < approve.indexOf(".authenticate("), "both ways to ask Android begin with the attempt");
        int person = verified.indexOf("if (!attempt.person(UseService.acted())) { failed(CodeAttempt.AGENT); return; }");
        check(person > 0 && person < verified.indexOf("CodeSwitch.set(this, device, true)"), "Android's yes counts only for a person's own attempt");
        check(between(page, "private void failed(", "private void verified()").contains("attempt.end();"), "Android's no ends it");
        check(page.contains("private static final CodeAttempt attempt = new CodeAttempt();"), "a page made anew goes on with the same attempt");
        String drawn = between(page, "private void render() {", "private void approve() {");
        check(drawn.contains("toggle.setOnCheckedChangeListener(") && !drawn.contains("toggle.setOnClickListener("), "a pulled switch does what a tapped one does");
        int shown = drawn.indexOf("toggle.setChecked(on);");
        check(shown >= 0 && shown < drawn.indexOf("toggle.setOnCheckedChangeListener("), "and drawing it shows what holds and does nothing");
        String changed = between(drawn, "toggle.setOnCheckedChangeListener(", "});");
        check(changed.contains("if (now) { toggle.setChecked(false); approve(); return; }"), "On goes back until Android has asked the person");
        check(changed.contains("= CodeSwitch.set(this, device, false);"), "Off is stored");
        check(changed.contains("AgentCode.end(device);"), "and ends what runs");
        check(drawn.contains("status.setText(said);"), "the page says what the last try came to");
        check(between(page, "protected void onPause() {", "private void render() {").contains("if (!isChangingConfigurations()) said = \"\";")
            && page.contains("state.putCharSequence(SAID, said);") && page.contains("said = saved.getCharSequence(SAID, \"\");"), "also after the phone was turned");
        String door = read(code.resolve("AgentCode.java")), request = between(door, "public static void request(", "private static void free()");
        int taken = request.indexOf("current = run = new CodeRun("), looked = request.indexOf("else if (!CodeSwitch.on(app, device)) run.stop(\"off\", CodeSwitch.OFF);");
        check(taken > 0 && taken < looked && looked < request.indexOf(".start();"), "a switch that moved while the code came in is seen before it starts");
        check(between(door, "static void recheck(Context context) {", "public static void stopped()")
            .contains("CodeRun run = running(null);\n        if (run != null && !CodeSwitch.on(context, run.device)) end(run.device);"), "a moved switch ends what is not allowed any more, whoever it runs for");
        int on = 0;
        try (Stream<Path> files = Files.walk(code)) {
            for (Path file : (Iterable<Path>) files.filter(each -> each.toString().endsWith(".java"))::iterator) {
                String text = read(file);
                on += text.split("CodeSwitch\\.set\\((?![^;]*, false\\))", -1).length - 1;
                check(file.endsWith("CodeSwitch.java") || !text.contains("CodeSwitch.FILE") && !text.contains("\"agent_code\""), "only CodeSwitch opens the file with the yes: " + file.getFileName());
            }
        }
        check(on == 1, "and nothing else turns it on");
    }

    private static String read(Path file) throws Exception { return new String(Files.readAllBytes(file), StandardCharsets.UTF_8).replace("\r\n", "\n"); }

    private static String between(String text, String from, String to) {
        int start = text.indexOf(from), end = text.indexOf(to, start + 1);
        check(start >= 0 && end > start, "the page still has: " + from);
        return text.substring(start, end);
    }

    private static void check(boolean holds, String what) {
        checks++;
        if (!holds) throw new AssertionError(what);
    }
}
