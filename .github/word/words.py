"""The candidates for the one end word (throwaway, ci/hey-autark-word-*).

Each: id, what is spoken (words; "autark" is said in the ways hotword/sounds.py knows), the spellings that count as written rightly.
SAID holds phonemes where espeak reads the letters of a foreign word wrongly.
"""
import re, unicodedata

A = "autark"
WORDS = [
    ("finito", "finito", ["finito"]),
    ("basta", "basta", ["basta"]),
    ("abrakadabra", "abrakadabra", ["abrakadabra", "abracadabra"]),
    ("simsalabim", "simsalabim", ["simsalabim", "sim sala bim"]),
    ("hokuspokus", "hokuspokus", ["hokuspokus", "hocus pocus", "hokus pokus"]),
    ("bingo", "bingo", ["bingo"]),
    ("voila", "voila", ["voila"]),
    ("amen", "amen", ["amen"]),
    ("roger", "roger", ["roger"]),
    ("halleluja", "halleluja", ["halleluja", "hallelujah"]),
    ("ahoi", "ahoi", ["ahoi", "ahoy"]),
    ("adios", "adios", ["adios"]),
    ("arrivederci", "arrivederci", ["arrivederci"]),
    ("sayonara", "sayonara", ["sayonara"]),
    ("capito", "capito", ["capito"]),
    ("bravo", "bravo", ["bravo"]),
    ("pronto", "pronto", ["pronto"]),
    ("presto", "presto", ["presto"]),
    ("avanti", "avanti", ["avanti"]),
    ("shazam", "shazam", ["shazam"]),
    ("kolibri", "kolibri", ["kolibri", "colibri"]),
    ("over", "over", ["over"]),
    ("over and out", "over and out", ["over and out"]),
    ("roger over", "roger over", ["roger over"]),
    ("game over", "game over", ["game over"]),
    ("mission complete", "mission complete", ["mission complete"]),
    ("hasta la vista", "hasta la vista", ["hasta la vista"]),
    ("hakuna matata", "hakuna matata", ["hakuna matata"]),
    ("basta finito", "basta finito", ["basta finito"]),
    ("autark over", "autark over", [A + " over"]),
    ("over autark", "over autark", ["over " + A]),
    ("over to autark", "over to autark", ["over to " + A]),
    ("autark go", "autark go", [A + " go"]),
    ("go autark", "go autark", ["go " + A]),
    ("okay autark", "okay autark", ["okay " + A, "ok " + A]),
    ("roger autark", "roger autark", ["roger " + A]),
    ("bravo autark", "bravo autark", ["bravo " + A]),
    ("autark finito", "autark finito", [A + " finito"]),
    ("finito autark", "finito autark", ["finito " + A]),
    ("ciao autark", "ciao autark", ["ciao " + A, "tschau " + A]),
    ("autark autark", "autark autark", [A + " " + A]),
    ("send to autark", "send to autark", ["send to " + A]),  # today's, to compare with
    # the second round's
    ("okay over", "okay over", ["okay over", "ok over", "o k over"]),
    ("happy end", "happy end", ["happy end", "happyend"]),
    ("jackpot", "jackpot", ["jackpot", "jack pot"]),
    ("touchdown", "touchdown", ["touchdown", "touch down"]),
    ("rock and roll", "rock and roll", ["rock and roll", "rock n roll", "rock'n'roll", "rockn roll", "rock roll"]),
    ("ping pong", "ping pong", ["ping pong", "pingpong"]),
    ("omega", "omega", ["omega"]),
    ("domino", "domino", ["domino"]),
    ("tango", "tango", ["tango"]),
]
SAID = dict(
    de={"voila": "vɔalˈaː", "roger": "ʁˈɔdʒɜ", "shazam": "ʃazˈam", "okay": "okˈeː", "ciao": "tʃˈaʊ", "arrivederci": "aʁivedˈɛʁtʃiː",
        "game": "ɡˈeːm", "complete": "kɔmplˈiːt", "mission": "mˈɪʃən", "go": "ɡˈoː", "send": "sˈɛnt", "to": "tuː", "and": "ɛnt", "out": "ˈaʊt", "over": "ˈoːvɜ",
        "happy": "hˈɛpi", "end": "ˈɛnt", "jackpot": "dʒˈɛkpɔt", "touchdown": "tˈatʃdaʊn", "rock": "ʁˈɔk", "roll": "ʁˈoːl"},
    en={"voila": "vwɑːlˈɑː", "ahoi": "ɐhˈɔɪ", "ciao": "tʃˈaʊ", "arrivederci": "ɐɹˌiːvədˈɛɹtʃi", "halleluja": "hˌælɪlˈuːjə",
        "hokuspokus": "hˌoʊkəspˈoʊkəs", "simsalabim": "sˌɪmsələbˈɪm", "finito": "fɪnˈiːɾoʊ"})
SENTENCES = dict(
    de=["Schreib Thomas, dass ich morgen eine Stunde später komme", "Mach mir bis Freitag eine Liste mit den besten Hotels in Salzburg",
        "Der Kunde möchte die Rechnung noch einmal als Datei haben", "Wir brauchen für die Besprechung noch zwei Stühle und einen Tisch",
        "Schau dir bitte die neue Seite an und sag mir, was fehlt", "Such mir einen Flug nach Berlin am nächsten Dienstag",
        "Erinnere mich daran, dass ich am Abend meine Mutter anrufe", "Bitte bestell noch einmal zehn Packungen von dem Papier",
        "Fass die Mails von heute kurz zusammen", "Ich möchte, dass der Text freundlicher klingt und etwas kürzer wird",
        "Verschieb das Treffen mit der Bank auf nächste Woche", "Prüf, ob die Zahlen in der Tabelle stimmen"],
    en=["Write to Thomas that I will be an hour late tomorrow", "Make me a list of the best hotels in London by Friday",
        "The customer would like to have the invoice as a file again", "We still need two chairs and a table for the meeting",
        "Please look at the new page and tell me what is missing", "Find me a flight to Berlin next Tuesday",
        "Remind me to call my mother in the evening", "Please order ten more packs of that paper",
        "Give me a short summary of the mails from today", "I want the text to sound friendlier and to be a bit shorter",
        "Move the meeting with the bank to next week", "Check whether the numbers in the table are right"])


def plain(text):
    text = "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c)) if text else ""
    return " ".join(re.findall(r"\w+", text.replace("ß", "ss")))


def ends(text, spellings):
    text = " " + plain(text)
    return any(text.endswith(" " + s) for s in spellings)
