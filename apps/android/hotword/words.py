"""Owns: what the made-up voices say to train the detector: the words, what may follow them, look-alikes and near misses.
Never: a sentence of the final test (those stand in the measuring script), so that the net is not tested on what it learned.
"""

DE = dict(
    whole="Hey Autark",
    hey=["hˈeɪ", "hˈɛɪ", "hˈaɪ", "hˈeː", "heɪ", "hɛɪ", "ˈeɪ", "hˈɛ"],
    name=["ˈaʊtaɾk", "ˈaʊtaːk", "aʊtˈaɾk", "aʊtˈaːɾk", "aʊtˈaːk", "aʊtˈɑːɾk", "ˈoːtaɾk", "oːtˈaːk", "ɔtˈaːk", "ˈɔtaɾk", "oːtˈaɾk", "ˈaʊtaːɾk", "aʊtˈak"],
    then=["was steht heute an?", "schreib Mama, dass ich später komme.", "wie wird das Wetter morgen?", "mach bitte das Licht aus.",
          "ich brauche eine Liste für den Einkauf.", "kannst du mir kurz helfen?", "erinnere mich um acht an den Termin.", "such die Rechnung von gestern.",
          "öffne die Mails.", "ruf Peter an.", "neue Aufgabe.", "wo bist du?", "bitte antworte ihm, dass es passt.", "stopp.", "hörst du mich?", "guten Morgen.",
          "zeig mir den Kalender.", "und dann fahren wir los.", "ich hab da eine Frage.", "alles klar?", "geht das auch schneller?"],
    other=["Hey Arthur, komm mal her.", "Hey Alter, was geht?", "Hey Autor, schreib weiter.", "Hey Auto.", "Hey Mark!", "Hey, auch dabei?", "Hey Anton.",
           "autark", "Das Haus ist völlig autark.", "Wir leben autark auf dem Land.", "eine autarke Versorgung", "Die Autarkie der Insel", "Autark ist eine App.",
           "Hey Siri, stell den Wecker.", "Hey Google, spiel Musik.", "Alexa, wie spät ist es?", "Hey du, hast du kurz Zeit?", "Hey, hallo!", "Hey Leute, los geht's.",
           "heute Abend", "Heute dann auch im Park.", "Er hat auch Talk gehört.", "Hi Outlook.", "bei Aldi im Park", "Hey, der Quark ist alt.", "ein Infarkt", "Hey Attacke!",
           "der Markt am Montag", "Frei ab Dezember.", "Bleib stark!", "Hey, bleib stark.", "Autobahn", "Hey, au, das tat weh.", "Heiratsantrag", "im Automaten", "Hey Tag.",
           "Drei Autos parken dort.", "Wir haben heute viel zu tun.", "Ich komme später nach Hause.", "Das Wetter wird morgen besser.", "Kannst du mir das Salz geben?",
           "Hey, hau ab!", "Heute Nacht.", "Hey, auf Takt!", "im Stadtpark", "bei Auto und Park", "Hey Audi.", "Hey Alltag.", "am Automarkt", "Hey, Augen auf.", "Hey, out of Africa.",
           "Hey Cortana.", "Okay Google.", "Hey Jarvis.", "Hey, aua!", "Bei Autos parkt man rückwärts.", "zwei Tage Urlaub", "Hey, das war stark.", "Er sei auch dort.",
           "Hey Oma.", "Hey Otto, warte.", "Hey, aufpassen!", "drei Aufträge", "Dabei tat er es auch.", "Ei, auch das.", "Mai, August", "Hey Taxi!"])
EN = dict(
    whole="Hey Autark",
    hey=["hˈeɪ", "heɪ", "hˈeɪ", "ˈeɪ", "hˈaɪ"],
    name=["ˈɔːɾɑːɹk", "ˈɔːtɑːɹk", "ˈaʊtɑːɹk", "aʊtˈɑːɹk", "ɔːtˈɑːɹk", "oʊtˈɑːɹk", "ˈoʊtɑːɹk", "ˈaʊtɑːk", "ɔːtˈɑːk", "ˈɑːtɑːɹk", "ˈɔːtæk"],
    then=["what is next?", "write to mum that I will be late.", "how is the weather tomorrow?", "turn off the light please.", "I need a shopping list.",
          "can you help me?", "remind me at eight.", "find the invoice from yesterday.", "open my mail.", "call Peter.", "new task.", "where are you?", "stop.",
          "can you hear me?", "good morning.", "show me the calendar.", "and then we drove off.", "I have a question.", "all right?", "can that go faster?"],
    other=["Hey Arthur, come here.", "Hey, out there!", "Hey Utah.", "Hey Mark!", "Hey, auto mode.", "Hey Otto.", "Hey Oscar.", "autark", "an autarkic state", "Autarky is rare.",
           "Hey Siri, set an alarm.", "Hey Google, play music.", "Alexa, what time is it?", "Hey you, got a minute?", "Hey, hello!", "Hey guys, let's go.", "Hey, what talk?",
           "They taught art.", "Hey, talk to me.", "a day at the park", "They ought to ask.", "Hey doctor.", "Hey, the dark side.", "the outer arc", "Hey, our talk went well.",
           "an automatic car", "Say it out loud.", "Hey Olaf.", "It is dark outside.", "He got a tart.", "We have a lot to do today.", "I will be home later.", "Can you pass me the salt?",
           "Hey, attack!", "They ought to talk.", "Hey, I'll talk later.", "a guitar", "Hey guitar man.", "They are talking.", "Say oh, dark night.", "Hey, how dark is it?", "Hey Cortana.",
           "Okay Google.", "Hey Jarvis.", "a day out", "Stay out of the park.", "Hey, stop!", "Hey, order the cake.", "Hey daughter.", "the water tank", "Hey, no talk.", "play a track",
           "Hey, all talk.", "May, August", "the author", "Hey, orchard.", "eight o'clock", "Hey, a taxi!", "way off target"])

# A word real people have recorded by the thousand (Google Speech Commands, CC BY 4.0). The same recipe learns it from made-up
# voices alone, and those people show how much is lost on the way from made-up voices to real ones.
MARVIN = dict(
    whole="Marvin",
    hey=[""],
    name=["mˈɑːɹvɪn", "mˈɑːvɪn", "mˈɑːɹvən", "mˈaːɹvɪn"],
    then=EN["then"],
    other=["Martin", "Mervyn", "Marvel", "Marlin", "Margin", "Carving", "Starving", "Harvest", "Marble", "Morning", "Moving", "Melvin", "Kevin", "Mar", "Vin", "Calvin", "Arvid", "Arvin",
           "backward", "bed", "bird", "cat", "dog", "down", "eight", "five", "follow", "forward", "four", "go", "happy", "house", "learn", "left", "nine", "no", "off", "on", "one", "right",
           "seven", "sheila", "six", "stop", "three", "tree", "two", "up", "visual", "wow", "yes", "zero"] + EN["other"][20:])

# For an engine that reads letters: the call as Germans might say it, and calls with a wrong part
WRITTEN = ["Hey Autark!", "Hey Autark.", "Hey Autark!", "Hey, Autark!", "Hey, Autark.", "Hey Autark?", "Hei Autark!", "Hey Autaak!", "Hey Autarrk!", "Hey Au-Tark!", "He Autark!"]


def near_written(rng):
    while True:
        a, b, c = pick(rng, ["Au", "Au", "Au", "I", "E", "Ei", "U", "O"]), pick(rng, ["t", "t", "t", "p", "k", "s", "m", "ß", "l", "fst"]), pick(rng, ["ark", "ark", "irk", "ork", "urk", "arn", "ast", "al", "am", "iker", "o", "en", "arsch", "and"])
        if not (a in ("Au", "O") and b == "t" and c == "ark"):
            return pick(rng, ["Hey ", "Hey ", "Hey, ", "Der ", "Bei ", "Mein "]) + a + b + c + pick(rng, [".", "!", "?"])

# "hey", the first vowel, the consonant, the second vowel, the end: what each may be, and what it may not. One wrong part makes
# another word.
RIGHT = (None, ["aʊ", "ɔː", "oː", "ɑː", "a"], ["t"], ["aː", "ɑː", "a"], ["k", "ɾk", "ɹk"])
WRONG = (["jˈaː", "ˈʊnt", "dˈeːɾ", "mˈaɪn", "ʃˈoːn", "nˈɔx", "dˈuː", "zˈoː"], ["iː", "uː", "ɪ", "eː", "yː"],
         ["p", "b", "k", "ɡ", "s", "ʃ", "m", "n", "l", "f", "st", "ks"], ["iː", "uː", "oː", "ɪ", "ʊ", "ɛ", "eː"],
         ["n", "s", "l", "m", "f", "ʃ", "nt", "st", "tɪst", "tɪk", "nə", "mə"])
WRONG_EN = (["mˈaɪ", "ðə", "sˈoʊ", "ænd", "nˈaʊ", "jʊɹ", "wˈʌn"], ["iː", "uː", "ɪ", "iː", "ɛ"],
            ["p", "b", "k", "ɡ", "s", "ʃ", "m", "n", "l", "f", "st", "ks"], ["iː", "uː", "oʊ", "ɪ", "ʊ", "ɛ", "eɪ"],
            ["n", "s", "l", "m", "f", "ʃ", "nt", "st", "tɪst", "tɪk", "nɚ", "mə"])
RIGHT_MARVIN = (["m"], ["ˈɑːɹ", "ˈɑː"], ["v"], ["ɪ", "ə"], ["n"])
WRONG_MARVIN = (["b", "d", "s", "k", "h", "l", "st"], ["ˈiː", "ˈuː", "ˈoʊ", "ˈɪ", "ˈɛ", "ˈeɪ"], ["k", "t", "b", "s", "ʃ", "l", "dʒ"], ["oʊ", "eɪ", "uː", "aɪ"], ["l", "t", "s", "k", "ks", "z"])


def lists(which, german):
    """(words, right parts, wrong parts) of a word set, "autark" or "marvin"."""
    if which == "marvin":
        return MARVIN, RIGHT_MARVIN, WRONG_MARVIN
    return (DE, RIGHT, WRONG) if german else (EN, RIGHT, WRONG_EN)


def pick(rng, items):
    return items[rng.integers(len(items))]


def miss(rng, words, right, wrong):
    """The words with one part of five, sometimes two, changed."""
    parts = [pick(rng, r or words["hey"]) for r in right]
    for k in rng.choice(5, 1 if rng.random() < .75 else 2, replace=False):
        parts[k] = pick(rng, wrong[k])
    if right[0]:
        return list("".join(parts))
    at = rng.integers(2)
    parts[1 if at else 3] = "ˈ" + parts[1 if at else 3]
    return list(parts[0] + " " + "".join(parts[1:]))
