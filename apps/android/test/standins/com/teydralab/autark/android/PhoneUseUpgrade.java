// Owns: a host stand-in for PhoneUseUpgrade: no phone-use build on offer, and it counts the prompts. Never: an upgrade.
package com.teydralab.autark.android;

import java.util.concurrent.atomic.AtomicInteger;

public final class PhoneUseUpgrade {
    public static final AtomicInteger prompts = new AtomicInteger();
    private PhoneUseUpgrade() { }
    public static boolean offered(android.content.Context context) { return false; }
    public static void prompt(android.content.Context context) { prompts.incrementAndGet(); }
}