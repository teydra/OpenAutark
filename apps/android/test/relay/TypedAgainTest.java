// Owns: wrong last four digits are typed again on the other device (RemotePair's `again` and `try`, the desktop's typed-again.test.ts):
// the phone keeps its request and says which try was wrong; only the right digits open the way, also after a wrong try; three
// wrong ones at most by its own count, whatever numbers the other device sends; an answer that comes twice, late or not at all
// costs none; a device that numbers no tries has one; and the time a new try gets. In a clock of the test's own.
// Never: the first four digits or the count the person sees (the other device keeps both), or a real device.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

public final class TypedAgainTest {
    private static int assertions;
    private static final byte[] COMPANY_SEED = fill(0xc1), PC_SEED = fill(0x22), PHONE_SEED = fill(0x11);
    private static final String COMPANY = pub(COMPANY_SEED), PC = pub(PC_SEED);
    private static final String PAIRED = "paired", NOBODY_TYPED = "Nobody typed the code in time.";

    public static void main(String[] args) throws Exception {
        rightLater();
        threeWrong();
        itsOwnCount();
        saidTwiceOrLost();
        eachAnswerForItsTry();
        nothingButTheProof();
        timeForAnotherTry();
        System.out.println(assertions + " typed-again assertions passed.");
    }

    /** Wrong once or twice, then right: the company comes, and until then the phone says nothing but which try was wrong. */
    private static void rightLater() throws Exception {
        for (int wrong = 0; wrong < RemotePair.CODE_TRIES; wrong++) {
            Pc pc = new Pc(wrong, true);
            equal(PAIRED, pc.ends(), wrong + " wrong ones first");
            List<Map<String, Object>> waits = pc.asked("remote3");
            equal(wrong + 2, waits.size(), "one wait for each try, one with the proof");
            for (int i = 0; i <= wrong; i++) {
                equal(i == 0 ? null : pc.again(i), waits.get(i).get("again"), "wait " + i + " says that try " + i + " was wrong");
                check(!waits.get(i).containsKey("about") && !waits.get(i).containsKey("proved"), "and not a word about this phone");
            }
            Map<String, Object> last = waits.get(wrong + 1);
            check(Boolean.TRUE.equals(last.get("proved")) && last.containsKey("about") && !last.containsKey("again"), "then that it was right, and what it holds");
            equal(0, pc.asked("remoteCancel").size(), "the request goes on");
            for (Map<String, Object> body : pc.seen) for (Object value : body.values())
                check(!pc.asked.last.equals(String.valueOf(value)) && !pc.asked.shown().equals(String.valueOf(value)), "the digits are in no message");
        }
    }

    private static void threeWrong() throws Exception {
        Pc pc = new Pc(3, true); // the right ones would come fourth
        equal(RemotePair.NOT_THESE, pc.ends(), "three wrong ones");
        equal(3, pc.asked("remote3").size(), "no fourth try");
        pc.endedUntold("three wrong ones");
    }

    /** The other device's numbers never give it more than three wrong answers. */
    private static void itsOwnCount() throws Exception {
        Pc counts = new Pc(9, false);
        counts.change = (answer, wait) -> { answer.put("try", wait); return answer; };
        equal(RemotePair.NOT_THESE, counts.ends(), "wrong again and again");
        equal(3, counts.asked("remote3").size(), "three answers looked at");
        counts.endedUntold("wrong again and again");

        for (Object number : new Object[] { null, 0, 1, 2, "1", 1.5 }) { // null: no number at all, an Autark that knows no second try
            Pc same = new Pc(9, false);
            same.change = (answer, wait) -> { if (number == null) answer.remove("try"); else answer.put("try", number); return answer; };
            String why = same.ends();
            int waits = same.asked("remote3").size();
            if (number == null) {
                equal(RemotePair.NOT_THESE, why, "no number: one try");
                equal(1, waits, "and it ends as before");
            } else {
                equal(NOBODY_TYPED, why, "always try " + number + ": looked at once at most, then its time is over");
                check(waits > 3 && !same.asked("remote3").get(waits - 1).containsKey("proved"), "try " + number + ": " + waits);
            }
            same.endedUntold("try " + number);
        }
    }

    /** One answer for a try counts, however often it comes; one that got lost comes again. */
    private static void saidTwiceOrLost() throws Exception {
        Pc twice = new Pc(2, true);
        List<Map<String, Object>> before = new ArrayList<>();
        twice.change = (answer, wait) -> { // each answer comes once more, in place of the next one
            before.add(answer);
            if (wait % 2 == 1) return answer;
            twice.at = Math.min(twice.at, wait / 2);
            return before.get(wait - 2);
        };
        equal(PAIRED, twice.ends(), "every answer twice");

        Pc lost = new Pc(2, true);
        lost.change = (answer, wait) -> { if (wait % 2 == 1) throw new IOException("The meeting server connection ended."); return answer; };
        equal(PAIRED, lost.ends(), "every other answer lost");
    }

    /** From the second try on the number is in the proof: one worked out for another try proves nothing. */
    private static void eachAnswerForItsTry() throws Exception {
        for (int other : new int[] { 1, 3 }) {
            Pc pc = new Pc(1, true);
            pc.change = (answer, wait) -> { if (wait == 2) answer.put("typed", pc.proof(pc.asked.last, other)); return answer; };
            pc.typed.add(pc.typed.get(0)); // and a third one that is wrong
            equal(RemotePair.NOT_THESE, pc.ends(), "the right digits with the proof of try " + other);
            pc.endedUntold("the proof of try " + other);
        }
    }

    /** After a wrong try the company's answer without the proof ends the request at once. */
    private static void nothingButTheProof() throws Exception {
        for (int wrong = 0; wrong < 2; wrong++) {
            Pc pc = new Pc(wrong, true);
            int from = wrong + 1;
            pc.change = (answer, wait) -> { if (wait < from) return answer; pc.pc.unasked = true; return null; };
            equal(RemotePair.NOT_THESE, pc.ends(), "accepted after " + wrong + " wrong ones, with no proof");
            equal(from, pc.asked("remote3").size(), "at once");
            pc.endedUntold("accepted without the proof");
        }
    }

    /** The other device gives a try that comes late a minute more at least; the phone waits for it, and no longer than that. */
    private static void timeForAnotherTry() throws Exception {
        Pc late = new Pc(1, true);
        late.when = new long[] { 295_000, 405_000 };
        equal(PAIRED, late.ends(), "typed again after the first five minutes");
        check(late.clock >= 405_000, "that late: " + late.clock);

        Pc nobody = new Pc(1, false);
        nobody.when = new long[] { 295_000 };
        equal(NOBODY_TYPED, nobody.ends(), "nobody types it again");
        check(nobody.clock >= 295_000 + RemotePair.AGAIN_MS && nobody.clock <= 295_000 + RemotePair.AGAIN_MS + 55_000, "over by the phone's own clock: " + nobody.clock);
        nobody.endedUntold("nobody types it again");

        Pc early = new Pc(1, false); // a wrong try at the start takes nothing from the request's own time
        early.when = new long[] { 1_000 };
        equal(NOBODY_TYPED, early.ends(), "a wrong one at the start");
        check(early.clock >= RemotePair.REQUEST_MS, "the whole time stays: " + early.clock);
    }

    /** What the test does to the answer of one wait (from 1 on); null: the stand-in's own answer to the wait. */
    private interface Change { Map<String, Object> of(Map<String, Object> answer, int wait) throws IOException; }

    /** A PC that numbers the tries (requests.ts, typed-code.ts): RemotePairTest's stand-in, and its own answers until the proof is confirmed. */
    private static final class Pc implements RemotePair.Transport {
        final RemotePairTest.StandIn pc = new RemotePairTest.StandIn(Crypto.companyId(COMPANY), "company", 0);
        final RemotePair pair = new RemotePair(this, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        final RemotePair.Asked asked;
        final List<Map<String, Object>> seen = new ArrayList<>();
        /** The last four digits of each try, and when they are typed (none: at once). */
        final List<String> typed = new ArrayList<>();
        long[] when = {};
        /** The try that stands. */
        int at = 1;
        long clock;
        Change change;
        private int waits;

        /** `wrong` wrong ones, and then the right ones if `right`. */
        Pc(int wrong, boolean right) throws Exception {
            pc.types = true;
            pair.digitsAlone = true;
            pair.have = Collections.singletonList(pub(fill(0x33)));
            pair.now = () -> clock;
            pair.sleep = (ms) -> clock += ms;
            asked = pair.ask(Crypto.companyId(COMPANY), PC, COMPANY);
            String other = String.format(java.util.Locale.ROOT, "%04d", (Integer.parseInt(asked.last) + 1) % 10_000);
            for (int i = 0; i < wrong; i++) typed.add(other);
            if (right) typed.add(asked.last);
        }

        /** "paired", or the sentence it ended with. */
        String ends() {
            try { equal(COMPANY, pair.await(asked, () -> false).company.companyPub, "the company"); return PAIRED; }
            catch (IOException error) { return String.valueOf(error.getMessage()); }
        }

        String again(int n) { return RemotePair.mac(pc.key, "remote-again", "sess1", n); }

        String proof(String last, int n) {
            return n == 1 ? RemotePair.mac(pc.key, "remote-typed", "sess1", last) : RemotePair.mac(pc.key, "remote-typed", "sess1", last, n);
        }

        List<Map<String, Object>> asked(String kind) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Map<String, Object> body : seen) if (kind.equals(body.get("kind"))) out.add(body);
            return out;
        }

        /** The PC heard the end, once, and nothing about this phone. */
        void endedUntold(String what) {
            equal(1, asked("remoteCancel").size(), what + ": taken back");
            equal("remoteCancel", seen.get(seen.size() - 1).get("kind"), what + ": and that is the last word");
            for (Map<String, Object> wait : asked("remote3")) check(!wait.containsKey("about") && !wait.containsKey("proved"), what + ": it heard nothing");
        }

        @Override public Map<String, Object> send(Map<String, Object> sent, long timeoutMs) throws IOException {
            Map<String, Object> body = Json.object(Json.write(sent));
            seen.add(body);
            if (!"remote3".equals(body.get("kind")) || body.containsKey("part") || Boolean.TRUE.equals(body.get("proved"))) return pc.send(body, timeoutMs);
            check(RemotePair.mac(pc.key, "remote-wait", "sess1").equals(body.get("mac")), "a wait of this request");
            if (again(at).equals(body.get("again"))) at++;
            long types = at > typed.size() ? Long.MAX_VALUE : at > when.length ? clock : when[at - 1];
            boolean pending = types > clock + 55_000;
            clock = pending ? clock + 55_000 : Math.max(clock, types);
            if (pending) return Json.object(Json.write(Json.map("ok", true, "status", "pending")));
            Map<String, Object> answer = Json.map("ok", true, "status", "typed", "try", at, "typed", proof(typed.get(at - 1), at));
            if (change != null) answer = change.of(answer, ++waits);
            return answer == null ? pc.send(body, timeoutMs) : Json.object(Json.write(answer));
        }
    }

    private static byte[] fill(int value) { byte[] out = new byte[32]; Arrays.fill(out, (byte) value); return out; }
    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }
    private static void check(boolean ok, String what) { assertions++; if (!ok) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual, String what) {
        assertions++;
        if (expected == null ? actual != null : !expected.equals(actual)) throw new AssertionError(what + ": expected " + expected + ", got " + actual);
    }
}
