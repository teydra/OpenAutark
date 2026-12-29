// A null Company ID is pending on --own, but still asks for a join code on a hosted PC.
package com.teydralab.autark.android.phonepc;

import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.concurrent.atomic.AtomicBoolean;

public final class PendingOwnTest {
    public static void main(String[] args) throws Exception {
        Method heard = PcRun.class.getDeclaredMethod("heard", String.class);
        heard.setAccessible(true);
        for (boolean own : new boolean[] {true, false}) {
            AtomicBoolean joined = new AtomicBoolean();
            PcRun.Machine machine = (PcRun.Machine) Proxy.newProxyInstance(PcRun.class.getClassLoader(),
                    new Class<?>[]{PcRun.Machine.class}, (proxy, method, values) -> {
                        if ("own".equals(method.getName())) return own;
                        throw new AssertionError(method);
                    });
            PcRun.Watcher watcher = (PcRun.Watcher) Proxy.newProxyInstance(PcRun.class.getClassLoader(),
                    new Class<?>[]{PcRun.Watcher.class}, (proxy, method, values) -> {
                        if ("joined".equals(method.getName())) joined.set(true);
                        return null;
                    });
            PcRun run = new PcRun(machine, watcher, null);
            Object end = heard.invoke(run, "{\"company\":null}");
            if ((end == null) != own || joined.get() != own || (run.status().state == PcRun.State.ON) != own)
                throw new AssertionError("pending company, own=" + own);
        }
        System.out.println("PendingOwnTest passed");
    }
}
