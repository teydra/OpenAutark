// Owns: host checks of what phone.logcat lets out of the phone (LogTail, 10.12.2026): every line is redacted before it is counted,
// the answer holds at most MAX_LINES lines and MAX_BYTES bytes (newest kept), the time and tag of a line stay readable, since
// and the banner lines work like the ADB route's, and PhoneReport runs logcat for Autark's own process only. The Android calls
// themselves are pinned in the sources; the S23 shows them. Never: a device test.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

public final class LogTailTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static String line(String message) { return "1771761600.123456  1234  1250 I Autark : " + message; }

    private static String source(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"), path)), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void masked(String message, String secret) {
        String out = LogTail.redact(line(message));
        check(!out.contains(secret), "redacted: " + message + " -> " + out);
        check(out.startsWith("1771761600.123456  1234  1250 I Autark : "), "the head of the line stays: " + out);
        check(out.contains(LogTail.MASK), "the mask shows where something was: " + out);
    }

    public static void main(String[] args) throws Exception {
        // 1. Credentials and personal data of every kind the brief names
        masked("sent Authorization: Bearer abcdef0123456789abcdef", "abcdef0123456789abcdef");
        masked("header Authorization: Basic dXNlcjpwYXNzd29yZA==", "dXNlcjpwYXNzd29yZA");
        masked("login password=hunter2 ok", "hunter2");
        masked("login password: \"correct horse battery\" ok", "correct horse");
        masked("{\"token\":\"s3cr3t-value\",\"n\":1}", "s3cr3t-value");
        masked("api_key=AKIA1234 and more", "AKIA1234");
        masked("GET /x?access_token=abc123&b=2", "abc123");
        masked("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk ok", "eyJhbGciOiJIUzI1NiJ9");
        masked("value secret://sec_github-token-teydra-autark-team used", "sec_github-token");
        masked("mail to stanislaus@example.com sent", "stanislaus@example.com");
        masked("https://user:pw123@host.example/path", "pw123");
        masked("device key 4f9a0c1d2e3b4a5f6071829304a5b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d ok", "4f9a0c1d2e3b4a5f");
        masked("call from +43 660 1234567 now", "660 1234567");
        masked("call from 0660 1234567 now", "1234567");
        masked("call from (555) 123-4567 now", "123-4567");
        masked("sms to 436601234567 queued", "436601234567");
        // Review of PR 491 (Felix, 09.12.2026): the tag, whole Cookie values, provider keys, card numbers and a secret split over two lines
        String tagged = LogTail.redact("1771761600.123456  1234  1250 I Sync password=hunter2: hello");
        check(!tagged.contains("hunter2") && tagged.startsWith("1771761600.123456  1234  1250 I Sync ") && tagged.endsWith(": hello"), "a secret in the tag is masked, the rest of the head stays: " + tagged);
        masked("Cookie: sid=abc123def456; theme=dark; csrf=zzz999yyy888", "theme=dark");
        masked("Set-Cookie: session=qwerty12345; Path=/; HttpOnly", "Path=/");
        check(LogTail.redact(line("Cookie: a=1; b=2")).equals(line("Cookie: " + LogTail.MASK)), "a Cookie value is masked to the end of the line, once");
        masked("key sk-proj-AbCdEf0123456789xyz used", "AbCdEf0123456789");
        masked("token ghp_AbCdEf0123456789AbCdEf0123 used", "ghp_AbCdEf");
        masked("slack xoxb-1234-abcdefghijklmnop used", "xoxb-1234");
        masked("google AIzaSyA1b2C3d4E5f6G7h8I9 used", "AIzaSyA1b2");
        masked("card 4111 1111 1111 1111 charged", "4111 1111");
        masked("card 4111-1111-1111-1111 charged", "4111-1111");
        masked("card 378282246310005 charged", "378282246310005");
        check(LogTail.redact(line("on 2026-12-09 at 3 retries, v1.2.3, 12345")).equals(line("on 2026-12-09 at 3 retries, v1.2.3, 12345")), "dates, versions and short numbers are left alone");
        List<String> split = new ArrayList<>();
        split.add("1771761600.100000  1  1 I Autark : sending Authorization:");
        split.add("1771761600.200000  1  1 I Autark : Bearer abcdefghijklmnopqrstuvwx");
        split.add("1771761600.300000  1  1 I Autark : done");
        List<String> cut = LogTail.of(split, 10, 0).lines;
        check(cut.size() == 3 && !cut.get(1).contains("abcdefgh") && cut.get(1).startsWith("1771761600.200000  1  1 I Autark : ") && cut.get(1).endsWith(LogTail.MASK) && cut.get(2).endsWith("done"), "the line after a bare label is masked, the next is not: " + cut);
        split.set(1, "1771761600.200000  1  1 I Autark : hunter2value");
        split.set(0, "1771761600.100000  1  1 I Autark : sending password=");
        check(!LogTail.of(split, 10, 1771761600_150L).lines.get(0).contains("hunter2value"), "the label before since still masks the value after it");
        check(LogTail.redact(line("no secret here, 3 retries after 1500 ms")).equals(line("no secret here, 3 retries after 1500 ms")), "an ordinary line is left alone");
        check(LogTail.redact(line("link to 192.168.1.20:8443 up, v10.0.17763, key=home")).contains("192.168.1.20:8443 up, v10.0.17763, key=home"), "addresses, versions and a pressed key are no secrets");
        check(LogTail.redact("a line with no head: token=abc12345").equals("a line with no head: token=" + LogTail.MASK), "a line without a logcat head is redacted whole");
        check(LogTail.redact("1771761600.123456  1234  1250 W Tok: x").startsWith("1771761600.123456  1234  1250 W Tok: "), "the epoch time with microseconds is not read as a phone number");

        // 2. The bounds: newest lines kept, lines and bytes capped
        List<String> many = new ArrayList<>();
        for (int i = 0; i < 1200; i++) many.add("1771761600.1  1  1 I A: line " + i); // short lines: 500 of them fit the byte cap
        LogTail.Tail tail = LogTail.of(many, 9999, 0);
        check(tail.lines.size() == LogTail.MAX_LINES, "no more than " + LogTail.MAX_LINES + " lines, however many are asked");
        check(tail.lines.get(tail.lines.size() - 1).endsWith("line 1199") && tail.lines.get(0).endsWith("line 700"), "the newest lines are kept, oldest first");
        check(tail.truncated, "older lines left out are said");
        check(!LogTail.of(many.subList(0, 3), 100, 0).truncated && LogTail.of(many.subList(0, 3), 100, 0).lines.size() == 3, "a short log is whole and not truncated");
        check(LogTail.of(many, 5, 0).lines.size() == 5, "count asks for fewer");
        check(LogTail.of(many, 0, 0).lines.size() == 1, "count below 1 gives one line");
        List<String> wide = new ArrayList<>();
        for (int i = 0; i < 500; i++) wide.add(line("step ".repeat(180) + "n" + i));
        LogTail.Tail heavy = LogTail.of(wide, 500, 0);
        int bytes = 0;
        for (String each : heavy.lines) bytes += each.getBytes(java.nio.charset.StandardCharsets.UTF_8).length + 1;
        check(bytes <= LogTail.MAX_BYTES && heavy.lines.size() < 500 && heavy.truncated, "the byte cap holds (24,000 bytes) and says it cut");
        check(heavy.lines.get(heavy.lines.size() - 1).endsWith("n499"), "the newest line is in");
        List<String> one = new ArrayList<>();
        one.add(line("why ".repeat(1250)));
        LogTail.Tail longLine = LogTail.of(one, 1, 0);
        check(longLine.lines.get(0).length() <= LogTail.MAX_LINE && longLine.truncated, "one long line is cut and said");
        List<String> wideMulti = new ArrayList<>();
        for (int i = 0; i < 100; i++) wideMulti.add(line("é ".repeat(300) + "n" + i)); // 2 bytes per character
        int multi = 0;
        for (String each : LogTail.of(wideMulti, 100, 0).lines) multi += each.getBytes(java.nio.charset.StandardCharsets.UTF_8).length + 1;
        check(multi <= LogTail.MAX_BYTES, "the byte cap counts bytes, not characters");

        List<String> knotty = new ArrayList<>();
        for (int i = 0; i < 500; i++) knotty.add(line("a.".repeat(2500) + "-a-b".repeat(500)));
        long began = System.nanoTime();
        check(LogTail.of(knotty, 500, 0).lines.size() > 0 && (System.nanoTime() - began) / 1_000_000 < 5_000, "500 long, dotted lines are redacted in well under 5 s");

        // 3. Banner lines and since work like the ADB route's
        List<String> mixed = new ArrayList<>();
        mixed.add("--------- beginning of main");
        mixed.add("");
        mixed.add("1771761500.000000  1  1 I A : old");
        mixed.add("1771761600.500000  1  1 I A : new");
        mixed.add("a continuation line without a time");
        List<String> all = LogTail.of(mixed, 100, 0).lines;
        check(all.size() == 3 && !all.get(0).startsWith("---"), "banner and empty lines are dropped");
        List<String> since = LogTail.of(mixed, 100, 1771761600_000L).lines;
        check(since.size() == 1 && since.get(0).endsWith("new"), "since keeps lines from that time on, and drops one with no time");
        check(LogTail.of(mixed, 100, 1771761600_500L).lines.size() == 1, "since is inclusive to the millisecond");

        // 4. The route is Autark's own process only, with fixed arguments and no shell, and the only reader of the log
        String report = source("app/src/main/java/com/teydralab/autark/android/phoneuse/PhoneReport.java");
        check(report.contains("\"--pid=\" + android.os.Process.myPid()"), "logcat runs for the app's own pid");
        check(!report.contains("\"sh\"") && !report.contains("getRuntime().exec") && !report.contains("READ_LOGS"), "no shell, no exec of a string, no READ_LOGS");
        check(report.contains("LogTail.of(raw"), "every line goes through LogTail");
        String manifest = source("app/src/main/AndroidManifest.xml") + source("app/src/site/AndroidManifest.xml");
        check(!manifest.contains("READ_LOGS") && !manifest.contains("DUMP") && !manifest.contains("QUERY_ALL_PACKAGES"), "no new permission for status or the log");
        String service = source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java");
        check(service.contains("\"logcat\".equals(op)") && service.contains("PhoneReport.logcat(args)") && service.contains("PhoneReport.status(this)"), "UseService answers both ops");
        check(service.indexOf("\"status\".equals(op)") < service.indexOf("state.step(step)"), "both are passive reads: no bubble, no phone claim");

        System.out.println("LogTailTest ok (" + assertions + " checks)");
    }
}
