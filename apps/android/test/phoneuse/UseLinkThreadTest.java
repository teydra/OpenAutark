// Owns: a host repro of the phone-use socket's thread rule (10.11.2026, Nora's report of an abort on "Agree"; Konrad's
// source trace UseDisclosure → UseService.notifyChanged → UseLink.attach → WebSocketClient.sendText on the main thread):
// StepThread's order, survival and stop; UseLink's wiring read from its source (no network write on a listener's thread;
// identity-sync P8: its calls and the device's phoneUse.request on the page's link, no second socket); the exact 'off' texts the PC reads; and the
// restricted-settings way the app explains. Never: claims a crash cause or a phone result – that needs a device.
package com.teydralab.autark.android.phoneuse;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class UseLinkThreadTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        steps();
        queuedCompletion();
        wiring(source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseLink.java"));
        String company = source("app/src/main/java/com/teydralab/autark/android/CompanyLink.java");
        int asks = company.indexOf("connection.onUnlisted(use::listAgain);");
        check(asks > 0 && asks < company.indexOf("connection.start(port")); // heard from the first round on
        restricted();
        System.out.println(assertions + " phone-use thread, wiring and off-text assertions passed.");
    }

    private static void steps() throws Exception {
        List<String> said = new CopyOnWriteArrayList<>();
        StepThread steps = new StepThread(said::add);
        Thread caller = Thread.currentThread();
        List<String> order = new CopyOnWriteArrayList<>();
        List<Thread> threads = new CopyOnWriteArrayList<>();
        CountDownLatch done = new CountDownLatch(1);
        check(steps.post(() -> { threads.add(Thread.currentThread()); order.add("attach"); }));
        check(steps.post(() -> { throw new IllegalStateException("simulated NetworkOnMainThreadException"); }));
        check(steps.post(() -> { threads.add(Thread.currentThread()); order.add("reply"); done.countDown(); }));
        check(done.await(5, TimeUnit.SECONDS));
        check(order.equals(java.util.Arrays.asList("attach", "reply"))); // in posting order, past a failing step
        check(said.size() == 1 && said.get(0).startsWith("phone-use step failed: java.lang.IllegalStateException at ")
                && !said.get(0).contains("simulated")); // the failure is said, by class and place, not its message
        check(threads.size() == 2 && threads.get(0) == threads.get(1) && threads.get(0) != caller); // one thread, never the caller's
        steps.stop();
        check(!steps.post(() -> order.add("late"))); // dropped after stop, not thrown
        Thread.sleep(50);
        check(order.size() == 2);
        // stop() while a step runs and others wait: the waiting ones are dropped, the caller is not blocked or thrown at.
        StepThread busy = new StepThread(said::add);
        CountDownLatch running = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch ended = new CountDownLatch(1);
        List<String> after = new CopyOnWriteArrayList<>();
        check(busy.post(() -> { running.countDown(); try { release.await(20, TimeUnit.SECONDS); } catch (InterruptedException stop) { after.add("interrupted"); } ended.countDown(); }));
        check(busy.post(() -> after.add("pending")));
        check(running.await(5, TimeUnit.SECONDS));
        long before = System.nanoTime();
        busy.stop();
        check(System.nanoTime() - before < TimeUnit.SECONDS.toNanos(10)); // far below the 20 s the step would take: a busy machine may pause this thread for a second
        check(ended.await(20, TimeUnit.SECONDS));
        release.countDown();
        Thread.sleep(100);
        check(!after.contains("pending") && after.contains("interrupted"));
    }

    private static void queuedCompletion() throws Exception {
        StepThread worker = new StepThread(line -> { throw new AssertionError(line); });
        StepOrder channel = new StepOrder();
        StepOrder otherPc = new StepOrder();
        StepOrder replacement = new StepOrder();
        Object lock = new Object();
        CountDownLatch blocked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch handled = new CountDownLatch(1);
        List<String> presented = new CopyOnWriteArrayList<>();
        try {
            check(worker.post(() -> {
                blocked.countDown();
                try { release.await(5, TimeUnit.SECONDS); }
                catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            }));
            check(blocked.await(5, TimeUnit.SECONDS));
            Object pc = new Object();
            UseState ui = new UseState();
            java.util.concurrent.atomic.AtomicReference<StepOrder.Ticket> afterDone = new java.util.concurrent.atomic.AtomicReference<>();
            synchronized (lock) {
                StepOrder.Ticket cancelled = channel.received("one");
                StepOrder.Ticket alsoCancelled = channel.received("one");
                StepOrder.Ticket unrelated = channel.received("two");
                StepOrder.Ticket foreign = otherPc.received("one");
                StepOrder.Ticket legacy = channel.received(null);
                StepOrder.Ticket onNewSocket = replacement.received("one");
                check(worker.post(() -> {
                    synchronized (lock) {
                        if (channel.take(cancelled)) {
                            UseState.Run late = new UseState.Run(pc, cancelled.job);
                            ui.step(late);
                            ui.present(late, same -> presented.add("late active"));
                        }
                        if (channel.take(alsoCancelled)) presented.add("late active again");
                        if (channel.take(unrelated)) presented.add("different job");
                        if (otherPc.take(foreign)) presented.add("other PC");
                        if (channel.take(legacy)) presented.add("legacy");
                        if (replacement.take(onNewSocket)) presented.add("replacement channel");
                        if (channel.take(afterDone.get())) presented.add("after idle-done");
                    }
                    handled.countDown();
                }));
                channel.finished("one");
                ui.finished(new UseState.Run(pc, "one"), () -> presented.add("done without a presented step"));
                check(!channel.waiting(cancelled) && !channel.waiting(alsoCancelled));
                afterDone.set(channel.received("one")); // later request can follow idle-done
            }
            release.countDown();
            check(handled.await(5, TimeUnit.SECONDS));
            check(presented.equals(List.of("different job", "other PC", "legacy", "replacement channel", "after idle-done")));
            check(!ui.inSession());
            StepOrder.Ticket legacy = channel.received(null);
            StepOrder.Ticket named = channel.received("named");
            channel.finished("");
            check(!channel.take(legacy) && channel.take(named)); // missing/empty id is not a wildcard
            StepOrder.Ticket abandoned = channel.received("one");
            channel.clear();
            check(!channel.take(abandoned));
        } finally {
            release.countDown();
            worker.stop();
        }
    }

    private static void wiring(String link) throws Exception {
        check(!link.contains("onChange(this::attach)")); // the main thread's change never writes to the network itself
        // main 4bd9f24a in the P8 shape: a step is received in order, 'done' refuses its run's waiting steps before the
        // bubble's end, and admission takes the ticket before the service begins the step.
        int received = link.indexOf("private void received(");
        int finish = link.indexOf("private void finish(");
        int admit = link.indexOf("private Object runStep(");
        check(received > 0 && finish > received && admit > finish
                && link.substring(received, finish).contains("order.received(job);")
                && link.indexOf("order.received(job);", received) < link.indexOf("steps.post(", received));
        check(link.indexOf("order.finished(job);", finish) < link.indexOf("service.finished(side.owner, job)", finish));
        check(link.substring(admit, link.indexOf("private void handle(", admit))
                .contains("if (!side.order.take(ticket)) throw new UseService.UseError(\"cancelled\", FINISHED);\n"
                        + "                if (!OneScreen.HERE.begins(this, ticket.job, now())) throw new UseService.UseError(\"conflict\", OneScreen.TAKEN);\n                mine = true;\n" // 30.12.2026: every company is linked, the one screen takes one company's agents at a time
                        + "                if (!moon.begins(side.here, ticket.job, now())) throw new UseService.UseError(\"conflict\", MoonWay.TAKEN);\n                step = service.beginStep(side.owner,"));
        // 28.12.2026: the runtime inside this phone is a side of its own, told apart by the channel a call came on – never by what the call says.
        check(link.substring(received, finish).contains("Side side = peer != null && peer == link.herePeer() ? here : pc;"));
        check(link.contains("UpdatePhoneGate.beginStep()") && link.contains("UpdatePhoneGate.endStep()")); // no step while a silent update is handed over
        check(link.contains("service.link(pc.owner, true)") && link.contains("service.link(here.owner, true)") && link.contains("service.link(side.owner, false)")); // the bubble's status follows this link
        check(link.contains("private final Runnable onService = this::changed;") && link.contains("UseService.onChange(onService)"));
        // 16.11.2026: the old company's link stops on its own thread, maybe after the next one started – it drops only its own listener.
        check(link.contains("UseService.dropChange(onService)") && !link.contains("UseService.onChange(null)"));
        check(link.contains("private void changed() {\n        if (stopped) return;\n"
                + "        steps.post(this::attach);\n        steps.post(this::attachHere);\n    }"));
        switches();
        check(link.contains("link.onLinked(() -> steps.post(this::attach));")); // every link to a device attaches there, on the step thread
        check(!link.contains(" attach();") && !link.contains("{attach();")); // no direct attach() left anywhere
        // T62: with every link the login the phone hears with by itself is made ready for a time without the PC, off the link's thread.
        int attached = link.indexOf("call(\"phoneUse.attach\"");
        int answered = link.indexOf("@Override public void error(", attached);
        check(attached > 0 && answered > attached && link.substring(attached, answered).contains("readyWithoutPc();"));
        check(link.contains("Thread worker = new Thread(() -> {\n            try { hearing().upToDate(); }"));
        // identity-sync P8: no second socket – the app's calls and the device's phoneUse.request go over the page's link
        check(!link.contains("WebSocketClient") && !link.contains("\"token\"") && link.contains("link.serve(\"phoneUse.request\", this::received);"));
        check(!link.contains("public static boolean call(")); // p22: no fire-and-forget call – Decline waits for the PC's answer (IncomingCallsTest)
        check(link.contains("link.appCall(method, params, new PageLink.Answer()")); // every call goes through PageLink (its writes leave on its own thread)
        check(link.contains("if (stopped || !link.linked()) return;")); // a step for a link that ended sends nothing        // The precise 'off' answers the PC passes on to the AI stay as they are.
        check(link.contains("\"The person has not yet agreed to the phone-use disclosure in the app.\" : \"Phone use is off on this phone.\""));
        check(link.contains("\"In Autark Lite the person can tap 'Let the AI use this phone' \""));
        check(link.contains("\"Phone use is unavailable in the Google Play edition of Autark.\""));
    }

    /** 23.12.2026 (2.1.145): the phone's switches end what agents of every company left running, also with no company linked. Only a
     *  company's own "Turn off" is about that company alone. */
    private static void switches() throws Exception {
        String here = source("app/src/main/java/com/teydralab/autark/android/AgentsHere.java");
        String set = part(here, "static void setScreen(", "\n    }"), end = part(here, "private static void end(Context context)", "\n    }");
        check(set.indexOf(".commit();") > 0 && set.indexOf(".commit();") < set.indexOf("FullAccess.stopped();")); // refused first, then ended
        check(end.contains("FullAccess.stopped();"));
        for (String off : new String[] {"static void set(Activity", "public static void heard("}) {
            String body = part(here, off, "\n    }");
            check(body.indexOf(".commit();") > 0 && body.lastIndexOf(".commit();") < body.indexOf("end("));
        }
        String gone = part(source("app/src/main/java/com/teydralab/autark/android/phoneuse/UseService.java"), "public boolean onUnbind(", "\n    }");
        check(gone.indexOf("current = null;") > 0 && gone.indexOf("current = null;") < gone.indexOf("FullAccess.stopped();"));
        String full = source("app/src/site/java/com/teydralab/autark/android/shell/FullAccess.java");
        String all = part(full, "public static void stopped()", "\n    }"), one = part(full, "public static void off(", "\n    }");
        check(all.contains("for (ShellStream one : OPEN.values()) one.close();") && all.contains("leftovers(null);"));
        check(one.contains("leftovers(device);") && !one.contains("stopped(") && !one.contains("leftovers(null)"));
        // Switched off while no helper is there (the first seconds of the app's process): made up for when it comes, by what is allowed
        // then. Not by whether the service is up, which it never is at a start: an update would end work the person wants.
        String door = part(source("app/src/site/java/com/teydralab/autark/android/shell/ShellDoor.java"), "public Bundle call(", "\n    }");
        check(door.indexOf("helper = came;") > 0 && door.indexOf("helper = came;") < door.indexOf("FullAccess.returned(context);"));
        check(part(full, "static void returned(", "\n    }").contains("WORK.execute(() -> { try { ShellDoor.keep(allowed(context)); }")); // the door's thread does not wait
        String allowed = part(full, "private static List<String> allowed(", "\n    }");
        check(allowed.contains("phoneUse(context) && UseConsent.agreed(context) && AgentsHere.screen(context) ? ShellState.all(context) : Collections.emptyList();"));
        check(!allowed.contains("UseService.current()") && !part(full, "private static boolean phoneUse(", "\n    }").contains("current()"));
    }

    private static String part(String text, String from, String to) {
        int at = text.indexOf(from);
        check(at >= 0);
        return text.substring(at, text.indexOf(to, at));
    }

    private static void restricted() {
        String text = DisclosureText.restricted();
        for (String needed : new String[] {"Settings › Apps › Autark", "⋮", "Allow restricted settings", "Accessibility", "Use this phone", "screen", "operate", "differ"}) {
            check(text.contains(needed));
        }
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static void check(boolean value) { assertions++; if (!value) throw new AssertionError("Unexpected result " + assertions); }
}
