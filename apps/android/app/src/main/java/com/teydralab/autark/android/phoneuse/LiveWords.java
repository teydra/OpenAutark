// Owns: what the live ear (LiveEar) has heard of a take so far, as a recognizer tells it: a line that grows, is written anew while
// it grows, and is closed now and then. From that: whether somebody said something new, and whether an order was in it (CommandWords),
// each said order told once, however often its line is written again.
// Never: Android, a thread of its own, or a decision; these words are a hint, never the person's text (that is the plan's).
package com.teydralab.autark.android.phoneuse;

import java.util.EnumMap;
import java.util.List;
import java.util.Map;

final class LiveWords {
    private final CommandWords commands;
    private final StringBuilder closed = new StringBuilder();
    private final Map<CommandWords.Kind, Integer> told = new EnumMap<>(CommandWords.Kind.class);
    private String line = "", last = "";
    private int most;
    private long newAt = -1;

    LiveWords(CommandWords commands) { this.commands = commands; }

    /** The open line as it is written now. The kind of an order that was not in it before, else null; the last one when there are
     *  several. */
    CommandWords.Kind line(String text, long now) {
        List<String> words = CommandWords.words(text);
        String end = words.isEmpty() ? "" : words.get(words.size() - 1);
        // Written anew without a further word is no sign that somebody spoke; a further word, or another last one, is.
        if (words.size() > most || !end.isEmpty() && words.size() == most && !end.equals(last)) newAt = now;
        if (words.size() >= most) last = end; // a line that lost a word for a moment and has it again says nothing new
        most = Math.max(most, words.size());
        line = text.trim();
        Map<CommandWords.Kind, Integer> here = new EnumMap<>(CommandWords.Kind.class);
        CommandWords.Kind fresh = null;
        for (CommandWords.Hit hit : commands.in(text)) {
            int count = here.merge(hit.kind, 1, Integer::sum);
            if (count > told.getOrDefault(hit.kind, 0)) {
                told.put(hit.kind, count);
                fresh = hit.kind;
            }
        }
        return fresh;
    }

    /** The line is closed as it reads here, and the next one begins. An empty text closes it as it stood. */
    CommandWords.Kind close(String text, long now) {
        CommandWords.Kind fresh = text.trim().isEmpty() ? null : line(text, now);
        if (!line.isEmpty()) closed.append(closed.length() == 0 ? "" : " ").append(line);
        line = last = "";
        most = 0;
        told.clear();
        return fresh;
    }

    /** All of the take so far. */
    String soFar() { return closed.length() == 0 ? line : line.isEmpty() ? closed.toString() : closed + " " + line; }

    /** When a new word was heard last; -1: none yet. */
    long newAt() { return newAt; }
}
