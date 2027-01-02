// Owns: what carries a pairing, as the PC's shared/link/typed/paths.ts: the relays and the home network at once, for the root it began
// on and the talks that began under it. Whatever is said goes both ways, and the first `got` counts; what came both ways is handed on
// once. And the relays' half of it (OnRelays): one inbox for each root, and which message there is new, meant for us and of a kind that
// is waited for. On Due's thread.
// Never: a step of the ceremony, sockets.

/// Where a pairing can run.
protocol FindGround: AnyObject {
    /// `known`: strangers have this root too. `takes`: the kinds of message `heard` gets, each message once.
    func open(_ at: Find.Roots.Meeting, known: Bool, takes: [String], _ heard: @escaping (Find.Fields) -> Void) -> FindWay
}

/// One root on one ground.
protocol FindWay: AnyObject {
    func send(_ body: Find.Fields)
    func close()
}

extension Find {
    final class Paths: FindCarrier {
        /// Words of a talk that are remembered, to know the same one from the other side. A whole talk has six.
        private static let mostWords = 16
        /// How long the other side may take to say `got` after a word went out for the last time.
        private static let last = 10_000

        private let due: Due
        private let grounds: [FindGround]
        private var began: [FindWay] = []
        private var talks: [Talk] = []
        private var over: (() -> Void)?

        /// `takes`: who lets others in hears `ask`, who wants in hears `take`. `known`: it begins on a number, which strangers have too.
        init(_ due: Due, internet: FindGround, home: FindGround, _ at: Roots.Meeting, known: Bool, takes: String, _ heard: @escaping (_ message: Fields, _ home: Bool) -> Void) {
            self.due = due
            grounds = [internet, home]
            began = grounds.enumerated().map { i, ground in ground.open(at, known: known, takes: [takes]) { heard($0, i == 1) } }
        }

        func send(_ body: Fields) { for way in began { way.send(body) } }

        func talk(_ at: Roots.Meeting, _ ear: Rules.Ear) -> FindLine {
            let talk = Talk(self, at, ear)
            talks.append(talk)
            return talk
        }

        private func ended(_ talk: Talk) {
            talks.removeAll { $0 === talk }
            if talks.isEmpty { over?() }
        }

        /// Hears nobody new. A talk closes by itself a while after its last word, so that one can be sent again; then `over`.
        func end(_ over: @escaping () -> Void) {
            if self.over != nil { return }
            self.over = over
            for way in began { way.close() }
            if talks.isEmpty { over() }
        }

        private final class Talk: FindLine {
            private weak var paths: Paths?
            private var ways: [FindWay] = []
            private var words: [Words] = []
            /// Each word's text and the ways it came by.
            private var came: [(text: String, lanes: Set<Int>)] = []
            /// What hears whether the other side has a word, by its doc.
            private var saying: [String: (Bool) -> Void] = [:]
            private let timers: Timers
            private var closed = false

            init(_ paths: Paths, _ at: Roots.Meeting, _ ear: Rules.Ear) {
                self.paths = paths
                timers = Timers(paths.due)
                for (lane, ground) in paths.grounds.enumerated() {
                    words.append(Words(paths.due, send: { [weak self] body in
                        if let self = self, !self.closed { self.ways[lane].send(body) }
                    }, reader: { [weak self] word, stored in
                        guard let self = self else { return }
                        if let text = try? Strict.write(.object(word)), self.isAgain(text, lane) { stored() } else { ear.word(word, stored) }
                    }))
                    ways.append(ground.open(at, known: false, takes: ["say", "got"]) { [weak self] message in
                        guard let self = self, !self.closed else { return }
                        if message["t"] == "got" { self.words[lane].got(message["doc"]?.text ?? ""); return }
                        ear.sign()
                        self.words[lane].piece(message)
                    })
                }
            }

            /// The same word by the other way. By the same way once more it was said again, and that is for the reader.
            private func isAgain(_ text: String, _ lane: Int) -> Bool {
                let at = came.firstIndex { $0.text.utf8.elementsEqual(text.utf8) }
                if let at = at {
                    if came[at].lanes.insert(lane).inserted { return true }
                    came.remove(at: at)
                }
                came.append((text, [lane]))
                if came.count > Paths.mostWords { came.removeFirst() }
                return false
            }

            func say(_ word: Fields, _ said: ((Bool) -> Void)?) {
                guard !closed, let length = try? Messages.writeWord(word).count else { said?(false); return }
                let doc = Words.doc()
                saying[doc] = said ?? { _ in }
                // Each time it goes out, a relay takes a second for every further piece.
                let pieces = (length - 1) / Messages.piece
                timers.after(Paths.last + (Words.again.count + 1) * pieces * Relays.every + Words.again.reduce(0, +)) { [weak self] in self?.said(doc, false) }
                for one in words { try? one.say(doc, word) { [weak self] in self?.said(doc, true) } }
            }

            private func said(_ doc: String, _ yes: Bool) {
                guard let said = saying.removeValue(forKey: doc) else { return }
                for one in words { one.drop(doc) }
                said(yes)
            }

            func close() {
                if closed { return }
                closed = true
                timers.clear()
                for one in words { one.close() }
                for way in ways { way.close() }
                let left = saying.values
                saying = [:]
                for said in left { said(false) }
                paths?.ended(self)
            }
        }
    }

    /// A pairing's roots on the public relays, over the lines the app holds anyway.
    final class OnRelays: FindGround {
        /// How long a message may wait for its turn on a line: an `ask` or `take` is said again by then.
        private static let brief = 10_000, word = 20_000

        private let due: Due
        private let clock: Clock
        private let lines: Lines
        /// The number of this run: what comes back from a relay with it is our own.
        private let run = Words.doc()

        init(_ due: Due, _ clock: Clock, _ lines: Lines) { self.due = due; self.clock = clock; self.lines = lines }

        func open(_ at: Roots.Meeting, known: Bool, takes: [String], _ heard: @escaping (Fields) -> Void) -> FindWay {
            let one = One(self, at, known, takes, heard)
            lines.stand(one)
            return one
        }

        private final class One: FindInbox, FindWay {
            private let on: OnRelays
            private let at: Roots.Meeting
            private let known: Bool
            private let takes: [String]
            private let tell: (Fields) -> Void
            private let way: Lines.Way
            private let seen: Seen

            init(_ on: OnRelays, _ at: Roots.Meeting, _ known: Bool, _ takes: [String], _ tell: @escaping (Fields) -> Void) {
                self.on = on
                self.at = at
                self.known = known
                self.takes = takes
                self.tell = tell
                way = Lines.Way(at.root, open: known)
                seen = Seen(on.due)
            }

            var place: Bytes { at.place }
            var ways: [Lines.Way] { [way] }
            func stands(_ stands: Bool) {}

            func heard(_ way: Lines.Way, _ json: Bytes) {
                if self.way.closed { return }
                let read = Messages.read(json, now: on.clock.seconds())
                if read.refused == "time" && !known { on.clock.check() } // under a number anybody may say any time
                guard let message = read.message, let t = message["t"]?.text, takes.contains(t), message["f"]?.text != on.run, seen.isNew(message["m"]?.text ?? "") else { return }
                tell(message)
            }

            func send(_ body: Fields) {
                if way.closed { return }
                let message = Fields(("v", .whole(Messages.version)), ("m", .text(Words.doc())), ("f", .text(on.run))).with(body)
                let brief = body["t"] == "ask" || body["t"] == "take"
                on.lines.send(at.place, way, ttl: brief ? OnRelays.brief : OnRelays.word, { _ in message })
            }

            func close() {
                if way.closed { return }
                way.closed = true
                on.lines.leave(self)
            }
        }
    }
}
