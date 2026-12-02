// Owns: a host stand-in for EnablePrompt – it counts how often the enable notification would show. Never: a notification.
package com.teydralab.autark.android.phoneuse;

import java.util.concurrent.atomic.AtomicInteger;

final class EnablePrompt {
    static final AtomicInteger shown = new AtomicInteger();
    private EnablePrompt() { }
    static void show(android.content.Context context) { shown.incrementAndGet(); }
}