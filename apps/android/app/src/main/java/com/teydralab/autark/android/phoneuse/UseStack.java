// Owns: the use bubble as a tiny chat once the person writes into it (owner 08.12.2026): its bubbles, oldest first – the
// first one stands in the pill, the others under it. The person's field comes where the AI's line stands when the AI wrote
// nothing, else as a new bubble below it; what the AI writes or asks after that comes below the person's bubble, and so on.
// Empty while the person has not written: the pill then shows the AI's line as always.
// Pure Java, so a host test pins it. Never: Android classes, more than MAX bubbles, or dropping the field being typed.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayList;
import java.util.List;

final class UseStack {
    static final int MAX = 3;

    static final class Bubble {
        /** The person's own: their line, or the field they type into. */
        final boolean mine;
        /** The words; null: the field the person types into now. */
        final String text;
        /** The AI's open question: its buttons stand with it. */
        final boolean asks;

        private Bubble(boolean mine, String text, boolean asks) {
            this.mine = mine;
            this.text = text;
            this.asks = asks;
        }

        boolean field() { return mine && text == null; }
    }

    private final List<Bubble> bubbles = new ArrayList<>();

    List<Bubble> bubbles() { return bubbles; }

    boolean empty() { return bubbles.isEmpty(); }

    boolean typing() { return field() >= 0; }

    /** The person taps to write; `line` is what the AI wrote in the pill, null when the pill only says who has the phone. */
    void type(String line, boolean asks) {
        if (typing()) return;
        if (bubbles.isEmpty() && line != null) bubbles.add(new Bubble(false, line, asks));
        add(new Bubble(true, null, false));
    }

    /** A new line or question of the AI: it replaces the AI's own newest bubble, else it comes below the person's. */
    void ai(String line, boolean asks) {
        if (bubbles.isEmpty()) return;
        int newest = bubbles.size() - 1;
        if (bubbles.get(newest).asks && !asks) return; // the open question stays until it is answered
        if (bubbles.get(newest).mine) add(new Bubble(false, line, asks));
        else bubbles.set(newest, new Bubble(false, line, asks));
    }

    /** The question is over: its words stay when the person answered it by writing, else the bubble goes. */
    void answered(boolean keepWords) {
        for (int i = bubbles.size() - 1; i >= 0; i--) {
            if (!bubbles.get(i).asks) continue;
            if (keepWords) bubbles.set(i, new Bubble(false, bubbles.get(i).text, false));
            else bubbles.remove(i);
        }
        withoutPerson();
    }

    /** The field's words went out: they stand where the field was. */
    void sent(String words) {
        int at = field();
        if (at >= 0) bubbles.set(at, new Bubble(true, words, false));
    }

    /** The person's line `words` did not go out: its bubble goes (the words return to the field, UseBubble.notSent). */
    void unsent(String words) {
        for (int i = bubbles.size() - 1; i >= 0; i--) {
            Bubble bubble = bubbles.get(i);
            if (bubble.mine && words.equals(bubble.text)) { bubbles.remove(i); break; }
        }
        withoutPerson();
    }

    /** Typing ended with nothing sent: the field goes. */
    void closed() {
        int at = field();
        if (at >= 0) bubbles.remove(at);
        withoutPerson();
    }

    void clear() { bubbles.clear(); }

    private int field() {
        for (int i = 0; i < bubbles.size(); i++) if (bubbles.get(i).field()) return i;
        return -1;
    }

    private void add(Bubble bubble) {
        bubbles.add(bubble);
        while (bubbles.size() > MAX) bubbles.remove(bubbles.get(0).field() ? 1 : 0);
    }

    /** Without anything of the person there is no chat: the pill shows the AI's line as before. */
    private void withoutPerson() {
        for (Bubble bubble : bubbles) if (bubble.mine) return;
        bubbles.clear();
    }
}
