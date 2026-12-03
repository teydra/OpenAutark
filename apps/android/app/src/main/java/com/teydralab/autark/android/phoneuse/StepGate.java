// Owns: whether one phone-use link still admits steps and answers the device, after the person confirmed "Forget this phone"
// (task_cjh2j9p3). seal() runs on the confirming thread (the main one) and never waits: under UseLink's admission lock it
// closes the gate and drops every step received but not yet admitted, then interrupts the wait for the step in flight
// (StepDeadline.cancel): a step already admitted may still act for a moment (its started code is not stopped), but no answer
// of it is handed over. Under the admission lock nothing waits for Android's main thread; PageLink only queues.
// Every answer to the device goes through reply(): its check and its hand-over to PageLink (which only queues the write) both
// run under that same lock, so after seal() returns no further frame is handed over; frames already handed over are not recalled.
// The gate stays closed for good – a new pairing is a new link with a new gate. Pure Java, so a host test pins it.
// Never: touches the network, decides a Forget, or answers the device itself.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.PageLink;

final class StepGate {
    private final Object lock;
    private final StepOrder order;
    private final StepDeadline deadline;
    private volatile boolean sealed;

    /** `lock` is the link's admission lock, `order` and `deadline` its own (guarded by that lock, respectively non-blocking). */
    StepGate(Object lock, StepOrder order, StepDeadline deadline) {
        this.lock = lock; this.order = order; this.deadline = deadline;
    }

    boolean sealed() { return sealed; }

    void seal() {
        synchronized (lock) { sealed = true; order.clear(); }
        deadline.cancel();
    }

    /** `reply`, handed to PageLink only while the gate is open (check and hand-over under the admission lock). */
    PageLink.Reply reply(PageLink.Reply reply) {
        return new PageLink.Reply() {
            @Override public void result(Object result) { synchronized (lock) { if (!sealed) reply.result(result); } }
            @Override public void error(String code, String message) { synchronized (lock) { if (!sealed) reply.error(code, message); } }
        };
    }
}
