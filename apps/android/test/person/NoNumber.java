// Test helper: what a device answers on its own network while it has no number yet, so no new device can ask it for anything.
package com.teydralab.autark.android.person;

import java.util.Map;

abstract class NoNumber implements Near.Hear {
    @Override public String number() { return null; }
    @Override public boolean takeAsk(String address) { throw new AssertionError("nobody asks to come in"); }
    @Override public Map<String, Object> me() { throw new AssertionError("nobody asks to come in"); }
    @Override public void knock(Desk.Knocked knock) { throw new AssertionError("nobody asks to come in"); }
    @Override public void full(String address) { throw new AssertionError("nobody asks to come in"); }
}
