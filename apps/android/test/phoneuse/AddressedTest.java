// Owns: host checks of listening without the words (gap b1 G2): which heard lines were meant for me (Addressed) – my name in
// any spelling, a request or a question at the start, German and English – and which stay the people's own; that a voice
// starts a take once per line (VoiceStart); and that a take without the words keeps nothing nobody checked (WakeCheck).
// Never: the hearing itself or a device.
package com.teydralab.autark.android.phoneuse;

public final class AddressedTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static short[] tone(int ms, int level) {
        short[] pcm = new short[SpokenAudio.samples(ms)];
        for (int i = 0; i < pcm.length; i++) pcm[i] = (short) (level * Math.sin(i * 2 * Math.PI * 180 / SpokenAudio.RATE));
        return pcm;
    }

    private static int starts(VoiceStart ear, short[] pcm) {
        int n = 0;
        short[] block = new short[1_600];
        for (int at = 0; at < pcm.length; at += block.length) {
            int count = Math.min(block.length, pcm.length - at);
            System.arraycopy(pcm, at, block, 0, count);
            if (ear.heard(block, count)) n++;
        }
        return n;
    }

    private static short[] join(short[]... parts) {
        int length = 0;
        for (short[] part : parts) length += part.length;
        short[] all = new short[length];
        int at = 0;
        for (short[] part : parts) { System.arraycopy(part, 0, all, at, part.length); at += part.length; }
        return all;
    }

    public static void main(String[] args) throws Exception {
        for (String meant : new String[] {
            "Autark, wie wird das Wetter morgen?", "Hey Autarch what's on my calendar", "ok otak", "Kannst du mir eine Mail schreiben?",
            "Bitte erinnere mich um fünf an den Zahnarzt.", "Wie spät ist es?", "Könnten Sie das notieren", "Schreib mir eine Notiz",
            "Can you call my mother", "Remind me to buy milk", "What's the time", "How long does it take to the airport?",
            "Do I have a meeting today?", "Hey, could you open the door app", "Und such mal die Rechnung von gestern",
        }) check(Addressed.to(meant), "meant for me: " + meant);
        for (String theirs : new String[] {
            "", "Mhm", "Ich war gestern beim Bäcker und dann bei Oma.", "Er hat gesagt, dass er später kommt.",
            "The weather was nice yesterday.", "Autarkie ist ein großes Wort.",
            "Wir müssen noch einkaufen, und dann sag ich dir was.", "She can you know do that later",
        }) check(!Addressed.to(theirs, "Mara"), "the people's own: " + theirs);
        check(Addressed.to("Mara, was steht heute an", "Mara"), "a name the person gave");
        check(!Addressed.to("Marathon am Sonntag", "Mara"), "a name is a whole word");
        check(Addressed.plain("Würdest du's öffnen?").equals("wurdest du's offnen"), "plain text: " + Addressed.plain("Würdest du's öffnen?"));

        // one voice, one take: the start once per line, again after its end
        short[] quiet = new short[SpokenAudio.samples(1_500)];
        short[] line = tone(1_200, 6_000);
        check(starts(new VoiceStart(), join(quiet, quiet)) == 0, "silence starts nothing");
        check(starts(new VoiceStart(), join(quiet, line, line, line)) == 1, "one long line starts one take");
        check(starts(new VoiceStart(), join(quiet, line, quiet, quiet, line)) == 2, "a new line after a pause starts a new one");
        check(starts(new VoiceStart(), join(quiet, tone(1_500, 200))) == 0, "room hum is no voice");

        // a take without the words: kept only when spoken to me, and dropped when nobody could hear it
        short[] first = join(tone(400, 0), tone(2_000, 6_000));
        check(WakeCheck.spokenTo(first, (wav, before) -> "Kannst du mir helfen?"), "a request keeps the take");
        check(!WakeCheck.spokenTo(first, (wav, before) -> "Ich war gestern im Kino."), "talk among people folds away");
        check(!WakeCheck.spokenTo(first, (wav, before) -> { throw new HeldAudio.Unheard("no link"); }), "nobody to hear it: no unchecked take");
        check(!WakeCheck.spokenTo(new short[first.length], (wav, before) -> "Autark"), "no voice: nothing goes out");
        check(new WakeCheck().words(first, (wav, before) -> { throw new HeldAudio.Unheard("no link"); }) == null, "with the words it stays as it was: unheard goes on");

        System.out.println("AddressedTest: " + assertions + " assertions passed");
    }
}
