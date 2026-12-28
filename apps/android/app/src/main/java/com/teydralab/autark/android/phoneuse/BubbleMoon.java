// The crescent in the bubble works on the words in its editor, not on the chat or attachments.
// Owns: sending a single order to the PC that is linked now. Never: queues a phone job for later.
package com.teydralab.autark.android.phoneuse;

import android.os.Handler;
import com.teydralab.autark.android.relay.Json;
import java.util.function.Consumer;

final class BubbleMoon {
    private BubbleMoon() {}

    static void start(UseLink link, String text, Handler main, Consumer<String> done) {
        link.callCurrentAsync("moonwalk.start", Json.map("phone", true, "job", text), new UseLink.Answer() {
            @Override public void result(Object result) { main.post(() -> done.accept(null)); }
            @Override public void error(String message) { main.post(() -> done.accept(message == null ? "Moonwalk did not answer." : message)); }
        });
    }
}
