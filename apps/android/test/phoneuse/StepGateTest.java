// Owns: a host test of the Forget seal (task_cjh2j9p3, Konrad #1422/#1426) with the real StepGate, StepOrder, StepThread and
// StepDeadline wired the way UseLink wires them (received → ticket → step thread → handle → deadline → admission), with
// latches instead of sleeps and an invented phone: a step in flight ends after the seal, a step received before it but not yet
// admitted never runs, one received after it is refused, none of them hands an answer to the device, an answer already handed
// over stays, and another link (another company, a new pairing) runs as before. UseLink's own use of the gate is read from its
// source (wiring). Never: claims a phone's behaviour or the network; that needs a device.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.PageLink;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class StepGateTest {
    private static int assertions;

    /** UseLink's received/handle/runStep in miniature, on its real parts; `work` is what the service's step does. */
    private static final class Link {
        final Object lock = new Object();
        final StepOrder order = new StepOrder();
        final StepDeadline deadline = new StepDeadline();
        final StepThread steps = new StepThread(line -> { throw new AssertionError(line); });
        final StepGate gate = new StepGate(lock, order, deadline);
        final List<String> handedToPageLink = new CopyOnWriteArrayList<>();
        final List<String> beyondTheTicket = new CopyOnWriteArrayList<>();

        void received(String name, String job, Callable<Object> work) {
            PageLink.Reply reply = gate.reply(new PageLink.Reply() {
                @Override public void result(Object result) { handedToPageLink.add(name + " ok"); }
                @Override public void error(String code, String message) { handedToPageLink.add(name + " " + code); }
            });
            synchronized (lock) {
                if (gate.sealed()) { reply.error("cancelled", "stopped"); return; }
                StepOrder.Ticket ticket = order.received(job);
                if (!steps.post(() -> {
                    try { handle(name, ticket, work, reply); } finally { synchronized (lock) { order.take(ticket); } }
                })) { order.take(ticket); reply.error("cancelled", "stopped"); }
            }
        }

        private void handle(String name, StepOrder.Ticket ticket, Callable<Object> work, PageLink.Reply reply) {
            boolean cancelled;
            synchronized (lock) { cancelled = gate.sealed() || !order.waiting(ticket); }
            if (cancelled) { reply.error("cancelled", "finished"); return; }
            beyondTheTicket.add(name); // UseLink: from here a step may show the enable prompt or reach the service
            try {
                reply.result(deadline.run(() -> {
                    synchronized (lock) {
                        if (gate.sealed() || !order.take(ticket)) throw new IllegalStateException("not admitted");
                    }
                    return work.call();
                }, 10_000));
            } catch (StepDeadline.Cancelled forgotten) { reply.error("cancelled", "stopped"); }
            catch (Exception failed) { reply.error("conflict", failed.getClass().getSimpleName()); }
        }

        /** Returns once every step posted so far has been handled (the step thread runs them in order). */
        void drained() throws InterruptedException {
            CountDownLatch reached = new CountDownLatch(1);
            check(steps.post(reached::countDown));
            check(reached.await(5, TimeUnit.SECONDS));
        }

        void end() { steps.stop(); deadline.stop(); }
    }

    public static void main(String[] args) throws Exception {
        forgetEndsTheStepInFlightAndAdmitsNoLaterOne();
        sealNeverWaitsForTheStepInFlight();
        otherLinksRunNormally();
        finishedStepIsNotKept();
        wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java"),
                source("app/src/main/java/com/teydralab/autark/android/CompanyLink.java"));
        System.out.println(assertions + " forget-seal assertions passed.");
    }

    private static void forgetEndsTheStepInFlightAndAdmitsNoLaterOne() throws Exception {
        Link link = new Link();
        List<String> ran = new CopyOnWriteArrayList<>();
        try {
            link.received("early", "job", () -> { ran.add("early"); return "r"; });
            link.drained();
            check(link.handedToPageLink.equals(List.of("early ok")) && ran.equals(List.of("early"))); // before the Forget: normal

            CountDownLatch inFlight = new CountDownLatch(1);
            CountDownLatch interrupted = new CountDownLatch(1);
            CountDownLatch neverOpened = new CountDownLatch(1);
            link.received("blocked", "job", () -> {
                ran.add("blocked");
                inFlight.countDown();
                try { neverOpened.await(); } catch (InterruptedException ended) { interrupted.countDown(); throw ended; }
                return "late result";
            });
            check(inFlight.await(5, TimeUnit.SECONDS));
            link.received("waiting", "job", () -> { ran.add("waiting"); return "r"; }); // received, not yet admitted
            link.received("other job", "other", () -> { ran.add("other job"); return "r"; });

            link.gate.seal(); // the confirm
            check(interrupted.await(5, TimeUnit.SECONDS)); // the blocked step ends after the Forget
            link.received("after", "job", () -> { ran.add("after"); return "r"; }); // received after it
            link.drained();
            check(ran.equals(List.of("early", "blocked"))); // nothing waiting or later entered the service
            check(link.beyondTheTicket.equals(List.of("early", "blocked"))); // waiting and later steps stop at the ticket: no prompt, no service
            check(link.handedToPageLink.equals(List.of("early ok"))); // the frame handed over before stays; no result, refusal or timeout after
            link.gate.reply(new PageLink.Reply() {
                @Override public void result(Object result) { throw new AssertionError("a result after the seal"); }
                @Override public void error(String code, String message) { throw new AssertionError("an error after the seal"); }
            }).result("x");
            check(link.gate.sealed());
        } finally { link.end(); }
    }

    private static void sealNeverWaitsForTheStepInFlight() throws Exception {
        // The confirm runs on Android's main thread: it must not wait for a step that hangs (StepDeadline.run holds its monitor).
        Link link = new Link();
        try {
            CountDownLatch inFlight = new CountDownLatch(1);
            CountDownLatch neverOpened = new CountDownLatch(1);
            link.received("hangs", "job", () -> { inFlight.countDown(); neverOpened.await(); return "r"; });
            check(inFlight.await(5, TimeUnit.SECONDS));
            long before = System.nanoTime();
            link.gate.seal();
            check(System.nanoTime() - before < TimeUnit.SECONDS.toNanos(1));
            // and a step handed to the deadline after the seal never starts
            CountDownLatch started = new CountDownLatch(1);
            boolean refused = false;
            StepDeadline sealed = new StepDeadline();
            sealed.cancel();
            try { sealed.run(() -> { started.countDown(); return "r"; }, 1_000); }
            catch (StepDeadline.Cancelled cancelled) { refused = true; }
            finally { sealed.stop(); }
            check(refused && started.getCount() == 1);
        } finally { link.end(); }
    }

    private static void otherLinksRunNormally() throws Exception {
        Link forgotten = new Link();
        Link otherCompany = new Link();
        try {
            forgotten.gate.seal();
            Link newPairing = new Link(); // the same company paired again: a new link object
            try {
                for (Link normal : new Link[] {otherCompany, newPairing}) {
                    List<String> ran = new CopyOnWriteArrayList<>();
                    normal.received("step", "job", () -> { ran.add("step"); return "r"; });
                    normal.drained();
                    check(ran.equals(List.of("step")) && normal.handedToPageLink.equals(List.of("step ok")) && !normal.gate.sealed());
                }
            } finally { newPairing.end(); }
        } finally { forgotten.end(); otherCompany.end(); }
    }

    private static void finishedStepIsNotKept() throws Exception {
        // StepDeadline drops its reference to a step once run() ends, whether it returned, failed or ran late.
        java.lang.reflect.Field flying = StepDeadline.class.getDeclaredField("flying");
        flying.setAccessible(true);
        StepDeadline deadline = new StepDeadline();
        try {
            check(deadline.run(() -> "r", 1_000).equals("r") && flying.get(deadline) == null);
            try { deadline.run(() -> { throw new IllegalStateException("x"); }, 1_000); } catch (IllegalStateException expected) { check(true); }
            check(flying.get(deadline) == null);
            try { deadline.run(() -> { Thread.sleep(5_000); return "r"; }, 50); } catch (StepDeadline.Late expected) { check(true); }
            check(flying.get(deadline) == null);
            deadline.cancel(); // nothing in flight: no effect but the refusal of later steps
            try { deadline.run(() -> "r", 1_000); check(false); } catch (StepDeadline.Cancelled expected) { check(true); }
        } finally { deadline.stop(); }
    }

    private static void wiring(String link, String company) {
        int received = link.indexOf("private void received(");
        int finish = link.indexOf("private void finish(");
        int admit = link.indexOf("private Object runStep(");
        int handle = link.indexOf("private void handle(");
        check(received > 0 && finish > received && admit > finish && handle > admit);
        check(link.substring(received, finish).contains("PageLink.Reply reply = gate.reply(device);")); // every answer of a step goes through the gate
        check(link.substring(received, finish).contains("if (stopped || gate.sealed()) { reply.error(\"cancelled\"")); // none received after the seal
        check(link.substring(admit, handle).contains("if (stopped || gate.sealed() || service != UseService.current()) throw")); // none admitted after it
        check(link.contains("if (stopped || gate.sealed() || !link.linked()) return;")); // no attach to the device that forgets
        check(link.contains("public void sealForForget() { gate.seal(); }")
                && link.contains("private final StepGate gate = new StepGate(lock, order, deadline);"));
        check(link.contains("catch (StepDeadline.Cancelled forgotten)"));
        check(link.substring(handle).contains("cancelled = gate.sealed() || !order.waiting(ticket);")); // a Forget since admission: no EnablePrompt
        // the seal comes first on the confirming thread, before the asking thread and its network call exist
        int forget = company.indexOf("void forgetOnPc(");
        check(forget > 0 && company.indexOf("use.sealForForget();", forget) > forget
                && company.indexOf("use.sealForForget();", forget) < company.indexOf("new Thread(", forget)
                && company.indexOf("use.sealForForget();", forget) < company.indexOf("use.forgetHere(", forget));
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result " + assertions); }
}
